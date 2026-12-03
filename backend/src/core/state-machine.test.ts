import { describe, expect, it } from 'vitest';
import { computeOverallState } from './overall';
import { sanitizePublicError } from './sanitize';
import {
  applyHeartbeatPing,
  applyHttpCheck,
  createInitialMonitorState,
  evaluateHeartbeatTimeout,
  type HttpTransitionRules,
} from './state-machine';

const defaultRules: HttpTransitionRules = {
  failureThreshold: 3,
  recoveryThreshold: 2,
  alertDegradedEnabled: true,
  reminderHours: 6,
};

describe('HTTP state machine', () => {
  it('ignores 1–2 transient failures and marks down on the 3rd consecutive failure', () => {
    let state = createInitialMonitorState('rhea-api');
    // Initial healthy check transitions quietly from unknown -> up (no alert)
    const init = applyHttpCheck(state, { state: 'up', latencyMs: 25, error: null }, defaultRules, 1_000);
    expect(init.next.state).toBe('up');
    expect(init.alert.kind).toBe('none');
    state = init.next;

    // 1st failure: still up, no alert
    const f1 = applyHttpCheck(state, { state: 'down', latencyMs: 100, error: 'HTTP 503' }, defaultRules, 61_000);
    expect(f1.next.state).toBe('up');
    expect(f1.next.consecutiveFailures).toBe(1);
    expect(f1.openIncident).toBe(false);
    expect(f1.alert.kind).toBe('none');
    state = f1.next;

    // 2nd failure: still up, no alert
    const f2 = applyHttpCheck(state, { state: 'down', latencyMs: 100, error: 'HTTP 503' }, defaultRules, 121_000);
    expect(f2.next.state).toBe('up');
    expect(f2.next.consecutiveFailures).toBe(2);
    expect(f2.openIncident).toBe(false);
    expect(f2.alert.kind).toBe('none');
    state = f2.next;

    // 3rd failure: down, opens incident, sends down alert
    const f3 = applyHttpCheck(state, { state: 'down', latencyMs: 100, error: 'HTTP 503' }, defaultRules, 181_000);
    expect(f3.next.state).toBe('down');
    expect(f3.stateChanged).toBe(true);
    expect(f3.openIncident).toBe(true);
    expect(f3.alert).toEqual({ kind: 'down', error: 'HTTP 503', isReminder: false });
  });

  it('requires 2 consecutive successes to recover from down and reports downtime duration', () => {
    const downState = {
      ...createInitialMonitorState('rhea-api'),
      state: 'down' as const,
      consecutiveFailures: 3,
      lastChangedAt: 100_000,
      lastAlertAt: 100_000,
    };

    // 1st success: still down
    const s1 = applyHttpCheck(downState, { state: 'up', latencyMs: 20, error: null }, defaultRules, 220_000);
    expect(s1.next.state).toBe('down');
    expect(s1.next.consecutiveSuccesses).toBe(1);
    expect(s1.closeIncident).toBe(false);
    expect(s1.alert.kind).toBe('none');

    // 2nd success: recovered
    const s2 = applyHttpCheck(s1.next, { state: 'up', latencyMs: 18, error: null }, defaultRules, 280_000);
    expect(s2.next.state).toBe('up');
    expect(s2.closeIncident).toBe(true);
    expect(s2.alert).toEqual({ kind: 'recovered', fromState: 'down', durationMs: 180_000 });
  });

  it('does not send false alerts after restart when state is restored from SQLite', () => {
    // Loaded from DB as already up
    const restoredUp = {
      ...createInitialMonitorState('rhea-api'),
      state: 'up' as const,
      consecutiveSuccesses: 10,
      lastCheckedAt: 50_000,
      lastChangedAt: 10_000,
    };
    const rUp = applyHttpCheck(restoredUp, { state: 'up', latencyMs: 22, error: null }, defaultRules, 120_000);
    expect(rUp.stateChanged).toBe(false);
    expect(rUp.alert.kind).toBe('none');

    // Loaded from DB as already down (recent alert)
    const restoredDown = {
      ...createInitialMonitorState('rhea-api'),
      state: 'down' as const,
      consecutiveFailures: 4,
      lastCheckedAt: 50_000,
      lastChangedAt: 10_000,
      lastAlertAt: 10_000,
    };
    const rDown = applyHttpCheck(restoredDown, { state: 'down', latencyMs: null, error: 'Timeout' }, defaultRules, 120_000);
    expect(rDown.stateChanged).toBe(false);
    expect(rDown.openIncident).toBe(false);
    expect(rDown.alert.kind).toBe('none');
  });

  it('handles degraded state transitions and respects alertDegradedEnabled', () => {
    const up = { ...createInitialMonitorState('charon'), state: 'up' as const, lastChangedAt: 1000 };
    const deg = applyHttpCheck(
      up,
      { state: 'degraded', latencyMs: 15, error: 'Service reported degraded' },
      defaultRules,
      2000,
    );
    expect(deg.next.state).toBe('degraded');
    expect(deg.alert).toEqual({ kind: 'degraded', error: 'Service reported degraded' });

    const degSilent = applyHttpCheck(
      up,
      { state: 'degraded', latencyMs: 15, error: 'Service reported degraded' },
      { ...defaultRules, alertDegradedEnabled: false },
      2000,
    );
    expect(degSilent.next.state).toBe('degraded');
    expect(degSilent.alert.kind).toBe('none');
  });

  it('sends a reminder alert after ALERT_REMINDER_HOURS while staying down', () => {
    const down = {
      ...createInitialMonitorState('rhea-api'),
      state: 'down' as const,
      consecutiveFailures: 5,
      lastChangedAt: 0,
      lastAlertAt: 0,
    };
    const before = applyHttpCheck(down, { state: 'down', latencyMs: null, error: 'Timeout' }, defaultRules, 5 * 3_600_000);
    expect(before.alert.kind).toBe('none');

    const after = applyHttpCheck(down, { state: 'down', latencyMs: null, error: 'Timeout' }, defaultRules, 6 * 3_600_000);
    expect(after.alert).toEqual({ kind: 'down', error: 'Timeout', isReminder: true });
  });
});

