import { type Db, type DbClient, isUniqueViolation, withTransaction } from '../db/pool.js';
import type { NormalizedStaff, NormalizedStudent } from '../integrations/types.js';
import { storable, toJsonb } from '../lib/text.js';
import {
  type ApplyOutcome,
  type Counters,
  type FailureInput,
  RecordConflictError,
  type RunContext,
  type SyncStore,
} from './types.js';

/** Milliseconds since the run started, capped: after 25 days they no longer fit the integer column. */
export const DURATION_MS = `LEAST(EXTRACT(EPOCH FROM (now() - COALESCE(started_at, now()))) * 1000, 2147483647)::int`;

async function resolveOpenFailure(client: DbClient, ctx: RunContext, externalId: string) {
  await client.query(
    `UPDATE sync_failures
        SET status = 'resolved', resolved_at = now(), resolved_by_run_id = $3
      WHERE source_system_id = $1 AND external_id = $2 AND status = 'open'`,
    [ctx.sourceId, externalId, ctx.runId],
  );
}

async function insertItem(
  client: DbClient,
  ctx: RunContext,
  item: {
    externalId: string;
    outcome: string;
    recordId?: string | null;
    reasonCode?: string | null;
    message?: string | null;
    details?: unknown;
  },
) {
  await client.query(
    `INSERT INTO sync_run_items (run_id, external_id, outcome, record_id, reason_code, message, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      ctx.runId,
      storable(item.externalId),
      item.outcome,
      item.recordId ?? null,
      item.reasonCode ?? null,
      item.message == null ? null : storable(item.message),
      toJsonb(item.details),
    ],
  );
}

// Upserts are single statements: the WHERE on the conflict branch makes unchanged data a no-op,
// and `xmax = 0` tells an insert from an update. Re-running with the same data writes nothing.
async function upsertStudent(
  client: DbClient,
  ctx: RunContext,
  externalId: string,
  r: NormalizedStudent,
  hash: string,
) {
  return client.query<{ id: string; inserted: boolean }>(
    `INSERT INTO students (source_system_id, external_id, student_number, first_name, last_name, email,
                           program_code, program_name, enrollment_status, intake_year, source_updated_at, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (source_system_id, external_id) DO UPDATE SET
       student_number = EXCLUDED.student_number, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
       email = EXCLUDED.email, program_code = EXCLUDED.program_code, program_name = EXCLUDED.program_name,
       enrollment_status = EXCLUDED.enrollment_status, intake_year = EXCLUDED.intake_year,
       source_updated_at = EXCLUDED.source_updated_at, content_hash = EXCLUDED.content_hash, last_changed_at = now()
     WHERE students.content_hash IS DISTINCT FROM EXCLUDED.content_hash
     RETURNING id, (xmax = 0) AS inserted`,
    [
      ctx.sourceId,
      externalId,
      r.studentNumber,
      r.firstName,
      r.lastName,
      r.email,
      r.programCode,
      r.programName,
      r.enrollmentStatus,
      r.intakeYear,
      r.sourceUpdatedAt,
      hash,
    ],
  );
}

async function upsertStaff(
  client: DbClient,
  ctx: RunContext,
  externalId: string,
  r: NormalizedStaff,
  hash: string,
) {
  return client.query<{ id: string; inserted: boolean }>(
    `INSERT INTO staff (source_system_id, external_id, employee_number, first_name, last_name, email, department_code,
                        department_name, job_title, staff_category, employment_status, start_date, source_updated_at, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (source_system_id, external_id) DO UPDATE SET
       employee_number = EXCLUDED.employee_number, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
       email = EXCLUDED.email, department_code = EXCLUDED.department_code, department_name = EXCLUDED.department_name,
       job_title = EXCLUDED.job_title, staff_category = EXCLUDED.staff_category,
       employment_status = EXCLUDED.employment_status, start_date = EXCLUDED.start_date,
       source_updated_at = EXCLUDED.source_updated_at, content_hash = EXCLUDED.content_hash, last_changed_at = now()
     WHERE staff.content_hash IS DISTINCT FROM EXCLUDED.content_hash
     RETURNING id, (xmax = 0) AS inserted`,
    [
      ctx.sourceId,
      externalId,
      r.employeeNumber,
      r.firstName,
      r.lastName,
      r.email,
      r.departmentCode,
      r.departmentName,
      r.jobTitle,
      r.staffCategory,
      r.employmentStatus,
      r.startDate,
      r.sourceUpdatedAt,
      hash,
    ],
  );
}

export function createPgSyncStore(db: Db): SyncStore {
  return {
    async markRunning(runId) {
      await db.query(
        `UPDATE sync_runs SET status = 'running', started_at = now() WHERE id = $1 AND status = 'queued'`,
        [runId],
      );
    },

    async applyValid(ctx, externalId, record, hash): Promise<ApplyOutcome> {
      try {
        return await withTransaction(db, async (client) => {
          const result =
            ctx.entityType === 'student'
              ? await upsertStudent(client, ctx, externalId, record as NormalizedStudent, hash)
              : await upsertStaff(client, ctx, externalId, record as NormalizedStaff, hash);
          const row = result.rows[0];
          const outcome: ApplyOutcome = !row ? 'unchanged' : row.inserted ? 'created' : 'updated';
          if (row) await insertItem(client, ctx, { externalId, outcome, recordId: row.id });
          await resolveOpenFailure(client, ctx, externalId);
          return outcome;
        });
      } catch (error) {
        if (isUniqueViolation(error, 'students_student_number_key')) {
          throw new RecordConflictError(
            'studentNumber',
            'Student number is already used by a different SIS record',
          );
        }
        if (isUniqueViolation(error, 'staff_employee_number_key')) {
          throw new RecordConflictError(
            'employeeNumber',
            'Personnel number is already used by a different HR record',
          );
        }
        throw error;
      }
    },

    async applySkip(ctx, externalId, reason, message) {
      await withTransaction(db, async (client) => {
        await insertItem(client, ctx, {
          externalId,
          outcome: 'skipped',
          reasonCode: reason,
          message,
        });
        if (reason !== 'duplicate_in_feed') await resolveOpenFailure(client, ctx, externalId);
      });
    },

    async applyFailure(ctx, f: FailureInput) {
      await withTransaction(db, async (client) => {
        const externalId = f.externalId ?? '(missing id)';
        await insertItem(client, ctx, {
          externalId,
          outcome: 'failed',
          reasonCode: f.code,
          message: f.message,
          details: f.details,
        });
        if (!f.externalId) return; // cannot track a failure for a record without an identifier
        // An administrator has already decided about exactly this record. Only a different error or
        // different data is news. (A record that could not be fetched has no data to compare.)
        const known = await client.query(
          `UPDATE sync_failures SET last_run_id = $5, last_seen_at = now(), attempts = attempts + 1
            WHERE id = (SELECT id FROM sync_failures
                         WHERE source_system_id = $1 AND external_id = $2
                         ORDER BY first_seen_at DESC, id LIMIT 1)
              AND status = 'dismissed' AND error_code = $3 AND payload = $4::jsonb`,
          [ctx.sourceId, storable(f.externalId), f.code, toJsonb(f.payload), ctx.runId],
        );
        if (known.rowCount) return;
        await client.query(
          `INSERT INTO sync_failures (source_system_id, external_id, category, error_code, message, details, payload,
                                      first_run_id, last_run_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
           ON CONFLICT (source_system_id, external_id) WHERE status = 'open' DO UPDATE SET
             category = EXCLUDED.category, error_code = EXCLUDED.error_code, message = EXCLUDED.message,
             details = EXCLUDED.details, payload = COALESCE(EXCLUDED.payload, sync_failures.payload),
             last_run_id = EXCLUDED.last_run_id, last_seen_at = now(), attempts = sync_failures.attempts + 1`,
          [
            ctx.sourceId,
            storable(f.externalId),
            f.category,
            f.code,
            storable(f.message),
            toJsonb(f.details),
            toJsonb(f.payload),
            ctx.runId,
          ],
        );
      });
    },

    async saveProgress(runId, c: Counters, stats) {
      await db.query(
        `UPDATE sync_runs SET records_fetched = $2, created_count = $3, updated_count = $4, unchanged_count = $5,
                skipped_count = $6, failed_count = $7, fetch_requests = $8, fetch_retries = $9
          WHERE id = $1`,
        [
          runId,
          c.fetched,
          c.created,
          c.updated,
          c.unchanged,
          c.skipped,
          c.failed,
          stats.requests,
          stats.retries,
        ],
      );
    },

    async finishRun(ctx, { status, counters: c, stats, errorSummary, fetchCompleted }) {
      await withTransaction(db, async (client) => {
        await client.query(
          `UPDATE sync_runs SET status = $2, finished_at = now(),
                  started_at = COALESCE(started_at, now()),
                  duration_ms = ${DURATION_MS},
                  records_fetched = $3, created_count = $4, updated_count = $5, unchanged_count = $6,
                  skipped_count = $7, failed_count = $8, fetch_requests = $9, fetch_retries = $10, error_summary = $11
            WHERE id = $1 AND status IN ('queued', 'running')`,
          [
            ctx.runId,
            status,
            c.fetched,
            c.created,
            c.updated,
            c.unchanged,
            c.skipped,
            c.failed,
            stats.requests,
            stats.retries,
            errorSummary,
          ],
        );
        if (fetchCompleted) {
          await client.query(
            `UPDATE source_systems SET last_successful_sync_at = now() WHERE id = $1`,
            [ctx.sourceId],
          );
        }
      });
    },
  };
}
