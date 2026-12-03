import fs from 'node:fs';
import {
  monitorsFileSchema,
  type HeartbeatMonitorConfig,
  type HttpMonitorConfig,
  type MonitorConfig,
} from '@atlas/shared';
import yaml from 'js-yaml';
import { ConfigError } from './env';

export interface ResolvedHttpMonitor extends HttpMonitorConfig {
  failureThreshold: number;
  recoveryThreshold: number;
  degradedThreshold: number;
}

export interface ResolvedHeartbeatMonitor extends HeartbeatMonitorConfig {
  /** Secret bearer token loaded from `process.env[tokenEnv]`. Never log or expose publicly. */
  token: string;
}

export type ResolvedMonitor = ResolvedHttpMonitor | ResolvedHeartbeatMonitor;

export interface LoadMonitorsOptions {
  globalFailureThreshold: number;
  globalRecoveryThreshold: number;
  globalDegradedThreshold: number;
  env?: Record<string, string | undefined>;
}

export function parseMonitorsYaml(
  rawYaml: string,
  options: LoadMonitorsOptions,
): ResolvedMonitor[] {
  let doc: unknown;
  try {
    doc = yaml.load(rawYaml);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Failed to parse monitors YAML: ${message}`);
  }

  const parsed = monitorsFileSchema.safeParse(doc);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => {
      const pathStr = issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `${pathStr}: ${issue.message}`;
    });
    throw new ConfigError(`Invalid monitors configuration:\n  - ${details.join('\n  - ')}`);
  }

  const fileDefaults = parsed.data.defaults;
  const defaultFailure = fileDefaults?.failureThreshold ?? options.globalFailureThreshold;
  const defaultRecovery = fileDefaults?.recoveryThreshold ?? options.globalRecoveryThreshold;
  const defaultDegraded = fileDefaults?.degradedThreshold ?? options.globalDegradedThreshold;
  const env = options.env ?? process.env;

  const resolved: ResolvedMonitor[] = [];
  for (const monitor of parsed.data.monitors) {
    if (!monitor.enabled) continue;
    resolved.push(resolveMonitor(monitor, { defaultFailure, defaultRecovery, defaultDegraded }, env));
  }
  return resolved;
}

function resolveMonitor(
  monitor: MonitorConfig,
  defaults: { defaultFailure: number; defaultRecovery: number; defaultDegraded: number },
  env: Record<string, string | undefined>,
): ResolvedMonitor {
  if (monitor.kind === 'http') {
    return {
      ...monitor,
      failureThreshold: monitor.failureThreshold ?? defaults.defaultFailure,
      recoveryThreshold: monitor.recoveryThreshold ?? defaults.defaultRecovery,
      degradedThreshold: monitor.degradedThreshold ?? defaults.defaultDegraded,
    };
  }

  const token = env[monitor.tokenEnv]?.trim();
  if (!token) {
    throw new ConfigError(
      `Monitor "${monitor.id}" requires environment variable ${monitor.tokenEnv} to be set`,
    );
  }
  return {
    ...monitor,
    token,
  };
}

export function loadMonitorsFile(filePath: string, options: LoadMonitorsOptions): ResolvedMonitor[] {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Could not read monitors config at "${filePath}": ${message}`);
  }
  return parseMonitorsYaml(raw, options);
}
