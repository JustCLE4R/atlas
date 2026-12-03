import type { MonitorState } from '@atlas/shared';
import type { FastifyPluginAsync } from 'fastify';
import { sendProblem } from '../plugins/error-handler';
import type { StatusService } from './status-service';

export interface BadgeRoutesOptions {
  statusService: StatusService;
}

const STATE_COLORS: Record<MonitorState, string> = {
  up: '#10b981',
  degraded: '#f59e0b',
  down: '#ef4444',
  unknown: '#64748b',
  paused: '#64748b',
};

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function renderStatusBadgeSvg(label: string, state: MonitorState, uptimePct: number | null): string {
  const safeLabel = escapeXml(label);
  const valueText =
    state === 'up' && uptimePct !== null
      ? `up ${uptimePct.toFixed(2)}%`
      : state === 'degraded' && uptimePct !== null
        ? `degraded ${uptimePct.toFixed(1)}%`
        : state;
  const safeValue = escapeXml(valueText);
  const color = STATE_COLORS[state];

  const labelWidth = Math.max(46, Math.round(label.length * 6.8 + 16));
  const valueWidth = Math.max(54, Math.round(valueText.length * 6.8 + 16));
  const totalWidth = labelWidth + valueWidth;
  const labelX = Math.round(labelWidth / 2);
  const valueX = Math.round(labelWidth + valueWidth / 2);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${safeLabel}: ${safeValue}">`,
    `<title>${safeLabel}: ${safeValue}</title>`,
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-opacity=".12"/></linearGradient>`,
    `<clipPath id="r"><rect width="${totalWidth}" height="20" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${labelWidth}" height="20" fill="#18181b"/>`,
    `<rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>`,
    `<rect width="${totalWidth}" height="20" fill="url(#s)"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">`,
    `<text x="${labelX}" y="14" fill="#010101" fill-opacity=".3">${safeLabel}</text>`,
    `<text x="${labelX}" y="13">${safeLabel}</text>`,
    `<text x="${valueX}" y="14" fill="#010101" fill-opacity=".3">${safeValue}</text>`,
    `<text x="${valueX}" y="13">${safeValue}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export const badgeRoutes: FastifyPluginAsync<BadgeRoutesOptions> = async (app, opts) => {
  app.get('/badge/:id.svg', async (request, reply) => {
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    const data = opts.statusService.getBadgeData(id);
    if (!data) {
      return sendProblem(request, reply, 404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
    }

    const svg = renderStatusBadgeSvg(data.name, data.state, data.uptime30d);
    return reply
      .status(200)
      .header('content-type', 'image/svg+xml; charset=utf-8')
      .header('cache-control', 'public, max-age=60')
      .send(svg);
  });
};
