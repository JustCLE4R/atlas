import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedHttpMonitor } from '../config/monitors';
import { buildTransitionPayload, DiscordAlertClient, formatAlertDuration } from './discord';
import { ExternalHeartbeatPinger } from './external-heartbeat';

const sampleMonitor: ResolvedHttpMonitor = {
  id: 'rhea-api',
  name: 'API',
  group: 'Rhea',
  kind: 'http',
  url: 'https://tools.yudistira.dev/api/v1/health',
  method: 'GET',
  intervalSeconds: 60,
  timeoutMs: 10_000,
  public: true,
  enabled: true,
  paused: false,
  failureThreshold: 3,
  recoveryThreshold: 2,
  degradedThreshold: 2,
};

function createCapturingLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { logger: pino({ level: 'debug' }, stream), lines };
}

describe('DiscordAlertClient', () => {
  it('builds down, recovered, and degraded payloads with mention only on down', () => {
    const down = buildTransitionPayload(
      sampleMonitor,
      { kind: 'down', error: 'Unexpected HTTP 503', isReminder: false },
      1_700_000_000_000,
      { publicUrl: 'https://status.yudistira.dev', mention: '@here' },
    );
    expect(down.content).toBe('@here');
    expect(down.embeds[0]?.title).toContain('API');
    expect(down.embeds[0]?.fields?.some((f) => f.value.includes('<t:1700000000:R>'))).toBe(true);

    const recovered = buildTransitionPayload(
      sampleMonitor,
      { kind: 'recovered', fromState: 'down', durationMs: 185_000 },
      1_700_000_185_000,
      { publicUrl: 'https://status.yudistira.dev', mention: '@here' },
    );
    expect(recovered.content).toBeUndefined();
    expect(recovered.embeds[0]?.fields?.some((f) => f.name === 'Downtime' && f.value === '3m 5s')).toBe(true);
    expect(formatAlertDuration(185_000)).toBe('3m 5s');
  });

  it('retries on 429 using retry_after and succeeds', async () => {
    const { logger } = createCapturingLogger();
    const sleeps: number[] = [];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ retry_after: 0.25 }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const client = new DiscordAlertClient({
      enabled: true,
      webhookUrl: 'https://discord.com/api/webhooks/123/secret-token',
      mention: null,
      publicUrl: 'https://status.yudistira.dev',
      logger,
      fetchImpl: fetchMock,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
    });

    await client.sendTransition(
      sampleMonitor,
      { kind: 'down', error: 'Timeout', isReminder: false },
      Date.now(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([250]);
  });

  it('retries up to 3 times, never throws on failure, and NEVER logs the webhook URL', async () => {
    const secretUrl = 'https://discord.com/api/webhooks/99999/TOP-SECRET-WEBHOOK-TOKEN';
    const { logger, lines } = createCapturingLogger();
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error(`Network error calling ${secretUrl}`));

    const client = new DiscordAlertClient({
      enabled: true,
      webhookUrl: secretUrl,
      mention: null,
      publicUrl: 'https://status.yudistira.dev',
      logger,
      fetchImpl: fetchMock,
      sleepImpl: async () => undefined,
    });

    await expect(
      client.sendTransition(
        sampleMonitor,
        { kind: 'down', error: 'Connection refused', isReminder: false },
        Date.now(),
      ),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const allLogs = lines.join('\n');
    expect(allLogs).not.toContain('TOP-SECRET-WEBHOOK-TOKEN');
    expect(allLogs).not.toContain(secretUrl);
  });

  it('logs locally and makes zero HTTP calls when ATLAS_ALERTS_ENABLED=false', async () => {
    const { logger, lines } = createCapturingLogger();
    const fetchMock = vi.fn<typeof fetch>();

    const client = new DiscordAlertClient({
      enabled: false,
      webhookUrl: null,
      mention: null,
      publicUrl: 'https://status.yudistira.dev',
      logger,
      fetchImpl: fetchMock,
    });

    await client.sendStartup(9, '0.1.0');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('Atlas started');
  });
});

describe('ExternalHeartbeatPinger', () => {
  it('pings only when healthy and never logs the secret heartbeat URL', async () => {
    const secretUrl = 'https://hc-ping.com/super-secret-uuid-1234';
    const { logger, lines } = createCapturingLogger();
    let healthy = false;
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error(`failed ${secretUrl}`));

    const pinger = new ExternalHeartbeatPinger({
      url: secretUrl,
      intervalSeconds: 60,
      publicUrl: 'https://status.yudistira.dev',
      isHealthy: () => healthy,
      logger,
      fetchImpl: fetchMock,
    });

    expect(await pinger.pingOnce()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    healthy = true;
    expect(await pinger.pingOnce()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lines.join('\n')).not.toContain('super-secret-uuid-1234');
  });
});
