import { z } from 'zod';

export const monitorKindSchema = z.enum(['http', 'heartbeat']);
export type MonitorKind = z.infer<typeof monitorKindSchema>;

export const monitorStateSchema = z.enum(['up', 'degraded', 'down', 'unknown', 'paused']);
export type MonitorState = z.infer<typeof monitorStateSchema>;

export const overallStateSchema = z.enum(['operational', 'partial_outage', 'major_outage']);
export type OverallState = z.infer<typeof overallStateSchema>;

export const historyRangeSchema = z.enum(['24h', '7d', '30d', '90d']);
export type HistoryRange = z.infer<typeof historyRangeSchema>;

export const uptimeWindowsSchema = z.object({
  h24: z.number().min(0).max(100).nullable(),
  d7: z.number().min(0).max(100).nullable(),
  d30: z.number().min(0).max(100).nullable(),
  d90: z.number().min(0).max(100).nullable(),
});
export type UptimeWindows = z.infer<typeof uptimeWindowsSchema>;

export const dailyBarSchema = z.object({
  /** UTC calendar date `YYYY-MM-DD`. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  state: monitorStateSchema,
  uptimePct: z.number().min(0).max(100).nullable(),
  checks: z.number().int().min(0),
  failures: z.number().int().min(0),
  incidents: z.number().int().min(0),
  avgLatencyMs: z.number().min(0).nullable(),
  p95LatencyMs: z.number().min(0).nullable(),
});
export type DailyBar = z.infer<typeof dailyBarSchema>;

export const latencyPointSchema = z.object({
  timestamp: z.string(),
  latencyMs: z.number().min(0).nullable(),
  state: monitorStateSchema,
});
export type LatencyPoint = z.infer<typeof latencyPointSchema>;

/**
 * Public monitor summary returned by `GET /api/v1/status`.
 * Intentionally omits internal URLs, tokens, headers, and private settings.
 */
export const publicMonitorSchema = z.object({
  id: z.string(),
  name: z.string(),
  group: z.string(),
  kind: monitorKindSchema,
  state: monitorStateSchema,
  lastCheckedAt: z.string().nullable(),
  lastChangedAt: z.string().nullable(),
  latencyMs: z.number().min(0).nullable(),
  uptime: uptimeWindowsSchema,
  bars90d: z.array(dailyBarSchema),
  sparkline24h: z.array(latencyPointSchema),
});
export type PublicMonitor = z.infer<typeof publicMonitorSchema>;

export const incidentSchema = z.object({
  id: z.number().int().positive(),
  monitorId: z.string(),
  monitorName: z.string(),
  monitorGroup: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  durationSeconds: z.number().int().min(0),
  ongoing: z.boolean(),
  initialError: z.string(),
});
export type Incident = z.infer<typeof incidentSchema>;

export const statusResponseSchema = z.object({
  overall: overallStateSchema,
  updatedAt: z.string(),
  showResponseTimes: z.boolean(),
  monitors: z.array(publicMonitorSchema),
  recentIncidents: z.array(incidentSchema),
});
export type StatusResponse = z.infer<typeof statusResponseSchema>;

export const monitorHistoryResponseSchema = z.object({
  monitorId: z.string(),
  range: historyRangeSchema,
  bars: z.array(dailyBarSchema),
  points: z.array(latencyPointSchema),
});
export type MonitorHistoryResponse = z.infer<typeof monitorHistoryResponseSchema>;

export const incidentsResponseSchema = z.object({
  days: z.number().int().min(1).max(365),
  incidents: z.array(incidentSchema),
});
export type IncidentsResponse = z.infer<typeof incidentsResponseSchema>;

export const heartbeatQuerySchema = z.object({
  status: z.enum(['ok', 'fail']).optional(),
  msg: z.string().trim().max(240).optional(),
});
export type HeartbeatQuery = z.infer<typeof heartbeatQuerySchema>;

export const heartbeatResponseSchema = z.object({
  ok: z.literal(true),
  monitorId: z.string(),
  state: monitorStateSchema,
  receivedAt: z.string(),
});
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;
