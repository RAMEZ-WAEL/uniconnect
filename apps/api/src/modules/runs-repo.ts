import { z } from 'zod';
import type { Queryable } from '../db/pool.js';
import { iso } from '../http/schemas.js';
import { offsetOf } from '../lib/pagination.js';

export const runDto = z.object({
  id: z.uuid(),
  source: z.object({ key: z.string(), name: z.string() }),
  status: z.enum(['queued', 'running', 'succeeded', 'partially_failed', 'failed']),
  trigger: z.enum(['manual', 'retry']),
  scopeSize: z.number().int().nullable(),
  parentRunId: z.uuid().nullable(),
  triggeredBy: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  counts: z.object({
    fetched: z.number().int(),
    created: z.number().int(),
    updated: z.number().int(),
    unchanged: z.number().int(),
    skipped: z.number().int(),
    failed: z.number().int(),
  }),
  fetchRequests: z.number().int(),
  fetchRetries: z.number().int(),
  errorSummary: z.string().nullable(),
});
export type RunDto = z.infer<typeof runDto>;

interface RunRow {
  id: string;
  source_key: string;
  source_name: string;
  status: RunDto['status'];
  trigger: RunDto['trigger'];
  scope_size: number | null;
  parent_run_id: string | null;
  triggered_by_email: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  duration_ms: number | null;
  records_fetched: number;
  created_count: number;
  updated_count: number;
  unchanged_count: number;
  skipped_count: number;
  failed_count: number;
  fetch_requests: number;
  fetch_retries: number;
  error_summary: string | null;
}

const SELECT_RUN = `
  SELECT r.*, s.key AS source_key, s.name AS source_name, u.email AS triggered_by_email,
         cardinality(r.scope_external_ids) AS scope_size
    FROM sync_runs r
    JOIN source_systems s ON s.id = r.source_system_id
    LEFT JOIN users u ON u.id = r.triggered_by`;

export function toRunDto(r: RunRow): RunDto {
  return {
    id: r.id,
    source: { key: r.source_key, name: r.source_name },
    status: r.status,
    trigger: r.trigger,
    scopeSize: r.scope_size,
    parentRunId: r.parent_run_id,
    triggeredBy: r.triggered_by_email,
    createdAt: iso(r.created_at)!,
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
    durationMs: r.duration_ms,
    counts: {
      fetched: r.records_fetched,
      created: r.created_count,
      updated: r.updated_count,
      unchanged: r.unchanged_count,
      skipped: r.skipped_count,
      failed: r.failed_count,
    },
    fetchRequests: r.fetch_requests,
    fetchRetries: r.fetch_retries,
    errorSummary: r.error_summary,
  };
}

export interface RunFilter {
  source?: string;
  status?: string;
  page: number;
  pageSize: number;
}

export async function listRuns(
  db: Queryable,
  f: RunFilter,
): Promise<{ rows: RunDto[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.source) where.push(`s.key = $${params.push(f.source)}`);
  if (f.status) where.push(`r.status = $${params.push(f.status)}`);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ count: number }>(
    `SELECT count(*) FROM sync_runs r JOIN source_systems s ON s.id = r.source_system_id ${clause}`,
    params,
  );
  const { rows } = await db.query<RunRow>(
    `${SELECT_RUN} ${clause} ORDER BY r.created_at DESC, r.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.pageSize, offsetOf(f.page, f.pageSize)],
  );
  return { rows: rows.map(toRunDto), total: total.rows[0]?.count ?? 0 };
}

export async function getRun(db: Queryable, id: string): Promise<RunDto | null> {
  const { rows } = await db.query<RunRow>(`${SELECT_RUN} WHERE r.id = $1`, [id]);
  return rows[0] ? toRunDto(rows[0]) : null;
}

export const runItemDto = z.object({
  id: z.number().int(),
  externalId: z.string(),
  outcome: z.enum(['created', 'updated', 'skipped', 'failed']),
  recordId: z.uuid().nullable(),
  reasonCode: z.string().nullable(),
  message: z.string().nullable(),
  details: z.unknown().nullable(),
  createdAt: z.string(),
});

export async function listRunItems(
  db: Queryable,
  runId: string,
  outcome: string | undefined,
  page: number,
  pageSize: number,
) {
  const params: unknown[] = [runId];
  const extra = outcome ? `AND outcome = $${params.push(outcome)}` : '';
  const total = await db.query<{ count: number }>(
    `SELECT count(*) FROM sync_run_items WHERE run_id = $1 ${extra}`,
    params,
  );
  const { rows } = await db.query<{
    id: number;
    external_id: string;
    outcome: 'created' | 'updated' | 'skipped' | 'failed';
    record_id: string | null;
    reason_code: string | null;
    message: string | null;
    details: unknown;
    created_at: Date;
  }>(
    `SELECT * FROM sync_run_items WHERE run_id = $1 ${extra} ORDER BY id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, offsetOf(page, pageSize)],
  );
  return {
    total: total.rows[0]?.count ?? 0,
    rows: rows.map((r) => ({
      id: r.id,
      externalId: r.external_id,
      outcome: r.outcome,
      recordId: r.record_id,
      reasonCode: r.reason_code,
      message: r.message,
      details: r.details ?? null,
      createdAt: iso(r.created_at)!,
    })),
  };
}
