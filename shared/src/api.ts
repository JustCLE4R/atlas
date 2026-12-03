import { z } from 'zod';

/** Base path for the same-origin Fastify API. Never use a two-level subdomain. */
export const ATLAS_API_BASE_PATH = '/api/v1';

/**
 * RFC 9457 "Problem Details" error body returned by the Fastify API.
 */
export const problemDetailsSchema = z.object({
  type: z.string().default('about:blank'),
  title: z.string(),
  status: z.number().int().min(100).max(599),
  detail: z.string().optional(),
  instance: z.string().optional(),
  requestId: z.string().optional(),
  code: z.string().optional(),
});

export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

/** Liveness response returned by `GET /api/v1/health`. */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('atlas'),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
