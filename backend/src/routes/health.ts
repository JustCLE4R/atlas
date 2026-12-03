import type { HealthResponse } from '@atlas/shared';
import type { FastifyPluginAsync } from 'fastify';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    service: 'atlas',
    timestamp: new Date().toISOString(),
  }));
};
