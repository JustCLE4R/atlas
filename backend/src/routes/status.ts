import {
  historyRangeSchema,
  type IncidentsResponse,
  type MonitorHistoryResponse,
  type StatusResponse,
} from '@atlas/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { sendProblem } from '../plugins/error-handler';
import type { StatusService } from './status-service';

export interface StatusRoutesOptions {
  statusService: StatusService;
}

const historyQuerySchema = z.object({
  range: historyRangeSchema.default('24h'),
});

const incidentsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export const statusRoutes: FastifyPluginAsync<StatusRoutesOptions> = async (app, opts) => {
  app.get('/status', async (_request, reply): Promise<StatusResponse> => {
    reply.header('cache-control', 'no-cache');
    return opts.statusService.getStatus();
  });

  app.get('/monitors/:id/history', async (request, reply): Promise<MonitorHistoryResponse | undefined> => {
    const params = request.params as { id?: string };
    const parsedQuery = historyQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      sendProblem(
        request,
        reply,
        400,
        'INVALID_QUERY',
        'Parameter "range" must be one of 24h, 7d, 30d, 90d.',
      );
      return undefined;
    }

    const history = opts.statusService.getMonitorHistory(params.id ?? '', parsedQuery.data.range);
    if (!history) {
      sendProblem(request, reply, 404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
      return undefined;
    }
    reply.header('cache-control', 'no-cache');
    return history;
  });

  app.get('/incidents', async (request, reply): Promise<IncidentsResponse | undefined> => {
    const parsedQuery = incidentsQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      sendProblem(
        request,
        reply,
        400,
        'INVALID_QUERY',
        'Parameter "days" must be an integer between 1 and 365.',
      );
      return undefined;
    }
    reply.header('cache-control', 'no-cache');
    return {
      days: parsedQuery.data.days,
      incidents: opts.statusService.getIncidents(parsedQuery.data.days),
    };
  });
};
