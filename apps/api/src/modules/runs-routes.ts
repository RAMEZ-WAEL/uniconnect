import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { actorOf, requirePermission } from '../http/auth-hooks.js';
import { errors, uuidParam } from '../http/schemas.js';
import { notFound } from '../lib/errors.js';
import { pageOf, paginated, paginationQuery } from '../lib/pagination.js';
import { getRun, listRunItems, listRuns, runDto, runItemDto } from './runs-repo.js';

export function registerRunRoutes(api: Api, { db }: AppDeps) {
  api.get(
    '/sync-runs',
    {
      preHandler: requirePermission(db, 'syncs:read'),
      schema: {
        tags: ['sync-runs'],
        summary: 'Synchronisation history (newest first)',
        querystring: z.object({
          ...paginationQuery,
          source: z.string().max(32).optional(),
          status: z
            .enum(['queued', 'running', 'succeeded', 'partially_failed', 'failed'])
            .optional(),
        }),
        response: { 200: paginated(runDto), ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      const q = request.query;
      const { rows, total } = await listRuns(db, q);
      return pageOf(rows, total, q.page, q.pageSize);
    },
  );

  api.get(
    '/sync-runs/:id',
    {
      preHandler: requirePermission(db, 'syncs:read'),
      schema: {
        tags: ['sync-runs'],
        summary: 'Run detail and counters',
        params: uuidParam,
        response: { 200: runDto, ...errors(400, 401, 403, 404) },
      },
    },
    async (request) => {
      const run = await getRun(db, request.params.id);
      if (!run) throw notFound('Sync run');
      return run;
    },
  );

  api.get(
    '/sync-runs/:id/items',
    {
      preHandler: requirePermission(db, 'syncs:read'),
      schema: {
        tags: ['sync-runs'],
        summary: 'Per-record results of a run',
        description: 'Unchanged records are counted on the run but not stored as items.',
        params: uuidParam,
        querystring: z.object({
          ...paginationQuery,
          outcome: z.enum(['created', 'updated', 'skipped', 'failed']).optional(),
        }),
        response: { 200: paginated(runItemDto), ...errors(400, 401, 403, 404) },
      },
    },
    async (request) => {
      if (!(await getRun(db, request.params.id))) throw notFound('Sync run');
      const { page, pageSize, outcome } = request.query;
      const { rows, total } = await listRunItems(db, request.params.id, outcome, page, pageSize);
      return pageOf(rows, total, page, pageSize);
    },
  );

  api.post(
    '/sync-runs/:id/retry-failures',
    {
      preHandler: requirePermission(db, 'failures:retry'),
      schema: {
        tags: ['sync-runs'],
        summary: 'Retry the still-open failures recorded by a run',
        description:
          'Starts a retry run that re-fetches only those records from the source. 422 when nothing is open.',
        params: uuidParam,
        response: { 202: runDto, ...errors(400, 401, 403, 404, 409, 422) },
      },
    },
    async (request, reply) => {
      const run = await getRun(db, request.params.id);
      if (!run) throw notFound('Sync run');
      const { rows } = await db.query<{ external_id: string }>(
        `SELECT DISTINCT f.external_id FROM sync_failures f
           JOIN sync_run_items i ON i.external_id = f.external_id AND i.run_id = $1 AND i.outcome = 'failed'
          WHERE f.status = 'open' AND f.source_system_id = (SELECT source_system_id FROM sync_runs WHERE id = $1)
          ORDER BY f.external_id`,
        [run.id],
      );
      const started = await api.runner.start({
        sourceKey: run.source.key,
        trigger: 'retry',
        actor: actorOf(request),
        scopeExternalIds: rows.map((r) => r.external_id),
        parentRunId: run.id,
      });
      return reply.code(202).send((await getRun(db, started.id))!);
    },
  );
}
