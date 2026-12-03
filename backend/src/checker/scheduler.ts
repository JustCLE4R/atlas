import type { Logger } from 'pino';
import type { ResolvedHeartbeatMonitor, ResolvedHttpMonitor, ResolvedMonitor } from '../config/monitors';
import {
  applyHeartbeatPing,
  applyHttpCheck,
  createInitialMonitorState,
  evaluateHeartbeatTimeout,
  type AlertAction,
  type TransitionResult,
} from '../core/state-machine';
import type { AtlasRepository, PersistedMonitorState } from '../storage/repository';
import { runDailyRollupAndRetention } from '../storage/retention';
import { runHttpCheck } from './http';

export interface AlertDispatcher {
  sendTransition(monitor: ResolvedMonitor, action: AlertAction, atMs: number): Promise<void>;
}

export interface SchedulerOptions {
  monitors: ResolvedMonitor[];
  repo: AtlasRepository;
  logger: Logger;
  publicUrl: string;
  maxConcurrency: number;
  alertDegradedEnabled: boolean;
  reminderHours: number;
  alerts?: AlertDispatcher;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const HEARTBEAT_WATCHDOG_MS = 10_000;
const RETENTION_INTERVAL_MS = 86_400_000;

export class MonitorScheduler {
  private readonly monitors: ResolvedMonitor[];
  private readonly monitorById: Map<string, ResolvedMonitor>;
  private readonly repo: AtlasRepository;
  private readonly logger: Logger;
  private readonly publicUrl: string;
  private readonly maxConcurrency: number;
  private readonly alertDegradedEnabled: boolean;
  private readonly reminderHours: number;
  private readonly alerts: AlertDispatcher | undefined;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly now: () => number;

  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly waitQueue: (() => void)[] = [];
  private activeChecks = 0;

  private heartbeatTimer: NodeJS.Timeout | null = null;
  private retentionTimer: NodeJS.Timeout | null = null;
  private startupAtMs = 0;
  private running = false;

  constructor(options: SchedulerOptions) {
    this.monitors = options.monitors;
    this.monitorById = new Map(options.monitors.map((m) => [m.id, m]));
    this.repo = options.repo;
    this.logger = options.logger;
    this.publicUrl = options.publicUrl;
    this.maxConcurrency = Math.max(1, options.maxConcurrency);
    this.alertDegradedEnabled = options.alertDegradedEnabled;
    this.reminderHours = options.reminderHours;
    this.alerts = options.alerts;
    this.fetchImpl = options.fetchImpl;
    this.now = options.now ?? Date.now;
  }

  isHealthy(): boolean {
    return this.running;
  }

  getMonitor(id: string): ResolvedMonitor | undefined {
    return this.monitorById.get(id);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.startupAtMs = this.now();

    // Initialize any new monitors in SQLite without clobbering existing persisted state.
    for (const monitor of this.monitors) {
      const existing = this.repo.getMonitorState(monitor.id);
      if (!existing) {
        const initial = createInitialMonitorState(monitor.id, monitor.paused);
        this.repo.upsertMonitorState(initial);
        this.repo.recordStateSpan(monitor.id, initial.state, this.startupAtMs);
      } else if (monitor.paused && existing.state !== 'paused') {
        this.repo.upsertMonitorState({ ...existing, state: 'paused' });
        this.repo.recordStateSpan(monitor.id, 'paused', this.startupAtMs);
      } else if (!monitor.paused && existing.state === 'paused') {
        this.repo.upsertMonitorState({ ...existing, state: 'unknown' });
        this.repo.recordStateSpan(monitor.id, 'unknown', this.startupAtMs);
      }
    }

    // Schedule each HTTP monitor with slight stagger so startup doesn't burst all targets at once.
    const httpMonitors = this.monitors.filter(
      (m): m is ResolvedHttpMonitor => m.kind === 'http' && !m.paused,
    );
    httpMonitors.forEach((monitor, idx) => {
      const initialDelay = Math.min(idx * 250, 5_000);
      const t = setTimeout(() => this.runAndReschedule(monitor), initialDelay);
      t.unref();
      this.timers.set(monitor.id, t);
    });

    // Heartbeat watchdog
    const hasHeartbeats = this.monitors.some((m) => m.kind === 'heartbeat' && !m.paused);
    if (hasHeartbeats) {
      this.heartbeatTimer = setInterval(() => this.checkHeartbeatDeadlines(), HEARTBEAT_WATCHDOG_MS);
      this.heartbeatTimer.unref();
    }

    // Daily rollup & retention cleanup
    try {
      runDailyRollupAndRetention(this.repo, this.now());
    } catch (err) {
      this.logger.error({ err }, 'Initial rollup/retention pass failed');
    }
    this.retentionTimer = setInterval(() => {
      try {
        const res = runDailyRollupAndRetention(this.repo, this.now());
        this.logger.info(
          {
            rollupsWritten: res.rollupsWritten,
            deletedChecks: res.retention.deletedChecks,
            deletedRollups: res.retention.deletedRollups,
          },
          'Daily rollup and retention cleanup completed',
        );
      } catch (err) {
        this.logger.error({ err }, 'Daily rollup/retention pass failed');
      }
    }, RETENTION_INTERVAL_MS);
    this.retentionTimer.unref();
  }

  async stop(drainTimeoutMs = 10_000): Promise<void> {
    if (!this.running) return;
    this.running = false;

    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }

    if (this.inFlight.size === 0) return;