describe('Heartbeat state machine & startup grace', () => {
  const hbRules = { periodSeconds: 300, graceSeconds: 60, reminderHours: 6 };

  it('grants one full period of startup grace before any heartbeat can go down', () => {
    const startupAt = 1_000_000;
    const prev = {
      ...createInitialMonitorState('backup'),
      state: 'up' as const,
      lastHeartbeatAt: 0, // very old ping from before Atlas restart
    };

    // 299s after startup -> still within 300s startup grace
    const duringGrace = evaluateHeartbeatTimeout(prev, hbRules, startupAt + 299_000, startupAt);
    expect(duringGrace.next.state).toBe('up');
    expect(duringGrace.alert.kind).toBe('none');

    // 361s after startup -> past grace + overdue -> down
    const afterGrace = evaluateHeartbeatTimeout(prev, hbRules, startupAt + 361_000, startupAt);
    expect(afterGrace.next.state).toBe('down');
    expect(afterGrace.openIncident).toBe(true);
    expect(afterGrace.alert.kind).toBe('down');
  });

  it('handles heartbeat ping ok, explicit fail, and recovery', () => {
    let state = createInitialMonitorState('backup');
    const first = applyHeartbeatPing(state, { status: 'ok', error: null }, 10_000);
    expect(first.next.state).toBe('up');
    expect(first.alert.kind).toBe('none');
    state = first.next;

    const fail = applyHeartbeatPing(state, { status: 'fail', error: 'Disk full' }, 20_000);
    expect(fail.next.state).toBe('down');
    expect(fail.openIncident).toBe(true);
    expect(fail.alert).toEqual({ kind: 'down', error: 'Disk full', isReminder: false });
    state = fail.next;

    const recover = applyHeartbeatPing(state, { status: 'ok', error: null }, 50_000);
    expect(recover.next.state).toBe('up');
    expect(recover.closeIncident).toBe(true);
    expect(recover.alert).toEqual({ kind: 'recovered', fromState: 'down', durationMs: 30_000 });
  });
});

describe('computeOverallState & sanitizePublicError', () => {
  it('computes operational, partial_outage, and major_outage correctly', () => {
    expect(computeOverallState(['up', 'up', 'paused', 'unknown'])).toBe('operational');
    expect(computeOverallState(['up', 'up', 'degraded'])).toBe('partial_outage');
    expect(computeOverallState(['up', 'up', 'down'])).toBe('partial_outage');
    expect(computeOverallState(['up', 'down', 'down'])).toBe('major_outage');
    expect(computeOverallState(['down', 'down'])).toBe('major_outage');
  });

  it('strips internal URLs, IPs, bearer tokens, and stack traces from public errors', () => {
    const raw =
      'Fetch failed for http://charon:8080/health from 172.18.0.4:8080 with Bearer supersecret123\n    at fetch (node:internal/fetch:12:4)';
    const sanitized = sanitizePublicError(raw);
    expect(sanitized).not.toContain('http://charon:8080/health');
    expect(sanitized).not.toContain('172.18.0.4');
    expect(sanitized).not.toContain('supersecret123');
    expect(sanitized).not.toContain('node:internal');
  });
});
