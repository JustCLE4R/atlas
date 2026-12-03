import { ATLAS_API_BASE_PATH } from '@atlas/shared';
import Fastify from 'fastify';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { MonitorScheduler } from '../checker/scheduler';
import type { ResolvedHeartbeatMonitor } from '../config/monitors';
import { registerProblemDetailsHandlers } from '../plugins/error-handler';
import { openDatabase, type AtlasDatabase } from '../storage/db';
import { AtlasRepository } from '../storage/repository';
import { heartbeatRoutes } from './heartbeat';

const openDbs: AtlasDatabase[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

async function createTestServer() {
  const dbHandle = openDatabase(':memory:');
  openDbs.push(dbHandle);
  const repo = new AtlasRepository(dbHandle.db);

  const monitor: ResolvedHeartbeatMonitor = {
    id: 'nightly-backup',
    name: 'Nightly Backup',
    group: 'Jobs',
    kind: 'heartbeat',
    periodSeconds: 3600,
    graceSeconds: 300,
    tokenEnv: 'ATLAS_HB_BACKUP_TOKEN',
    token: 'super-secret-backup-token',
    public: true,
    enabled: true,
    paused: false,
  };

  const scheduler = new MonitorScheduler({
    monitors: [monitor],
    repo,
    logger: pino({ level: 'silent' }),
    publicUrl: 'https://status.yudistira.dev',
    maxConcurrency: 5,
    alertDegradedEnabled: true,
    reminderHours: 6,
  });

  const app = Fastify({ logger: false });
  registerProblemDetailsHandlers(app);
  await app.register(heartbeatRoutes, { prefix: ATLAS_API_BASE_PATH, scheduler });
  return { app, repo, scheduler };
}

describe('heartbeat routes', () => {
  it('accepts valid bearer token on POST and GET and marks monitor up', async () => {
    const { app, repo } = await createTestServer();

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/v1/heartbeat/nightly-backup',
      headers: { authorization: 'Bearer super-secret-backup-token' },
    });
    expect(postRes.statusCode).toBe(200);
    expect(postRes.json()).toMatchObject({ ok: true, monitorId: 'nightly-backup', state: 'up' });
    expect(repo.getMonitorState('nightly-backup')?.state).toBe('up');

    const getRes = await app.inject({
      method: 'GET',
      url: '/api/v1/heartbeat/nightly-backup',
      headers: { authorization: 'Bearer super-secret-backup-token' },
    });
    expect(getRes.statusCode).toBe(200);
    await app.close();
  });

  it('rejects wrong or missing bearer token with 401 and changes nothing', async () => {
    const { app, repo } = await createTestServer();

    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/heartbeat/nightly-backup',
    });
    expect(missing.statusCode).toBe(401);
    expect(missing.headers['content-type']).toContain('application/problem+json');

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/heartbeat/nightly-backup',
      headers: { authorization: 'Bearer wrong-token' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(repo.getMonitorState('nightly-backup')).toBeNull();
    await app.close();
  });

  it('returns 404 for unknown monitor id', async () => {
    const { app } = await createTestServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/heartbeat/does-not-exist',
      headers: { authorization: 'Bearer super-secret-backup-token' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('marks monitor down and opens an incident on ?status=fail&msg=...', async () => {
    const { app, repo } = await createTestServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/heartbeat/nightly-backup?status=fail&msg=Snapshot%20upload%20failed',
      headers: { authorization: 'Bearer super-secret-backup-token' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, state: 'down' });
    expect(repo.getMonitorState('nightly-backup')?.state).toBe('down');
    expect(repo.getOngoingIncident('nightly-backup')?.initialError).toBe('Snapshot upload failed');
    await app.close();
  });
});
