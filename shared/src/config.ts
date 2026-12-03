import { z } from 'zod';

export const monitorIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Monitor id must be lowercase alphanumeric with hyphens (max 64 chars)');

const httpUrlSchema = z
  .string()
  .trim()
  .url('Must be a valid http or https URL')
  .refine((value) => /^https?:\/\//i.test(value), 'URL must use http or https protocol');

const baseMonitorFields = {
  id: monitorIdSchema,
  name: z.string().trim().min(1, 'Monitor name is required').max(80),
  group: z.string().trim().min(1).max(60).default('General'),
  public: z.boolean().default(true),
  enabled: z.boolean().default(true),
  paused: z.boolean().default(false),
};

export const httpMonitorConfigSchema = z.object({
  ...baseMonitorFields,
  kind: z.literal('http'),
  url: httpUrlSchema,
  method: z.enum(['GET', 'HEAD', 'POST']).default('GET'),
  intervalSeconds: z.number().int().min(10).max(86_400).default(60),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  expectedStatus: z.array(z.number().int().min(100).max(599)).min(1).optional(),
  bodyContains: z.string().min(1).max(200).optional(),
  jsonStatusField: z.string().trim().min(1).max(64).optional(),
  failureThreshold: z.number().int().min(1).max(20).optional(),
  recoveryThreshold: z.number().int().min(1).max(20).optional(),
  degradedThreshold: z.number().int().min(1).max(20).optional(),
});
export type HttpMonitorConfig = z.infer<typeof httpMonitorConfigSchema>;

export const heartbeatMonitorConfigSchema = z.object({
  ...baseMonitorFields,
  kind: z.literal('heartbeat'),
  periodSeconds: z.number().int().min(10).max(604_800),
  graceSeconds: z.number().int().min(0).max(86_400).default(60),
  tokenEnv: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]*$/, 'tokenEnv must be an uppercase environment variable name'),
});
export type HeartbeatMonitorConfig = z.infer<typeof heartbeatMonitorConfigSchema>;

export const monitorConfigSchema = z.discriminatedUnion('kind', [
  httpMonitorConfigSchema,
  heartbeatMonitorConfigSchema,
]);
export type MonitorConfig = z.infer<typeof monitorConfigSchema>;

export const monitorsFileSchema = z
  .object({
    defaults: z
      .object({
        failureThreshold: z.number().int().min(1).max(20).optional(),
        recoveryThreshold: z.number().int().min(1).max(20).optional(),
        degradedThreshold: z.number().int().min(1).max(20).optional(),
      })
      .optional(),
    monitors: z.array(monitorConfigSchema),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.monitors.forEach((monitor, index) => {
      if (seen.has(monitor.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['monitors', index, 'id'],
          message: `Duplicate monitor id "${monitor.id}"`,
        });
      }
      seen.add(monitor.id);
    });
  });

export type MonitorsFileConfig = z.infer<typeof monitorsFileSchema>;
