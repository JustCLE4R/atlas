import path from 'node:path';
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
    env: { ATLAS_HB_BACKUP_TOKEN: 'secret-token-123' },
  };

  it('validates the repository config/monitors.yaml file', () => {
    const configPath = path.resolve(import.meta.dirname, '../../../config/monitors.yaml');
    const monitors = loadMonitorsFile(configPath, baseOptions);
    const ids = monitors.map((m) => m.id);
    expect(ids).toContain('rhea-web');
    expect(ids).toContain('rhea-api');
    expect(ids).toContain('charon');
    expect(ids).toContain('portfolio');
    expect(ids).toContain('dungeontheory');
    expect(ids).toContain('jellyfin');
    expect(ids).toContain('filebrowser');
    expect(ids).toContain('minestatus-web');
    expect(ids).toContain('minestatus-api');
    // telehook is disabled by default
    expect(ids).not.toContain('telehook');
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
