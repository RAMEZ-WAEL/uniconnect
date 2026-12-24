import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify';
import {
  type ZodTypeProvider,
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { SESSION_COOKIE, resolveSession, sessionCookie } from './auth/sessions.js';
import type { AppConfig } from './config.js';
import type { Db } from './db/pool.js';
import type { AdapterFactory } from './integrations/registry.js';
import { AppError } from './lib/errors.js';
import { findNotStorable } from './lib/text.js';
import { registerAuthRoutes } from './modules/auth-routes.js';
import { registerDashboardRoutes } from './modules/dashboard-routes.js';
import { registerFailureRoutes } from './modules/failures-routes.js';
import { registerIntegrationRoutes } from './modules/integrations-routes.js';
import { registerRecordRoutes } from './modules/records-routes.js';
import { registerRunRoutes } from './modules/runs-routes.js';
import { registerSystemRoutes } from './modules/system-routes.js';
import { registerUserRoutes } from './modules/users-routes.js';
import { SyncRunner } from './sync/runner.js';

export const API_VERSION = '0.1.0';

export interface AppDeps {
  config: AppConfig;
  db: Db;
  adapterFor: AdapterFactory;
  logger?: boolean | object;
}

export type App = FastifyInstance;

declare module 'fastify' {
  interface FastifyInstance {
    runner: SyncRunner;
  }
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(deps: AppDeps): Promise<App> {
  const { config, db } = deps;
  const app = Fastify({
    logger: deps.logger ?? {
      level: config.logLevel,
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers.authorization',
          'req.headers["x-api-key"]',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
    },
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming)
        ? incoming
        : randomUUID();
    },
    // Only the entry the proxy itself added to X-Forwarded-For is trusted. Trusting all of them
    // would let a client choose its own address and escape the login limit.
    trustProxy: config.trustProxy && ((_address: string, hop: number) => hop === 0),
    bodyLimit: 64 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  // Only JSON bodies are accepted; this also blocks "simple" cross-site form posts (CSRF).
  app.removeContentTypeParser('text/plain');

  const runner = new SyncRunner(db, deps.adapterFor, app.log as FastifyBaseLogger);
  app.decorate('runner', runner);
  app.decorateRequest('user', null);

  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH'],
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'UniConnect API',
        version: API_VERSION,
        description:
          'University Systems Integration Hub. Authenticate with `POST /api/v1/auth/login`; the session is an HttpOnly cookie (`uc_session`). ' +
          'Lists return `{ data, pagination }`; errors return `{ error: { code, message, details?, requestId } }`.',
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE } },
      },
      security: [{ session: [] }],
      tags: [
        { name: 'auth' },
        { name: 'dashboard' },
        { name: 'integrations' },
        { name: 'sync-runs' },
        { name: 'failures' },
        { name: 'records' },
        { name: 'admin' },
        { name: 'system' },
      ],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs' });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    if (STATE_CHANGING.has(request.method)) {
      const origin = request.headers.origin;
      if (origin && !config.corsOrigins.includes(origin)) {
        throw new AppError(403, 'origin_not_allowed', 'Cross-origin request blocked');
      }
    }
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    const session = await resolveSession(db, token, config.sessionTtlMs);
    if (!session) return;
    request.user = session.user;
    if (session.renewedUntil)
      reply.setCookie(SESSION_COOKIE, token, {
        ...sessionCookie(config.cookieSecure),
        expires: session.renewedUntil,
      });
  });

  app.addHook('preValidation', async (request) => {
    const path = findNotStorable({ query: request.query, body: request.body });
    if (path)
      throw new AppError(400, 'validation_error', 'Request validation failed', [
        {
          path: path.replace(/^(query|body)\./, ''),
          message: 'Contains characters that are not allowed',
        },
      ]);
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    if (!request.url.startsWith('/api/docs')) {
      reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
      reply.header('cache-control', 'no-store');
    }
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((v) => ({
        path: (v.instancePath || '').replace(/^\//, '').replace(/\//g, '.') || '(body)',
        message: v.message ?? 'Invalid value',
      }));
      return reply.code(400).send({
        error: {
          code: 'validation_error',
          message: 'Request validation failed',
          details,
          requestId,
        },
      });
    }
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
          requestId,
        },
      });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      const code =
        status === 429 ? 'rate_limited' : status === 415 ? 'unsupported_media_type' : 'bad_request';
      const message =
        status === 429 ? 'Too many requests. Please wait and try again.' : (error as Error).message;
      return reply.code(status).send({ error: { code, message, requestId } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({
      error: { code: 'internal_error', message: 'An unexpected error occurred', requestId },
    });
  });

  app.setNotFoundHandler((request, reply) => {
    reply
      .code(404)
      .send({ error: { code: 'not_found', message: 'Route not found', requestId: request.id } });
  });

  await app.register(
    async (api) => {
      registerAuthRoutes(api, deps);
      registerDashboardRoutes(api, deps);
      registerIntegrationRoutes(api, deps);
      registerRunRoutes(api, deps);
      registerFailureRoutes(api, deps);
      registerRecordRoutes(api, deps);
      registerUserRoutes(api, deps);
      registerSystemRoutes(api, deps);
    },
    { prefix: '/api/v1' },
  );

  app.addHook('onClose', async () => {
    await runner.idle();
  });

  return app as unknown as App;
}

export type Api = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>;
