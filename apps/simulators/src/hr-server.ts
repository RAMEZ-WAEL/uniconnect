import Fastify from 'fastify';
import { z } from 'zod';
import { createState, registerControl, safeEqual } from './control.js';
import { HR_DEPARTMENTS, HR_REVISIONS, buildHrDataset } from './hr-data.js';

export interface HrServerOptions {
  apiKey: string;
  controlToken: string;
  revision?: number;
}

const listQuery = z.object({
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/**
 * Simulated HR / Staff Directory.
 * - Auth: `Authorization: Bearer <key>`.
 * - Cursor pagination: `?cursor=&limit=`, response `{ items, nextCursor }`.
 * - camelCase fields, nested `name`, department codes resolved via `/v2/departments`.
 */
export function createHrServer(options: HrServerOptions) {
  const app = Fastify({ logger: false });
  const state = createState(options.revision ?? 1);
  registerControl(app, state, { controlToken: options.controlToken, maxRevision: HR_REVISIONS });

  app.addHook('preHandler', async (request, reply) => {
    if (request.url.startsWith('/__control') || request.url === '/health') return;
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!safeEqual(token, options.apiKey)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  app.get('/health', async () => ({
    status: 'UP',
    component: 'hr-directory',
    revision: state.revision,
  }));

  app.get('/v2/departments', async () => ({ items: HR_DEPARTMENTS }));

  app.get('/v2/employees', async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_query' });
    const offset = parsed.data.cursor ? Number(parsed.data.cursor) : 0;
    const all = buildHrDataset(state.revision);
    const items = all.slice(offset, offset + parsed.data.limit);
    const nextOffset = offset + items.length;
    return { items, nextCursor: nextOffset < all.length ? String(nextOffset) : null };
  });

  app.get<{ Params: { id: string } }>('/v2/employees/:id', async (request, reply) => {
    const record = buildHrDataset(state.revision).find((e) => e.employeeId === request.params.id);
    if (!record) return reply.code(404).send({ error: 'employee_not_found' });
    return record;
  });

  return { app, state };
}
