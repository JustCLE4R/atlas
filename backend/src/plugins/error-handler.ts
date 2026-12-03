import type { ProblemDetails } from '@atlas/shared';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export class HttpProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers?: Record<string, string>;

  constructor(status: number, code: string, detail: string, headers?: Record<string, string>) {
    super(detail);
    this.name = 'HttpProblem';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

const STATUS_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: string,
  detail: string,
  headers?: Record<string, string>,
): FastifyReply {
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      reply.header(k, v);
    }
  }
  const body: ProblemDetails = {
    type: 'about:blank',
    title: STATUS_TITLES[status] ?? 'Error',
    status,
    detail,
    instance: request.url,
    requestId: request.id,
    code,
  };
  return reply.status(status).type('application/problem+json').send(body);
}

export function registerProblemDetailsHandlers(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | HttpProblem, request, reply) => {
    if (err instanceof HttpProblem) {
      return sendProblem(request, reply, err.status, err.code, err.message, err.headers);
    }
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      request.log.error({ err }, 'Unhandled request error');
      // Never leak internal error messages or stack traces on 5xx responses.
      return sendProblem(request, reply, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
    }
    return sendProblem(request, reply, status, 'REQUEST_ERROR', err.message || 'Invalid request.');
  });

  app.setNotFoundHandler((request, reply) => {
    return sendProblem(request, reply, 404, 'NOT_FOUND', 'The requested resource was not found.');
  });
}
