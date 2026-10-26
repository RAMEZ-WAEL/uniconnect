import Fastify from 'fastify';
import { z } from 'zod';
import { createState, registerControl, safeEqual } from './control.js';
import { SIS_PROGRAMS, SIS_REVISIONS, buildSisDataset } from './sis-data.js';

export interface SisServerOptions {
  apiKey: string;
  controlToken: string;
  revision?: number;
}

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  per_page: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Simulated Student Information System.
 * - Auth: `X-API-Key` header.
 * - Offset pagination: `?page=&per_page=`, response `{ data, meta: { page, per_page, total, total_pages } }`.
 * - snake_case fields, status codes ENR/LOA/GRD/WDN/APP.
 */
export function createSisServer(options: SisServerOptions) {
  const app = Fastify({ logger: false });
  const state = createState(options.revision ?? 1);
  registerControl(app, state, { controlToken: options.controlToken, maxRevision: SIS_REVISIONS });

  app.addHook('preHandler', async (request, reply) => {
    if (request.url.startsWith('/__control') || request.url === '/health') return;
    const key = request.headers['x-api-key'];
    if (typeof key !== 'string' || !safeEqual(key, options.apiKey)) {
      return reply.code(401).send({ error: 'invalid_api_key' });
    }
  });

  app.get('/health', async () => ({ status: 'ok', system: 'sis', revision: state.revision }));

  app.get('/api/programs', async () => ({ data: SIS_PROGRAMS }));

  app.get('/api/students', async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_query' });
    const { page, per_page } = parsed.data;
    const all = buildSisDataset(state.revision);
    const start = (page - 1) * per_page;
    return {
      data: all.slice(start, start + per_page),
      meta: {
        page,
        per_page,
        total: all.length,
        total_pages: Math.max(1, Math.ceil(all.length / per_page)),
      },
    };
  });

  app.get<{ Params: { id: string } }>('/api/students/:id', async (request, reply) => {
    const record = buildSisDataset(state.revision).find((s) => s.id === request.params.id);
    if (!record) return reply.code(404).send({ error: 'student_not_found' });
    return { data: record };
  });

  return { app, state };
}
