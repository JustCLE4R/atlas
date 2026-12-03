import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ATLAS_API_BASE_PATH } from '@atlas/shared';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { MonitorScheduler } from './checker/scheduler';
import { HttpProblem, registerProblemDetailsHandlers } from './plugins/error-handler';
import { badgeRoutes } from './routes/badge';
import { healthRoutes } from './routes/health';
import { heartbeatRoutes } from './routes/heartbeat';
import { statusRoutes } from './routes/status';
import type { StatusService } from './routes/status-service';

export interface BuildAppDependencies {
  statusService: StatusService;
  scheduler: MonitorScheduler;
  rateLimit?: {
    max: number;
    timeWindowMs: number;
    trustCfIp: boolean;
  } | null;
  staticDir?: string | null;
}

function computeInlineScriptHash(staticDir: string | null | undefined): string | null {
  if (!staticDir) return null;
  const indexPath = path.join(staticDir, 'index.html');
  if (!fs.existsSync(indexPath)) return null;
  const html = fs.readFileSync(indexPath, 'utf8');
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!match?.[1]) return null;
  const hash = crypto
    .createHash('sha256')
    .update(match[1].replace(/\r\n/g, '\n'), 'utf8')
    .digest('base64');
  return `'sha256-${hash}'`;
}

export async function buildApp(
  deps: BuildAppDependencies,
  options: FastifyServerOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: deps.rateLimit?.trustCfIp ?? true,
    bodyLimit: 32 * 1024,
    ...options,
  });

  registerProblemDetailsHandlers(app);

  const inlineScriptHash = computeInlineScriptHash(deps.staticDir);
  const scriptSrc = inlineScriptHash ? ["'self'", inlineScriptHash] : ["'self'"];

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc,
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
  });

  if (deps.rateLimit) {
    const { max, timeWindowMs, trustCfIp } = deps.rateLimit;
    await app.register(rateLimit, {
      global: true,
      max,
      timeWindow: timeWindowMs,
      keyGenerator: (request) => {
        if (trustCfIp) {
          const cfIp = request.headers['cf-connecting-ip'];
          if (typeof cfIp === 'string' && cfIp.trim().length > 0) {
            return cfIp.trim();
          }
        }
        return request.ip;
      },
      errorResponseBuilder: (_request, context) =>
        new HttpProblem(429, 'RATE_LIMITED', 'Too many requests. Please try again shortly.', {
          'retry-after': String(Math.ceil(context.ttl / 1000)),
        }),
    });
  }

  await app.register(healthRoutes, { prefix: ATLAS_API_BASE_PATH });
  await app.register(statusRoutes, {
    prefix: ATLAS_API_BASE_PATH,
    statusService: deps.statusService,
  });
  await app.register(heartbeatRoutes, {
    prefix: ATLAS_API_BASE_PATH,
    scheduler: deps.scheduler,
  });
  await app.register(badgeRoutes, { statusService: deps.statusService });

  if (deps.staticDir && fs.existsSync(deps.staticDir)) {
    await app.register(fastifyStatic, {
      root: deps.staticDir,
      prefix: '/',
      wildcard: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });

    app.get('/', async (_request, reply) => {
      reply.header('cache-control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  return app;
}
