import {
  healthResponseSchema,
  incidentsResponseSchema,
  monitorHistoryResponseSchema,
  statusResponseSchema,
} from '@atlas/shared';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { MonitorScheduler } from '../checker/scheduler';
import type { ResolvedMonitor } from '../config/monitors';
import { openDatabase, type AtlasDatabase } from '../storage/db';
import { AtlasRepository } from '../storage/repository';
import { StatusService } from './status-service';

const openDbs: AtlasDatabase[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

async function setupApi() {
  const dbHandle = openDatabase(':memory:');
  openDbs.push(dbHandle);
  const repo = new AtlasRepository(dbHandle.db);

  const monitors: ResolvedMonitor[] = [
    {
      id: 'charon',
      name: 'Voice bot',
      group: 'Charon',
      kind: 'http',
      url: 'http://charon:8080/health',
      method: 'GET',
      intervalSeconds: 60,
      timeoutMs: 10_000,
      jsonStatusField: 'status',
      public: true,
      enabled: true,
      paused: false,
      failureThreshold: 3,
      recoveryThreshold: 2,
      degradedThreshold: 2,
    },
    {
      id: 'secret-backup',
      name: 'Secret Backup',
      group: 'Internal',
      kind: 'heartbeat',
      periodSeconds: 3600,
      graceSeconds: 300,
      tokenEnv: 'ATLAS_HB_SECRET',
      token: 'hb-super-secret-token-999',
      public: false,
      enabled: true,
      paused: false,
    },
  ];

  const now = Date.now();
  repo.upsertMonitorState({
    monitorId: 'charon',
    state: 'up',
    consecutiveFailures: 0,
    consecutiveSuccesses: 5,
    consecutiveDegraded: 0,
    lastCheckedAt: now - 10_000,
    lastChangedAt: now - 3_600_000,
    lastHeartbeatAt: null,
    lastLatencyMs: 14,
    lastError: null,
    lastAlertAt: null,
  });
  repo.recordStateSpan('charon', 'up', now - 3_600_000);
  repo.insertCheckResult({
    monitorId: 'charon',
    checkedAt: now - 10_000,
    state: 'up',
    statusCode: 200,
    latencyMs: 14,
    error: null,
  });
  repo.openIncident({
    monitorId: 'charon',
    monitorName: 'Voice bot',
    monitorGroup: 'Charon',
    startedAt: now - 7_200_000,
    initialError:
      'Error connecting to http://charon:8080/health at 172.18.0.5:8080 with Bearer hb-super-secret-token-999\n    at fetch (node:internal:1:1)',
  });
  repo.closeIncident('charon', now - 7_000_000);

  const scheduler = new MonitorScheduler({
    monitors,
    repo,
    logger: pino({ level: 'silent' }),
    publicUrl: 'https://status.yudistira.dev',
    maxConcurrency: 5,
    alertDegradedEnabled: true,
    reminderHours: 6,
  });
  const statusService = new StatusService({
    monitors,
    repo,
    showResponseTimes: true,
  });

  const app = await buildApp(
    {
      statusService,
      scheduler,
      rateLimit: { max: 100, timeWindowMs: 60_000, trustCfIp: true },
      staticDir: null,
    },
    { logger: false },
  );

  return { app, repo };
}

describe('Public API & SVG badges', () => {
  it('serves valid Zod-matching responses for health, status, history, incidents, and badge', async () => {
    const { app } = await setupApi();

    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.statusCode).toBe(200);
    expect(healthResponseSchema.parse(health.json())).toMatchObject({ status: 'ok', service: 'atlas' });

    const status = await app.inject({ method: 'GET', url: '/api/v1/status' });
    expect(status.statusCode).toBe(200);
    const parsedStatus = statusResponseSchema.parse(status.json());
    expect(parsedStatus.overall).toBe('operational');
    expect(parsedStatus.monitors).toHaveLength(1);
    expect(parsedStatus.monitors[0]?.id).toBe('charon');
    expect(parsedStatus.monitors[0]?.bars90d).toHaveLength(90);

    const history = await app.inject({ method: 'GET', url: '/api/v1/monitors/charon/history?range=24h' });
    expect(history.statusCode).toBe(200);
    expect(monitorHistoryResponseSchema.parse(history.json()).monitorId).toBe('charon');

    const incidents = await app.inject({ method: 'GET', url: '/api/v1/incidents?days=30' });
    expect(incidents.statusCode).toBe(200);
    expect(incidentsResponseSchema.parse(incidents.json()).incidents).toHaveLength(1);

    const badge = await app.inject({ method: 'GET', url: '/badge/charon.svg' });
    expect(badge.statusCode).toBe(200);
    expect(badge.headers['content-type']).toContain('image/svg+xml');
    expect(badge.headers['cache-control']).toBe('public, max-age=60');
    expect(badge.body).toContain('<svg');
    expect(badge.body).toContain('Voice bot');
    expect(badge.body).toContain('up 100.00%');

    await app.close();
  });

  it('NEVER leaks internal URLs, private monitors, IPs, tokens, or stack traces', async () => {
    const { app } = await setupApi();

    const endpoints = [
      '/api/v1/status',
      '/api/v1/monitors/charon/history?range=90d',
      '/api/v1/incidents?days=30',
      '/badge/charon.svg',
    ];

    for (const url of endpoints) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      const body = res.body;
      expect(body).not.toContain('http://charon:8080');
      expect(body).not.toContain('172.18.0.5');
      expect(body).not.toContain('hb-super-secret-token-999');
      expect(body).not.toContain('node:internal');
      expect(body).not.toContain('secret-backup');
    }

    // Private monitor returns 404 on history and badge
    const hiddenHistory = await app.inject({ method: 'GET', url: '/api/v1/monitors/secret-backup/history' });
    expect(hiddenHistory.statusCode).toBe(404);
    const hiddenBadge = await app.inject({ method: 'GET', url: '/badge/secret-backup.svg' });
    expect(hiddenBadge.statusCode).toBe(404);

    await app.close();
  });

  it('sets security headers via @fastify/helmet', async () => {
    const { app } = await setupApi();
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    await app.close();
  });
});
