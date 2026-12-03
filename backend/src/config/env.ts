import 'dotenv/config';
import { z } from 'zod';

export class ConfigError extends Error {
  override name = 'ConfigError';
}

const boolFromEnv = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return defaultValue;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
      if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
    }
    return value;
  }, z.boolean());

const intFromEnv = (defaultValue: number, min: number, max: number) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return defaultValue;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!/^-?\d+$/.test(trimmed)) return value;
      return Number(trimmed);
    }
    return value;
  }, z.number().int().min(min).max(max));

const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().optional());

const optionalHttpUrl = z.preprocess((value) => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}, z
  .string()
  .url('must be a valid http(s) URL')
  .refine((u) => {
    try {
      const parsed = new URL(u);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must use http or https protocol')
  .optional());

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    HOST: z.string().trim().min(1).default('0.0.0.0'),
    PORT: intFromEnv(3000, 1, 65535),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    DATABASE_PATH: z.string().trim().min(1).default('./data/atlas.db'),
    MONITORS_CONFIG_PATH: z.string().trim().min(1).default('./config/monitors.yaml'),
    PUBLIC_URL: z
      .string()
      .trim()
      .url('must be a valid URL')
      .default('https://status.yudistira.dev'),
    SHOW_RESPONSE_TIMES: boolFromEnv(true),
    CHECK_CONCURRENCY: intFromEnv(5, 1, 50),
    FAILURE_THRESHOLD: intFromEnv(3, 1, 20),
    RECOVERY_THRESHOLD: intFromEnv(2, 1, 20),
    DEGRADED_THRESHOLD: intFromEnv(2, 1, 20),
    ATLAS_ALERTS_ENABLED: boolFromEnv(false),
    ALERT_DEGRADED_ENABLED: boolFromEnv(true),
    ALERT_REMINDER_HOURS: intFromEnv(6, 0, 168),
    DISCORD_WEBHOOK_URL: optionalHttpUrl,
    DISCORD_MENTION: optionalTrimmedString,
    ATLAS_EXTERNAL_HEARTBEAT_URL: optionalHttpUrl,
    EXTERNAL_HEARTBEAT_INTERVAL_SECONDS: intFromEnv(60, 15, 3600),
    RATE_LIMIT_MAX: intFromEnv(120, 10, 10_000),
    RATE_LIMIT_WINDOW_MS: intFromEnv(60_000, 1000, 3_600_000),
    TRUST_CF_IP: boolFromEnv(true),
  })
  .superRefine((data, ctx) => {
    if (data.ATLAS_ALERTS_ENABLED && !data.DISCORD_WEBHOOK_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DISCORD_WEBHOOK_URL'],
        message: 'is required when ATLAS_ALERTS_ENABLED=true',
      });
    }
  });

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  host: string;
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  databasePath: string;
  monitorsConfigPath: string;
  publicUrl: string;
  showResponseTimes: boolean;
  checkConcurrency: number;
  failureThreshold: number;
  recoveryThreshold: number;
  degradedThreshold: number;
  alertsEnabled: boolean;
  alertDegradedEnabled: boolean;
  alertReminderHours: number;
  discordWebhookUrl: string | null;
  discordMention: string | null;
  externalHeartbeatUrl: string | null;
  externalHeartbeatIntervalSeconds: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  trustCfIp: boolean;
}

const SECRET_KEYS = new Set(['DISCORD_WEBHOOK_URL', 'ATLAS_EXTERNAL_HEARTBEAT_URL']);

export function loadEnvConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => {
      const key = String(issue.path[0] ?? 'ENV');
      // Never echo secret values in error messages.
      if (SECRET_KEYS.has(key)) {
        return `${key}: ${issue.message}`;
      }
      return `${key}: ${issue.message}`;
    });
    throw new ConfigError(`Invalid environment configuration:\n  - ${details.join('\n  - ')}`);
  }

  const d = parsed.data;
  return {
    nodeEnv: d.NODE_ENV,
    host: d.HOST,
    port: d.PORT,
    logLevel: d.LOG_LEVEL,
    databasePath: d.DATABASE_PATH,
    monitorsConfigPath: d.MONITORS_CONFIG_PATH,
    publicUrl: d.PUBLIC_URL.replace(/\/+$/, ''),
    showResponseTimes: d.SHOW_RESPONSE_TIMES,
    checkConcurrency: d.CHECK_CONCURRENCY,
    failureThreshold: d.FAILURE_THRESHOLD,
    recoveryThreshold: d.RECOVERY_THRESHOLD,
    degradedThreshold: d.DEGRADED_THRESHOLD,
    alertsEnabled: d.ATLAS_ALERTS_ENABLED,
    alertDegradedEnabled: d.ALERT_DEGRADED_ENABLED,
    alertReminderHours: d.ALERT_REMINDER_HOURS,
    discordWebhookUrl: d.DISCORD_WEBHOOK_URL ?? null,
    discordMention: d.DISCORD_MENTION ?? null,
    externalHeartbeatUrl: d.ATLAS_EXTERNAL_HEARTBEAT_URL ?? null,
    externalHeartbeatIntervalSeconds: d.EXTERNAL_HEARTBEAT_INTERVAL_SECONDS,
    rateLimitMax: d.RATE_LIMIT_MAX,
    rateLimitWindowMs: d.RATE_LIMIT_WINDOW_MS,
    trustCfIp: d.TRUST_CF_IP,
  };
}
