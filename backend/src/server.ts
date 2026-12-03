import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import { DiscordAlertClient } from './alerts/discord';
import { ExternalHeartbeatPinger } from './alerts/external-heartbeat';
import { buildApp } from './app';
import { MonitorScheduler } from './checker/scheduler';
import { ConfigError, loadEnvConfig } from './config/env';
import { loadMonitorsFile } from './config/monitors';
import { StatusService } from './routes/status-service';
import { openDatabase } from './storage/db';
import { AtlasRepository } from './storage/repository';

const APP_VERSION = '0.1.0';

function resolveStaticDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
    path.resolve(import.meta.dirname, '../../frontend/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

function resolveMonitorsPath(configuredPath: string): string {
  if (fs.existsSync(configuredPath)) return configuredPath;
  const fromParent = path.resolve(process.cwd(), '..', configuredPath);
  if (fs.existsSync(fromParent)) return fromParent;
  return configuredPath;
}

async function main(): Promise<void> {
  let config;
  let monitors;
  try {
    config = loadEnvConfig();
    monitors = loadMonitorsFile(resolveMonitorsPath(config.monitorsConfigPath), {
      globalFailureThreshold: config.failureThreshold,
      globalRecoveryThreshold: config.recoveryThreshold,
      globalDegradedThreshold: config.degradedThreshold,
    });
  } catch (err) {
    const message = err instanceof ConfigError ? err.message : String(err);
    console.error(`[atlas] Configuration error: ${message}`);
    process.exit(1);
  }

  const logger = pino({
    level: config.logLevel,
    base: { service: 'atlas' },
  });

  logger.info(
    {
      monitorCount: monitors.length,
      alertsEnabled: config.alertsEnabled,
      externalHeartbeatConfigured: Boolean(config.externalHeartbeatUrl),
    },
    'Starting Atlas',
  );

  const dbHandle = openDatabase(config.databasePath);
  const repo = new AtlasRepository(dbHandle.db);

  const discord = new DiscordAlertClient({
    enabled: config.alertsEnabled,
    webhookUrl: config.discordWebhookUrl,
    mention: config.discordMention,
    publicUrl: config.publicUrl,
    logger: logger.child({ module: 'alerts' }),
  });

  const scheduler = new MonitorScheduler({
    monitors,
    repo,
    logger: logger.child({ module: 'scheduler' }),
    publicUrl: config.publicUrl,
    maxConcurrency: config.checkConcurrency,
    alertDegradedEnabled: config.alertDegradedEnabled,
    reminderHours: config.alertReminderHours,
    alerts: discord,
  });

  const statusService = new StatusService({
    monitors,
    repo,
    showResponseTimes: config.showResponseTimes,
  });

  const staticDir = resolveStaticDir();
  const app = await buildApp(
    {
      statusService,
      scheduler,
      rateLimit: {
        max: config.rateLimitMax,
        timeWindowMs: config.rateLimitWindowMs,
        trustCfIp: config.trustCfIp,
      },
      staticDir,
    },
    { loggerInstance: logger.child({ module: 'http' }) },
  );

  const externalHeartbeat = new ExternalHeartbeatPinger({
    url: config.externalHeartbeatUrl,
    intervalSeconds: config.externalHeartbeatIntervalSeconds,
    publicUrl: config.publicUrl,
    isHealthy: () => scheduler.isHealthy(),
    logger: logger.child({ module: 'external-heartbeat' }),
  });

  scheduler.start();
  externalHeartbeat.start();

  await app.listen({ host: config.host, port: config.port });
  logger.info({ host: config.host, port: config.port, staticServed: Boolean(staticDir) }, 'Atlas listening');

  void discord.sendStartup(monitors.length, APP_VERSION);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down Atlas cleanly');
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    try {
      externalHeartbeat.stop();
      await scheduler.stop(10_000);
      await app.close();
      dbHandle.close();
      logger.info('Atlas stopped cleanly');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();
