import type { MonitorState } from '@atlas/shared';
import type { PersistedMonitorState } from '../storage/repository';

export type ProbeState = 'up' | 'degraded' | 'down';

export interface ProbeOutcome {
  state: ProbeState;
  latencyMs: number | null;
  error: string | null;
}

export interface HttpTransitionRules {
  failureThreshold: number;
  recoveryThreshold: number;
  /** "Degraded" checks (since the last OK check) before switching to `degraded`. */
  degradedThreshold: number;
  alertDegradedEnabled: boolean;
  reminderHours: number;
}

export interface HeartbeatTransitionRules {
  periodSeconds: number;
  graceSeconds: number;
  reminderHours: number;
}

export type AlertAction =
  | { kind: 'none' }
  | { kind: 'down'; error: string; isReminder: boolean }
  | { kind: 'degraded'; error: string }
  | { kind: 'recovered'; fromState: 'down' | 'degraded'; durationMs: number | null };

export interface TransitionResult {
  next: PersistedMonitorState;
  stateChanged: boolean;
  openIncident: boolean;
  closeIncident: boolean;
  alert: AlertAction;
}

export function createInitialMonitorState(monitorId: string, paused = false): PersistedMonitorState {
  return {
    monitorId,
    state: paused ? 'paused' : 'unknown',
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    consecutiveDegraded: 0,
    lastCheckedAt: null,
    lastChangedAt: null,
    lastHeartbeatAt: null,
    lastLatencyMs: null,
    lastError: null,
    lastAlertAt: null,
  };
}

export function shouldSendReminder(
  state: MonitorState,
  lastAlertAt: number | null,
  reminderHours: number,
  nowMs: number,
): boolean {
  if (state !== 'down' || reminderHours <= 0 || lastAlertAt === null) return false;
  return nowMs - lastAlertAt >= reminderHours * 3_600_000;
}

/**
 * Pure state machine transition for an HTTP probe result.
 * Enforces hysteresis and restart safety. Defaults: 3 failed checks in a row -> down,
 * 2 OK checks in a row -> up, 2 degraded checks -> degraded.
 *
 * The degraded streak counts "degraded" checks since the last OK check: a failed check does
 * not reset it (so degraded/failed flapping still surfaces), but plain outages never pass
 * through `degraded` because failed checks do not add to it.
 */
