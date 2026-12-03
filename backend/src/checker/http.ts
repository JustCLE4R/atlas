import type { ResolvedHttpMonitor } from '../config/monitors';
import { sanitizePublicError } from '../core/sanitize';
import type { ProbeState } from '../core/state-machine';

export interface HttpCheckResult {
  state: ProbeState;
  statusCode: number | null;
  latencyMs: number;
  /** Safe, sanitized short error for public display and storage. */
  error: string | null;
  /** Raw internal detail for structured logs only (never exposed publicly). */
  rawError: string | null;
}

export interface HttpCheckOptions {
  publicUrl: string;
  fetchImpl?: typeof fetch;
}

const MAX_SAME_HOST_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function runHttpCheck(
  monitor: ResolvedHttpMonitor,
  options: HttpCheckOptions,
): Promise<HttpCheckResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const userAgent = `Atlas/1.0 (+${options.publicUrl})`;
  const start = performance.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), monitor.timeoutMs);

  try {
    let currentUrl = new URL(monitor.url);
    const originalHost = currentUrl.hostname.toLowerCase();
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_SAME_HOST_REDIRECTS; hop++) {
      response = await fetchImpl(currentUrl.toString(), {
        method: monitor.method,
        headers: {
          'user-agent': userAgent,
          accept: 'application/json, text/plain, */*',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (!REDIRECT_STATUSES.has(response.status)) break;

      const location = response.headers.get('location');
      if (!location) break;

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        const latencyMs = Math.round(performance.now() - start);
        return {
          state: 'down',
          statusCode: response.status,
          latencyMs,
          error: 'Invalid redirect location',
          rawError: `Invalid redirect location on HTTP ${response.status}`,
        };
      }

      if (nextUrl.hostname.toLowerCase() !== originalHost) {
        const latencyMs = Math.round(performance.now() - start);
        return {
          state: 'down',
          statusCode: response.status,
          latencyMs,
          error: 'Cross-host redirect blocked',
          rawError: `Cross-host redirect refused from ${originalHost} to ${nextUrl.hostname}`,
        };
      }

      if (hop === MAX_SAME_HOST_REDIRECTS) {
        const latencyMs = Math.round(performance.now() - start);
        return {
          state: 'down',
          statusCode: response.status,
          latencyMs,
          error: 'Too many redirects',
          rawError: `Exceeded ${MAX_SAME_HOST_REDIRECTS} same-host redirects`,
        };
      }

      // Drain body before following next hop to avoid leaking sockets.
      await response.body?.cancel().catch(() => undefined);
      currentUrl = nextUrl;
    }

    if (!response) {
      const latencyMs = Math.round(performance.now() - start);
      return {
        state: 'down',
        statusCode: null,
        latencyMs,
        error: 'No response received',
        rawError: 'No response received',
      };
    }

    const statusCode = response.status;
    const statusOk = monitor.expectedStatus
      ? monitor.expectedStatus.includes(statusCode)
      : statusCode >= 200 && statusCode <= 299;

    if (!statusOk) {
      await response.body?.cancel().catch(() => undefined);
      const latencyMs = Math.round(performance.now() - start);
      return {
        state: 'down',
        statusCode,
        latencyMs,
        error: `Unexpected HTTP ${statusCode}`,
        rawError: `Unexpected HTTP ${statusCode}`,
      };
    }

    const needsBody = Boolean(monitor.bodyContains || monitor.jsonStatusField);
    if (!needsBody) {
      await response.body?.cancel().catch(() => undefined);
      const latencyMs = Math.round(performance.now() - start);
      return { state: 'up', statusCode, latencyMs, error: null, rawError: null };
    }

    const bodyText = await response.text();
    const latencyMs = Math.round(performance.now() - start);

    if (monitor.bodyContains && !bodyText.includes(monitor.bodyContains)) {
      return {
        state: 'down',
        statusCode,
        latencyMs,
        error: 'Response missing expected text',
        rawError: `Response body did not contain expected substring`,
      };
    }

    if (monitor.jsonStatusField) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        return {
          state: 'down',
          statusCode,
          latencyMs,
          error: 'Invalid JSON response',
          rawError: 'Response body is not valid JSON',
        };
      }

      if (!parsed || typeof parsed !== 'object' || !(monitor.jsonStatusField in parsed)) {
        return {
          state: 'down',
          statusCode,
          latencyMs,
          error: 'Missing status field in JSON',
          rawError: `JSON missing field "${monitor.jsonStatusField}"`,
        };
      }

      const rawValue = (parsed as Record<string, unknown>)[monitor.jsonStatusField];
      const fieldValue = typeof rawValue === 'string' ? rawValue.toLowerCase() : '';

      if (fieldValue === 'ok') {
        return { state: 'up', statusCode, latencyMs, error: null, rawError: null };
      }
      if (fieldValue === 'degraded') {
        return {
          state: 'degraded',
          statusCode,
          latencyMs,
          error: 'Service reported degraded',
          rawError: `JSON field "${monitor.jsonStatusField}" is "degraded"`,
        };
      }
      return {
        state: 'down',
        statusCode,
        latencyMs,
        error: 'Service reported unhealthy',
        rawError: `JSON field "${monitor.jsonStatusField}" returned "${String(rawValue)}"`,
      };
    }

    return { state: 'up', statusCode, latencyMs, error: null, rawError: null };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const cause = err instanceof Error && 'cause' in err ? err.cause : null;
    const rawDetail = [
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      cause instanceof Error ? cause.message : cause ? String(cause) : '',
    ]
      .filter(Boolean)
      .join(' — ');

    const publicError = controller.signal.aborted
      ? 'Request timed out'
      : sanitizePublicError(rawDetail);

    return {
      state: 'down',
      statusCode: null,
      latencyMs,
      error: publicError,
      rawError: rawDetail,
    };
  } finally {
    clearTimeout(timer);
  }
}
