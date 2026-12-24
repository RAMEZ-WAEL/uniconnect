import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { recordAudit } from '../audit/audit.js';
import { withTransaction } from '../db/pool.js';
import { actorOf, requirePermission } from '../http/auth-hooks.js';
import { errors, iso, uuidParam } from '../http/schemas.js';
import { conflict, notFound } from '../lib/errors.js';
import { likePattern, offsetOf, pageOf, paginated, paginationQuery } from '../lib/pagination.js';
import { getRun, runDto } from './runs-repo.js';

export const failureDto = z.object({
  id: z.uuid(),
  source: z.object({ key: z.string(), name: z.string() }),
  externalId: z.string(),
  status: z.enum(['open', 'resolved', 'dismissed']),
  category: z.enum(['validation', 'conflict', 'transient']),
  errorCode: z.string(),
  message: z.string(),
  details: z.unknown().nullable(),
  payload: z.unknown().nullable(),
  attempts: z.number().int(),
  firstRunId: z.uuid(),
  lastRunId: z.uuid(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  resolvedAt: z.string().nullable(),
  resolvedByRunId: z.uuid().nullable(),
  dismissedBy: z.string().nullable(),
  dismissReason: z.string().nullable(),
});

interface FailureRow {
  id: string;
  source_key: string;
  source_name: string;
  external_id: string;
  status: 'open' | 'resolved' | 'dismissed';
  category: 'validation' | 'conflict' | 'transient';
  error_code: string;
  message: string;
  details: unknown;
  payload: unknown;
  attempts: number;
  first_run_id: string;
  last_run_id: string;
  first_seen_at: Date;
  last_seen_at: Date;
  resolved_at: Date | null;
  resolved_by_run_id: string | null;
  dismissed_by_email: string | null;
  dismiss_reason: string | null;
}

const SELECT = `
  SELECT f.*, s.key AS source_key, s.name AS source_name, u.email AS dismissed_by_email
    FROM sync_failures f
    JOIN source_systems s ON s.id = f.source_system_id
    LEFT JOIN users u ON u.id = f.dismissed_by`;

const toDto = (f: FailureRow): z.infer<typeof failureDto> => ({
  id: f.id,
  source: { key: f.source_key, name: f.source_name },
  externalId: f.external_id,
  status: f.status,
  category: f.category,
  errorCode: f.error_code,
  message: f.message,
  details: f.details ?? null,
  payload: f.payload ?? null,
  attempts: f.attempts,
  firstRunId: f.first_run_id,
  lastRunId: f.last_run_id,
  firstSeenAt: iso(f.first_seen_at)!,
  lastSeenAt: iso(f.last_seen_at)!,
  resolvedAt: iso(f.resolved_at),
  resolvedByRunId: f.resolved_by_run_id,
  dismissedBy: f.dismissed_by_email,
  dismissReason: f.dismiss_reason,
});

export function registerFailureRoutes(api: Api, { db }: AppDeps) {
  const load = async (id: string) => {
    const { rows } = await db.query<FailureRow>(`${SELECT} WHERE f.id = $1`, [id]);
    if (!rows[0]) throw notFound('Failure');
    return rows[0];
  };

  api.get(
    '/failures',
    {
      preHandler: requirePermission(db, 'failures:read'),
      schema: {
        tags: ['failures'],
        summary: 'Record-level failures (default: open)',
        querystring: z.object({
          ...paginationQuery,
          status: z.enum(['open', 'resolved', 'dismissed', 'all']).default('open'),
          source: z.string().max(32).optional(),
          category: z.enum(['validation', 'conflict', 'transient']).optional(),
          q: z.string().trim().max(100).optional(),
        }),
        response: { 200: paginated(failureDto), ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      const q = request.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (q.status !== 'all') where.push(`f.status = $${params.push(q.status)}`);
      if (q.source) where.push(`s.key = $${params.push(q.source)}`);
      if (q.category) where.push(`f.category = $${params.push(q.category)}`);
      if (q.q)
        where.push(
          `(f.external_id ILIKE $${params.push(likePattern(q.q))} OR f.message ILIKE $${params.length})`,
        );
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = await db.query<{ count: number }>(
        `SELECT count(*) FROM sync_failures f JOIN source_systems s ON s.id = f.source_system_id ${clause}`,
        params,
      );
      const { rows } = await db.query<FailureRow>(
        `${SELECT} ${clause} ORDER BY f.last_seen_at DESC, f.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, q.pageSize, offsetOf(q.page, q.pageSize)],
      );
      return pageOf(rows.map(toDto), total.rows[0]?.count ?? 0, q.page, q.pageSize);
    },
  );

  api.get(
    '/failures/:id',
    {
      preHandler: requirePermission(db, 'failures:read'),
      schema: {
        tags: ['failures'],
        summary: 'Failure detail including the source payload',
        params: uuidParam,
        response: { 200: failureDto, ...errors(400, 401, 403, 404) },
      },
    },
    async (request) => toDto(await load(request.params.id)),
  );

  api.post(
    '/failures/:id/retry',
    {
      preHandler: requirePermission(db, 'failures:retry'),
      schema: {
        tags: ['failures'],
        summary: 'Re-fetch and re-process this single record',
        params: uuidParam,
        response: { 202: runDto, ...errors(400, 401, 403, 404, 409, 422) },
      },
    },
    async (request, reply) => {
      const failure = await load(request.params.id);
      if (failure.status !== 'open')
        throw conflict('failure_not_open', 'Only open failures can be retried');
      const started = await api.runner.start({
        sourceKey: failure.source_key,
        trigger: 'retry',
        actor: actorOf(request),
        scopeExternalIds: [failure.external_id],
        parentRunId: failure.last_run_id,
      });
      return reply.code(202).send((await getRun(db, started.id))!);
    },
  );

  api.post(
    '/failures/:id/dismiss',
    {
      preHandler: requirePermission(db, 'failures:dismiss'),
      schema: {
        tags: ['failures'],
        summary: 'Dismiss a failure that will not be fixed (admin)',
        params: uuidParam,
        body: z.object({ reason: z.string().trim().min(3, 'Give a short reason').max(500) }),
        response: { 200: failureDto, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request) => {
      const failure = await load(request.params.id);
      await withTransaction(db, async (client) => {
        const dismissed = await client.query(
          `UPDATE sync_failures SET status = 'dismissed', resolved_at = now(), dismissed_by = $2, dismiss_reason = $3
            WHERE id = $1 AND status = 'open'`,
          [failure.id, request.user!.id, request.body.reason],
        );
        if (!dismissed.rowCount)
          throw conflict('failure_not_open', 'Only open failures can be dismissed');
        await recordAudit(client, actorOf(request), {
          action: 'failure.dismissed',
          outcome: 'success',
          targetType: 'sync_failure',
          targetId: failure.id,
          details: {
            source: failure.source_key,
            externalId: failure.external_id,
            reason: request.body.reason,
          },
        });
      });
      return toDto(await load(failure.id));
    },
  );
}
