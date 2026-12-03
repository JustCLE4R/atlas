import crypto from 'node:crypto';
import { heartbeatQuerySchema, type HeartbeatResponse } from '@atlas/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { MonitorScheduler } from '../checker/scheduler';
import { sanitizePublicError } from '../core/sanitize';
import { sendProblem } from '../plugins/error-handler';

export interface HeartbeatRoutesOptions {
  scheduler: MonitorScheduler;
}

/**
 * Constant-time token comparison using SHA-256 digests so differing lengths
 * never short-circuit or leak timing information.
 */
export function verifyBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return false;
  const provided = match[1].trim();
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expectedToken).digest();
  return crypto.timingSafeEqual(a, b);
}

export const heartbeatRoutes: FastifyPluginAsync<HeartbeatRoutesOptions> = async (app, opts) => {
  const handler = async (
    request: { params: unknown; query: unknown; headers: { authorization?: string }; url: string; id: string },
    reply: Parameters<typeof sendProblem>[1],
  ) => {
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    const monitor = opts.scheduler.getMonitor(id);

    if (!monitor || monitor.kind !== 'heartbeat') {
      return sendProblem(
        request as Parameters<typeof sendProblem>[0],
        reply,
        404,
        'MONITOR_NOT_FOUND',
        'Heartbeat monitor not found.',
      );
    }

    if (!verifyBearerToken(request.headers.authorization, monitor.token)) {
      return sendProblem(
        request as Parameters<typeof sendProblem>[0],
        reply,
        401,
        'UNAUTHORIZED',
        'Missing or invalid bearer token.',
      );
    }

    const parsedQuery = heartbeatQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return sendProblem(
        request as Parameters<typeof sendProblem>[0],
        reply,
        400,
        'INVALID_QUERY',
        parsedQuery.error.issues[0]?.message ?? 'Invalid query parameters.',
      );
    }

    const status = parsedQuery.data.status ?? 'ok';
    const error =
      status === 'fail'
        ? sanitizePublicError(parsedQuery.data.msg ?? 'Heartbeat reported failure')
        : null;

    const nextState = await opts.scheduler.recordHeartbeat(monitor, { status, error });
    const response: HeartbeatResponse = {
      ok: true,
      monitorId: monitor.id,
      state: nextState.state,
      receivedAt: new Date(nextState.lastHeartbeatAt ?? Date.now()).toISOString(),
    };
    return reply.status(200).send(response);
  };

  app.get('/heartbeat/:id', handler);
  app.post('/heartbeat/:id', handler);
};