    let timeoutHandle: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.inFlight]),
      new Promise<void>((resolve) => {
        timeoutHandle = setTimeout(resolve, drainTimeoutMs);
        timeoutHandle.unref();
      }),
    ]);
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }

  /** Executes a single HTTP check immediately (useful for tests or manual triggers). */
  async runSingleHttpCheck(monitor: ResolvedHttpMonitor): Promise<PersistedMonitorState> {
    const release = await this.acquireSlot();
    try {
      const result = await runHttpCheck(monitor, {
        publicUrl: this.publicUrl,
        fetchImpl: this.fetchImpl,
      });
      const checkedAt = this.now();

      this.repo.insertCheckResult({
        monitorId: monitor.id,
        checkedAt,
        state: result.state,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        error: result.error,
      });

      if (result.rawError) {
        this.logger.warn(
          { monitorId: monitor.id, statusCode: result.statusCode, latencyMs: result.latencyMs, rawError: result.rawError },
          'HTTP monitor check failed',
        );
      }

      const prev = this.repo.getMonitorState(monitor.id) ?? createInitialMonitorState(monitor.id, monitor.paused);
      const transition = applyHttpCheck(
        prev,
        { state: result.state, latencyMs: result.latencyMs, error: result.error },
        {
          failureThreshold: monitor.failureThreshold,
          recoveryThreshold: monitor.recoveryThreshold,
          degradedThreshold: monitor.degradedThreshold,
          alertDegradedEnabled: this.alertDegradedEnabled,
          reminderHours: this.reminderHours,
        },
        checkedAt,
      );

      await this.commitTransition(monitor, transition, checkedAt);
      return transition.next;
    } finally {
      release();
    }
  }

  /** Records an authenticated heartbeat ping. */
  async recordHeartbeat(
    monitor: ResolvedHeartbeatMonitor,
    ping: { status: 'ok' | 'fail'; error: string | null },
  ): Promise<PersistedMonitorState> {
    const receivedAt = this.now();
    this.repo.insertCheckResult({
      monitorId: monitor.id,
      checkedAt: receivedAt,
      state: ping.status === 'ok' ? 'up' : 'down',
      statusCode: null,
      latencyMs: null,
      error: ping.error,
    });

    const prev = this.repo.getMonitorState(monitor.id) ?? createInitialMonitorState(monitor.id, monitor.paused);
    const transition = applyHeartbeatPing(prev, ping, receivedAt);
    await this.commitTransition(monitor, transition, receivedAt);
    return transition.next;
  }

  /** Evaluates all heartbeat monitors against their period + grace deadline. */
  checkHeartbeatDeadlines(): void {
    const nowMs = this.now();
    for (const monitor of this.monitors) {
      if (monitor.kind !== 'heartbeat' || monitor.paused) continue;
      const prev = this.repo.getMonitorState(monitor.id) ?? createInitialMonitorState(monitor.id, monitor.paused);
      const transition = evaluateHeartbeatTimeout(
        prev,
        {
          periodSeconds: monitor.periodSeconds,
          graceSeconds: monitor.graceSeconds,
          reminderHours: this.reminderHours,
        },
        nowMs,
        this.startupAtMs,
      );
      if (transition.stateChanged || transition.alert.kind !== 'none') {
        const work = this.commitTransition(monitor, transition, nowMs).catch((err: unknown) => {
          this.logger.error({ err, monitorId: monitor.id }, 'Failed to process heartbeat timeout');
        });
        this.track(work);
      }
    }
  }

  private runAndReschedule(monitor: ResolvedHttpMonitor): void {
    if (!this.running) return;

    const work = this.runSingleHttpCheck(monitor)
      .catch((err: unknown) => {
        this.logger.error({ err, monitorId: monitor.id }, 'Unhandled error in HTTP check');
      })
      .finally(() => {
        if (!this.running) return;
        const baseMs = monitor.intervalSeconds * 1000;
        // Random jitter up to ±10% so checks stay spread out.
        const jitter = Math.floor((Math.random() * 0.2 - 0.1) * baseMs);
        const nextDelay = Math.max(1000, baseMs + jitter);
        const t = setTimeout(() => this.runAndReschedule(monitor), nextDelay);
        t.unref();
        this.timers.set(monitor.id, t);
      });

    this.track(work);
  }

  private async commitTransition(
    monitor: ResolvedMonitor,
    transition: TransitionResult,
    atMs: number,
  ): Promise<void> {
    this.repo.upsertMonitorState(transition.next);
    if (transition.stateChanged) {
      this.repo.recordStateSpan(monitor.id, transition.next.state, atMs);
      this.logger.info(
        { monitorId: monitor.id, state: transition.next.state },
        'Monitor state changed',
      );
    }
    if (transition.openIncident) {
      this.repo.openIncident({
        monitorId: monitor.id,
        monitorName: monitor.name,
        monitorGroup: monitor.group,
        startedAt: atMs,
        initialError: transition.next.lastError ?? 'Check failed',
      });
    }
    if (transition.closeIncident) {
      this.repo.closeIncident(monitor.id, atMs);
    }
    if (transition.alert.kind !== 'none' && this.alerts) {
      try {
        await this.alerts.sendTransition(monitor, transition.alert, atMs);
      } catch (err) {
        // A failed alert must never crash the checker.
        this.logger.error({ err, monitorId: monitor.id }, 'Alert dispatch failed');
      }
    }
  }

  private track(promise: Promise<unknown>): void {
    this.inFlight.add(promise);
    void promise.finally(() => {
      this.inFlight.delete(promise);
    });
  }

  private acquireSlot(): Promise<() => void> {
    if (this.activeChecks < this.maxConcurrency) {
      this.activeChecks++;
      return Promise.resolve(() => this.releaseSlot());
    }
    return new Promise((resolve) => {
      this.waitQueue.push(() => {
        this.activeChecks++;
        resolve(() => this.releaseSlot());
      });
    });
  }

  private releaseSlot(): void {
    this.activeChecks = Math.max(0, this.activeChecks - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }
}