export function applyHttpCheck(
  prev: PersistedMonitorState,
  outcome: ProbeOutcome,
  rules: HttpTransitionRules,
  nowMs: number,
): TransitionResult {
  if (prev.state === 'paused') {
    return {
      next: prev,
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  const base: PersistedMonitorState = {
    ...prev,
    lastCheckedAt: nowMs,
    lastLatencyMs: outcome.latencyMs,
    lastError: outcome.error,
  };

  // --- Probe failed (down) ---------------------------------------------------
  if (outcome.state === 'down') {
    const failures = prev.consecutiveFailures + 1;
    const errorText = outcome.error ?? 'Check failed';

    if (prev.state === 'down') {
      const remind = shouldSendReminder('down', prev.lastAlertAt, rules.reminderHours, nowMs);
      return {
        next: {
          ...base,
          consecutiveFailures: failures,
          consecutiveSuccesses: 0,
          lastAlertAt: remind ? nowMs : prev.lastAlertAt,
        },
        stateChanged: false,
        openIncident: false,
        closeIncident: false,
        alert: remind ? { kind: 'down', error: errorText, isReminder: true } : { kind: 'none' },
      };
    }

    if (failures >= rules.failureThreshold) {
      return {
        next: {
          ...base,
          state: 'down',
          consecutiveFailures: failures,
          consecutiveSuccesses: 0,
          lastChangedAt: nowMs,
          lastAlertAt: nowMs,
        },
        stateChanged: true,
        openIncident: true,
        closeIncident: false,
        alert: { kind: 'down', error: errorText, isReminder: false },
      };
    }

    // Blip below threshold: record streak, keep current state, zero alerts.
    return {
      next: {
        ...base,
        consecutiveFailures: failures,
        consecutiveSuccesses: 0,
      },
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  // --- Probe succeeded (up) --------------------------------------------------
  if (outcome.state === 'up') {
    const successes = prev.consecutiveSuccesses + 1;

    if (prev.state === 'unknown') {
      // First healthy check after startup: move to `up` quietly (no false "recovered" alert).
      return {
        next: {
          ...base,
          state: 'up',
          consecutiveFailures: 0,
          consecutiveSuccesses: successes,
          consecutiveDegraded: 0,
          lastChangedAt: nowMs,
          lastError: null,
        },
        stateChanged: true,
        openIncident: false,
        closeIncident: false,
        alert: { kind: 'none' },
      };
    }

    if (prev.state === 'up') {
      return {
        next: {
          ...base,
          consecutiveFailures: 0,
          consecutiveSuccesses: successes,
          consecutiveDegraded: 0,
          lastError: null,
        },
        stateChanged: false,
        openIncident: false,
        closeIncident: false,
        alert: { kind: 'none' },
      };
    }

    // Recovering from `down` or `degraded` requires `recoveryThreshold` consecutive successes.
    if (successes >= rules.recoveryThreshold) {
      const fromState = prev.state;
      const durationMs = prev.lastChangedAt !== null ? Math.max(0, nowMs - prev.lastChangedAt) : null;
      const shouldAlert = fromState === 'down' || rules.alertDegradedEnabled;
      return {
        next: {
          ...base,
          state: 'up',
          consecutiveFailures: 0,
          consecutiveSuccesses: successes,
          consecutiveDegraded: 0,
          lastChangedAt: nowMs,
          lastError: null,
          lastAlertAt: shouldAlert ? nowMs : prev.lastAlertAt,
        },
        stateChanged: true,
        openIncident: false,
        closeIncident: fromState === 'down',
        alert: shouldAlert
          ? { kind: 'recovered', fromState, durationMs }
          : { kind: 'none' },
      };
    }

    return {
      next: {
        ...base,
        consecutiveFailures: 0,
        consecutiveSuccesses: successes,
        consecutiveDegraded: 0,
      },
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  // --- Probe degraded --------------------------------------------------------
  const errorText = outcome.error ?? 'Service reported degraded';
  const degradedStreak = prev.consecutiveDegraded + 1;
  if (prev.state === 'degraded') {
    return {
      next: {
        ...base,
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        consecutiveDegraded: degradedStreak,
      },
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  if (prev.state === 'unknown') {
    // After startup, settle into `degraded` quietly (no alert), but only once confirmed.
    const confirmed = degradedStreak >= rules.degradedThreshold;
    return {
      next: {
        ...base,
        state: confirmed ? 'degraded' : 'unknown',
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        consecutiveDegraded: degradedStreak,
        lastChangedAt: confirmed ? nowMs : prev.lastChangedAt,
      },
      stateChanged: confirmed,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  if (prev.state === 'down') {
    const successes = prev.consecutiveSuccesses + 1;
    if (successes >= rules.recoveryThreshold) {
      return {
        next: {
          ...base,
          state: 'degraded',
          consecutiveFailures: 0,
          consecutiveSuccesses: 0,
          consecutiveDegraded: degradedStreak,
          lastChangedAt: nowMs,
          lastAlertAt: rules.alertDegradedEnabled ? nowMs : prev.lastAlertAt,
        },
        stateChanged: true,
        openIncident: false,
        closeIncident: true,
        alert: rules.alertDegradedEnabled ? { kind: 'degraded', error: errorText } : { kind: 'none' },
      };
    }
    return {
      next: {
        ...base,
        consecutiveFailures: 0,
        consecutiveSuccesses: successes,
        consecutiveDegraded: degradedStreak,
      },
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  // prev.state === 'up': a degraded blip below the threshold keeps `up` with no alert.
  if (degradedStreak < rules.degradedThreshold) {
    return {
      next: {
        ...base,
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        consecutiveDegraded: degradedStreak,
      },
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  // prev.state === 'up' -> 'degraded' (confirmed)
  return {
    next: {
      ...base,
      state: 'degraded',
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      consecutiveDegraded: degradedStreak,
      lastChangedAt: nowMs,
      lastAlertAt: rules.alertDegradedEnabled ? nowMs : prev.lastAlertAt,
    },
    stateChanged: true,
    openIncident: false,
    closeIncident: false,
    alert: rules.alertDegradedEnabled ? { kind: 'degraded', error: errorText } : { kind: 'none' },
  };
}

/**
 * Pure state transition when a heartbeat ping arrives at `/api/v1/heartbeat/:id`.
 */
export function applyHeartbeatPing(
  prev: PersistedMonitorState,
  ping: { status: 'ok' | 'fail'; error: string | null },
  nowMs: number,
): TransitionResult {
  if (prev.state === 'paused') {
    return {
      next: prev,
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  const base: PersistedMonitorState = {
    ...prev,
    lastCheckedAt: nowMs,
    lastHeartbeatAt: nowMs,
    lastLatencyMs: null,
    lastError: ping.status === 'fail' ? (ping.error ?? 'Heartbeat reported failure') : null,
  };

  if (ping.status === 'fail') {
    const errorText = ping.error ?? 'Heartbeat reported failure';
    const wasDown = prev.state === 'down';
    return {
      next: {
        ...base,
        state: 'down',
        consecutiveFailures: prev.consecutiveFailures + 1,
        consecutiveSuccesses: 0,
        lastChangedAt: wasDown ? prev.lastChangedAt : nowMs,
        lastAlertAt: wasDown ? prev.lastAlertAt : nowMs,
      },
      stateChanged: !wasDown,
      openIncident: !wasDown,
      closeIncident: false,
      alert: wasDown ? { kind: 'none' } : { kind: 'down', error: errorText, isReminder: false },
    };
  }

  // ping.status === 'ok'
  if (prev.state === 'down') {
    const durationMs = prev.lastChangedAt !== null ? Math.max(0, nowMs - prev.lastChangedAt) : null;
    return {
      next: {
        ...base,
        state: 'up',
        consecutiveFailures: 0,
        consecutiveSuccesses: 1,
        lastChangedAt: nowMs,
        lastAlertAt: nowMs,
      },
      stateChanged: true,
      openIncident: false,
      closeIncident: true,
      alert: { kind: 'recovered', fromState: 'down', durationMs },
    };
  }

  const wasUnknown = prev.state === 'unknown';
  return {
    next: {
      ...base,
      state: 'up',
      consecutiveFailures: 0,
      consecutiveSuccesses: prev.consecutiveSuccesses + 1,
      lastChangedAt: wasUnknown ? nowMs : prev.lastChangedAt,
    },
    stateChanged: wasUnknown || prev.state !== 'up',
    openIncident: false,
    closeIncident: false,
    alert: { kind: 'none' },
  };
}

/**
 * Pure watchdog check for a heartbeat monitor.
 * Gives every heartbeat monitor one full period after Atlas starts before it can go down.
 */
export function evaluateHeartbeatTimeout(
  prev: PersistedMonitorState,
  rules: HeartbeatTransitionRules,
  nowMs: number,
  startupAtMs: number,
): TransitionResult {
  if (prev.state === 'paused') {
    return {
      next: prev,
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  const periodMs = rules.periodSeconds * 1000;
  const deadlineMs = (rules.periodSeconds + rules.graceSeconds) * 1000;

  // Startup grace: never alert before one full period has elapsed since Atlas booted.
  if (nowMs - startupAtMs < periodMs) {
    return {
      next: prev,
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  const referenceMs = prev.lastHeartbeatAt ?? startupAtMs;
  if (nowMs - referenceMs <= deadlineMs) {
    return {
      next: prev,
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: { kind: 'none' },
    };
  }

  const errorText = 'Missed heartbeat deadline';
  if (prev.state === 'down') {
    const remind = shouldSendReminder('down', prev.lastAlertAt, rules.reminderHours, nowMs);
    return {
      next: {
        ...prev,
        lastAlertAt: remind ? nowMs : prev.lastAlertAt,
      },
      stateChanged: false,
      openIncident: false,
      closeIncident: false,
      alert: remind ? { kind: 'down', error: errorText, isReminder: true } : { kind: 'none' },
    };
  }

  return {
    next: {
      ...prev,
      state: 'down',
      consecutiveFailures: prev.consecutiveFailures + 1,
      consecutiveSuccesses: 0,
      lastCheckedAt: nowMs,
      lastChangedAt: nowMs,
      lastError: errorText,
      lastAlertAt: nowMs,
    },
    stateChanged: true,
    openIncident: true,
    closeIncident: false,
    alert: { kind: 'down', error: errorText, isReminder: false },
  };
}
