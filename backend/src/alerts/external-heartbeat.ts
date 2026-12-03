import type { Logger } from 'pino';

export interface ExternalHeartbeatOptions {
  url: string | null;
  intervalSeconds: number;
  publicUrl: string;
  isHealthy: () => boolean;
  logger: Logger;
  fetchImpl?: typeof fetch;
}

/**
 * Periodically pings an external dead-man's-switch URL (e.g. healthchecks.io)
 * while Atlas's scheduler loop is healthy. Never logs the secret URL.
 */
export class ExternalHeartbeatPinger {
  private readonly url: string | null;
  private readonly intervalMs: number;
  private readonly publicUrl: string;
  private readonly isHealthy: () => boolean;
  private readonly logger: Logger;
  private readonly fetchImpl: typeof fetch;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: ExternalHeartbeatOptions) {
    this.url = options.url;
    this.intervalMs = Math.max(15, options.intervalSeconds) * 1000;
    this.publicUrl = options.publicUrl;
    this.isHealthy = options.isHealthy;
    this.logger = options.logger;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  start(): void {
    if (!this.url || this.timer) return;
    void this.pingOnce();
    this.timer = setInterval(() => {
      void this.pingOnce();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async pingOnce(): Promise<boolean> {
    if (!this.url || !this.isHealthy()) return false;
    try {
      const res = await this.fetchImpl(this.url, {
        method: 'GET',
        headers: { 'user-agent': `Atlas/1.0 (+${this.publicUrl})` },
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok) {
        this.logger.warn({ status: res.status }, 'External heartbeat ping returned non-2xx');
        return false;
      }
      return true;
    } catch (err) {
      const errName = err instanceof Error ? err.name : 'Error';
      this.logger.warn({ errName }, 'External heartbeat ping failed');
      return false;
    }
  }
}
