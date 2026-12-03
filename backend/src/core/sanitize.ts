const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/gi;
const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const STACK_LINE_PATTERN = /\n\s*at\s+.+/g;

/**
 * Converts a raw internal error string into a concise, safe public message.
 * Strips URLs, IP addresses, bearer tokens, and stack traces so internal topology
 * never leaks to the public API or status page.
 */
export function sanitizePublicError(raw: string | null | undefined): string {
  if (!raw) return 'Check failed';
  const trimmed = raw.trim();
  if (!trimmed) return 'Check failed';

  const lower = trimmed.toLowerCase();
  if (lower.includes('aborted') || lower.includes('timeout') || lower.includes('timed out')) {
    return 'Request timed out';
  }
  if (lower.includes('econnrefused') || lower.includes('connection refused')) {
    return 'Connection refused';
  }
  if (lower.includes('enotfound') || lower.includes('eai_again') || lower.includes('dns')) {
    return 'DNS lookup failed';
  }
  if (lower.includes('econnreset') || lower.includes('socket hang up')) {
    return 'Connection reset';
  }
  if (lower.includes('cross-host redirect')) {
    return 'Cross-host redirect blocked';
  }

  // Strip stack traces, URLs, IPs, and tokens from any remaining message.
  const firstLine = trimmed.replace(STACK_LINE_PATTERN, '').split(/\r?\n/)[0] ?? trimmed;
  const cleaned = firstLine
    .replace(URL_PATTERN, '[redacted-url]')
    .replace(BEARER_PATTERN, 'Bearer [redacted]')
    .replace(IPV4_PATTERN, '[redacted-ip]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'Check failed';
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}
