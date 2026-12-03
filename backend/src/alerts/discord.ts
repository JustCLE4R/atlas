import type { Logger } from 'pino';
import type { AlertDispatcher } from '../checker/scheduler';
import type { ResolvedMonitor } from '../config/monitors';
import type { AlertAction } from '../core/state-machine';

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title: string;
  description?: string;
  color: number;
  url?: string;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

export interface DiscordWebhookPayload {
  content?: string;
  embeds: DiscordEmbed[];
}

export interface DiscordClientOptions {
  enabled: boolean;
  webhookUrl: string | null;
  mention: string | null;
  publicUrl: string;
  logger: Logger;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

const COLOR_DOWN = 0xef4444;
const COLOR_RECOVERED = 0x10b981;
const COLOR_DEGRADED = 0xf59e0b;
const COLOR_INFO = 0x6366f1;

const MAX_ATTEMPTS = 3;

export function formatAlertDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
  return parts.join(' ');
}

export function buildTransitionPayload(
  monitor: ResolvedMonitor,
  action: Exclude<AlertAction, { kind: 'none' }>,
  atMs: number,
  options: { publicUrl: string; mention: string | null },
): DiscordWebhookPayload {
  const unix = Math.floor(atMs / 1000);
  const tsIso = new Date(atMs).toISOString();

  if (action.kind === 'down') {
    const titlePrefix = action.isReminder ? 'Still down' : 'Service down';
    const payload: DiscordWebhookPayload = {
      embeds: [
        {
          title: `${titlePrefix}: ${monitor.name}`,
          color: COLOR_DOWN,
          url: options.publicUrl,
          fields: [
            { name: 'Group', value: monitor.group, inline: true },
            { name: 'Time', value: `<t:${unix}:R>`, inline: true },
            { name: 'Reason', value: action.error },
          ],
          footer: { text: `Atlas · ${options.publicUrl}` },
          timestamp: tsIso,
        },
      ],
    };
    if (options.mention) {
      payload.content = options.mention;
    }
    return payload;
  }

  if (action.kind === 'degraded') {
    return {
      embeds: [
        {
          title: `Service degraded: ${monitor.name}`,
          color: COLOR_DEGRADED,
          url: options.publicUrl,
          fields: [
            { name: 'Group', value: monitor.group, inline: true },
            { name: 'Time', value: `<t:${unix}:R>`, inline: true },
            { name: 'Reason', value: action.error },
          ],
          footer: { text: `Atlas · ${options.publicUrl}` },
          timestamp: tsIso,
        },
      ],
    };
  }

  // recovered
  const fields: DiscordEmbedField[] = [
    { name: 'Group', value: monitor.group, inline: true },
    { name: 'Time', value: `<t:${unix}:R>`, inline: true },
  ];
  if (action.durationMs !== null) {
    fields.push({ name: 'Downtime', value: formatAlertDuration(action.durationMs), inline: true });
  }

  return {
    embeds: [
      {
        title: `Recovered: ${monitor.name}`,
        color: COLOR_RECOVERED,
        url: options.publicUrl,
        fields,
        footer: { text: `Atlas · ${options.publicUrl}` },
        timestamp: tsIso,
      },
    ],
  };
}

export function buildStartupPayload(
  monitorCount: number,
  version: string,
  publicUrl: string,
  atMs: number,
): DiscordWebhookPayload {
  const unix = Math.floor(atMs / 1000);
  return {
    embeds: [
      {
        title: 'Atlas started',
        description: `Watching **${monitorCount}** monitor${monitorCount === 1 ? '' : 's'} (v${version}).`,
        color: COLOR_INFO,
        url: publicUrl,
        fields: [{ name: 'Started', value: `<t:${unix}:R>`, inline: true }],
        footer: { text: `Atlas · ${publicUrl}` },
        timestamp: new Date(atMs).toISOString(),
      },
    ],
  };
}

export class DiscordAlertClient implements AlertDispatcher {
  private readonly enabled: boolean;
  private readonly webhookUrl: string | null;
  private readonly mention: string | null;
  private readonly publicUrl: string;
  private readonly logger: Logger;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;

  constructor(options: DiscordClientOptions) {
    this.enabled = options.enabled && Boolean(options.webhookUrl);
    this.webhookUrl = options.webhookUrl;
    this.mention = options.mention;
    this.publicUrl = options.publicUrl;
    this.logger = options.logger;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async sendStartup(monitorCount: number, version: string, atMs = Date.now()): Promise<boolean> {
    const payload = buildStartupPayload(monitorCount, version, this.publicUrl, atMs);
    return this.deliver('startup', payload);
  }

  async sendTransition(monitor: ResolvedMonitor, action: AlertAction, atMs: number): Promise<void> {
    if (action.kind === 'none') return;
    const payload = buildTransitionPayload(monitor, action, atMs, {
      publicUrl: this.publicUrl,
      mention: this.mention,
    });
    await this.deliver(`${monitor.id}:${action.kind}`, payload);
  }

  private async deliver(label: string, payload: DiscordWebhookPayload): Promise<boolean> {
    if (!this.enabled || !this.webhookUrl) {
      this.logger.info(
        { alert: label, title: payload.embeds[0]?.title, fields: payload.embeds[0]?.fields },
        'Discord alerts disabled; alert logged locally',
      );
      return false;
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await this.fetchImpl(this.webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        });

        if (res.ok) {
          this.logger.info({ alert: label, status: res.status }, 'Discord alert delivered');
          return true;
        }

        if (res.status === 429 && attempt < MAX_ATTEMPTS) {
          const retryMs = await parseRetryAfterMs(res);
          this.logger.warn({ alert: label, attempt, retryMs }, 'Discord rate-limited alert; retrying');
          await this.sleepImpl(retryMs);
          continue;
        }

        await res.body?.cancel().catch(() => undefined);
        this.logger.warn({ alert: label, attempt, status: res.status }, 'Discord webhook returned error');

        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          return false;
        }
      } catch (err) {
        const errName = err instanceof Error ? err.name : 'Error';
        // Never log err.message directly in case a fetch wrapper embeds the webhook URL.
        this.logger.warn({ alert: label, attempt, errName }, 'Discord webhook request failed');
      }

      if (attempt < MAX_ATTEMPTS) {
        await this.sleepImpl(attempt * 1000);
      }
    }

    this.logger.error({ alert: label }, 'Discord alert failed after maximum retries');
    return false;
  }
}

async function parseRetryAfterMs(res: Response): Promise<number> {
  try {
    const body = (await res.json()) as { retry_after?: number };
    if (typeof body.retry_after === 'number' && Number.isFinite(body.retry_after) && body.retry_after >= 0) {
      // Discord returns retry_after in seconds (float)
      return Math.min(60_000, Math.ceil(body.retry_after * 1000));
    }
  } catch {
    // Fallback to Retry-After header
  }
  const header = res.headers.get('retry-after');
  if (header) {
    const sec = Number(header);
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.min(60_000, Math.ceil(sec * 1000));
    }
  }
  return 2000;
}
