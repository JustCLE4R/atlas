import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadEnvConfig } from './env';
import { loadMonitorsFile, parseMonitorsYaml } from './monitors';

describe('loadEnvConfig', () => {
  it('loads sane defaults when env is empty', () => {
    const cfg = loadEnvConfig({});
    expect(cfg.port).toBe(3000);
    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.failureThreshold).toBe(3);
    expect(cfg.recoveryThreshold).toBe(2);
    expect(cfg.degradedThreshold).toBe(2);
    expect(cfg.alertsEnabled).toBe(false);
    expect(cfg.discordWebhookUrl).toBeNull();
    expect(cfg.showResponseTimes).toBe(true);
    expect(cfg.publicUrl).toBe('https://status.yudistira.dev');
  });

  it('requires DISCORD_WEBHOOK_URL when ATLAS_ALERTS_ENABLED=true', () => {
    expect(() => loadEnvConfig({ ATLAS_ALERTS_ENABLED: 'true' })).toThrow(ConfigError);
    expect(() => loadEnvConfig({ ATLAS_ALERTS_ENABLED: 'true' })).toThrow(/DISCORD_WEBHOOK_URL/);
  });

  it('never leaks secret URLs in validation errors', () => {
    const secret = 'not-a-valid-url-super-secret-token-xyz';
    let caught: unknown;
    try {
      loadEnvConfig({ DISCORD_WEBHOOK_URL: secret });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).toContain('DISCORD_WEBHOOK_URL');
    expect((caught as Error).message).not.toContain(secret);
  });

  it('rejects invalid port and log level with field names', () => {
    expect(() => loadEnvConfig({ PORT: '99999' })).toThrow(/PORT/);
    expect(() => loadEnvConfig({ LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });
});

describe('parseMonitorsYaml', () => {
  const baseOptions = {
    globalFailureThreshold: 3,
    globalRecoveryThreshold: 2,
    globalDegradedThreshold: 2,
    env: { ATLAS_HB_BACKUP_TOKEN: 'secret-token-123' },
  };

  it('validates the repository config/monitors.yaml file', () => {
    // Derive expectations from the file itself so adding, removing or disabling
    // a monitor never requires touching this test; it only fails on invalid config.
    const configPath = path.resolve(import.meta.dirname, '../../../config/monitors.yaml');
    const raw = yaml.load(fs.readFileSync(configPath, 'utf8')) as {
      monitors: { id: string; enabled?: boolean; tokenEnv?: string }[];
    };
    const env = Object.fromEntries(
      raw.monitors.flatMap((m) => (m.tokenEnv ? [[m.tokenEnv, 'test-token']] : [])),
    );

    const monitors = loadMonitorsFile(configPath, { ...baseOptions, env });

    const expectedIds = raw.monitors.filter((m) => m.enabled !== false).map((m) => m.id);
    expect(expectedIds.length).toBeGreaterThan(0);
    expect(monitors.map((m) => m.id)).toEqual(expectedIds);
  });

  it('rejects duplicate monitor ids', () => {
    const yaml = `
monitors:
  - id: app
    name: App 1
    kind: http
    url: https://a.example.com
  - id: app
    name: App 2
    kind: http
    url: https://b.example.com
`;
    expect(() => parseMonitorsYaml(yaml, baseOptions)).toThrow(/Duplicate monitor id "app"/);
  });

  it('resolves degradedThreshold: per-monitor > file defaults > global setting', () => {
    const monitorsYaml = (defaults: string) => `
${defaults}
monitors:
  - id: plain
    name: Plain
    kind: http
    url: https://a.example.com
  - id: strict
    name: Strict
    kind: http
    url: https://b.example.com
    degradedThreshold: 4
`;
    const thresholds = (yamlText: string, global: number) =>
      parseMonitorsYaml(yamlText, { ...baseOptions, globalDegradedThreshold: global }).map((m) =>
        m.kind === 'http' ? m.degradedThreshold : null,
      );

    expect(thresholds(monitorsYaml(''), 2)).toEqual([2, 4]);
    expect(thresholds(monitorsYaml('defaults:\n  degradedThreshold: 3'), 2)).toEqual([3, 4]);
    expect(() => parseMonitorsYaml(monitorsYaml('defaults:\n  degradedThreshold: 0'), baseOptions)).toThrow(
      /defaults\.degradedThreshold/,
    );
  });

  it('rejects invalid URLs and names the field path', () => {
    const yaml = `
monitors:
  - id: bad
    name: Bad
    kind: http
    url: ftp://example.com
`;
    expect(() => parseMonitorsYaml(yaml, baseOptions)).toThrow(/monitors\.0\.url/);
  });

  it('resolves heartbeat monitor token from env and errors when missing', () => {
    const yaml = `
monitors:
  - id: nightly-backup
    name: Nightly Backup
    kind: heartbeat
    periodSeconds: 86400
    graceSeconds: 300
    tokenEnv: ATLAS_HB_BACKUP_TOKEN
`;
    const resolved = parseMonitorsYaml(yaml, baseOptions);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.kind).toBe('heartbeat');
    if (resolved[0]?.kind === 'heartbeat') {
      expect(resolved[0].token).toBe('secret-token-123');
    }

    expect(() =>
      parseMonitorsYaml(yaml, { ...baseOptions, env: {} }),
    ).toThrow(/ATLAS_HB_BACKUP_TOKEN/);
  });
});
