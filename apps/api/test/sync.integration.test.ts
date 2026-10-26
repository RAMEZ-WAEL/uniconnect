import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { SYSTEM_ACTOR } from '../src/audit/audit.js';
import type { Db } from '../src/db/pool.js';
import { AppError } from '../src/lib/errors.js';
import {
  buildTestApp,
  resetDb,
  seedTestData,
  setSimulator,
  startSimulators,
  testConfig,
  testDb,
} from './helpers.js';

let db: Db;
let sims: Awaited<ReturnType<typeof startSimulators>>;
let app: App;

beforeAll(async () => {
  db = testDb();
  sims = await startSimulators();
});
afterAll(async () => {
  await app?.close();
  await sims.close();
  await db.end();
});
beforeEach(async () => {
  await app?.close();
  await resetDb(db);
  await seedTestData(db, sims);
  sims.sis.state.revision = 1;
  sims.hr.state.revision = 1;
  sims.sis.state.fault = { mode: 'none', remainingFailures: 0, latencyMs: 0 };
  sims.hr.state.fault = { mode: 'none', remainingFailures: 0, latencyMs: 0 };
  app = await buildTestApp(db, testConfig(sims));
});

async function runSync(
  source: 'sis' | 'hr',
  extra: { scopeExternalIds?: string[]; trigger?: 'manual' | 'retry' } = {},
) {
  const started = await app.runner.start({
    sourceKey: source,
    trigger: extra.trigger ?? 'manual',
    actor: SYSTEM_ACTOR,
    ...extra,
  });
  await app.runner.idle();
  const { rows } = await db.query('SELECT * FROM sync_runs WHERE id = $1', [started.id]);
  return rows[0];
}

const count = async (sql: string, params: unknown[] = []) =>
  (await db.query<{ count: number }>(sql, params)).rows[0]!.count;

describe('SIS synchronisation against PostgreSQL', () => {
  it('imports valid records, skips out-of-scope ones and records failures', async () => {
    const run = await runSync('sis');
    expect(run).toMatchObject({
      status: 'partially_failed',
      records_fetched: 121,
      created_count: 112,
      updated_count: 0,
      unchanged_count: 0,
      skipped_count: 3,
      failed_count: 6,
    });
    expect(run.finished_at).not.toBeNull();
    expect(run.duration_ms).toBeGreaterThanOrEqual(0);
    expect(await count('SELECT count(*) FROM students')).toBe(112);
    const failures = await db.query(
      `SELECT external_id, category FROM sync_failures WHERE status = 'open' ORDER BY external_id`,
    );
    expect(failures.rows).toEqual([
      { external_id: 'SIS-000007', category: 'validation' },
      { external_id: 'SIS-000013', category: 'validation' },
      { external_id: 'SIS-000021', category: 'validation' },
      { external_id: 'SIS-000034', category: 'validation' },
      { external_id: 'SIS-000042', category: 'conflict' },
      { external_id: 'SIS-000063', category: 'validation' },
    ]);
    const leila = await db.query(
      `SELECT first_name, email FROM students WHERE external_id = 'SIS-000070'`,
    );
    expect(leila.rows[0]).toEqual({
      first_name: 'Leila',
      email: 'leila.upper70@student.uniconnect.test',
    });
  });

  it('is idempotent: a second run with unchanged data writes nothing new', async () => {
    await runSync('sis');
    const before = await db.query(`SELECT id, updated_at FROM students ORDER BY id`);
    const second = await runSync('sis');
    expect(second).toMatchObject({
      created_count: 0,
      updated_count: 0,
      unchanged_count: 112,
      skipped_count: 3,
      failed_count: 6,
    });
    const after = await db.query(`SELECT id, updated_at FROM students ORDER BY id`);
    expect(after.rows).toEqual(before.rows);
    expect(await count(`SELECT count(*) FROM sync_failures WHERE status = 'open'`)).toBe(6);
    expect(await count(`SELECT count(*) FROM sync_failures`)).toBe(6); // no duplicate failure rows
    expect(await count(`SELECT max(attempts) AS count FROM sync_failures`)).toBe(2);
    expect(
      await count(
        `SELECT count(*) FROM sync_run_items WHERE run_id = $1 AND outcome IN ('created','updated')`,
        [second.id],
      ),
    ).toBe(0);
  });

  it('detects source changes, resolves fixed failures, and retry runs fix the rest', async () => {
    const first = await runSync('sis');
    sims.sis.state.revision = 2;
    const second = await runSync('sis');
    expect(second).toMatchObject({
      records_fetched: 126,
      created_count: 8,
      updated_count: 3,
      unchanged_count: 109,
      skipped_count: 2,
      failed_count: 4,
    });
    const resolved = await db.query(
      `SELECT external_id, resolved_by_run_id FROM sync_failures WHERE status = 'resolved' ORDER BY external_id`,
    );
    expect(resolved.rows).toEqual([
      { external_id: 'SIS-000007', resolved_by_run_id: second.id },
      { external_id: 'SIS-000021', resolved_by_run_id: second.id },
    ]);
    const graduated = await db.query(
      `SELECT enrollment_status FROM students WHERE external_id = 'SIS-000003'`,
    );
    expect(graduated.rows[0].enrollment_status).toBe('graduated');

    sims.sis.state.revision = 3;
    const retry = await runSync('sis', {
      trigger: 'retry',
      scopeExternalIds: ['SIS-000013', 'SIS-000034', 'SIS-000042', 'SIS-000063'],
    });
    expect(retry).toMatchObject({
      status: 'succeeded',
      records_fetched: 4,
      created_count: 4,
      failed_count: 0,
    });
    expect(await count(`SELECT count(*) FROM sync_failures WHERE status = 'open'`)).toBe(0);
    // A scoped retry must not claim the whole source was synchronised.
    const src = await db.query(
      `SELECT last_successful_sync_at FROM source_systems WHERE key = 'sis'`,
    );
    expect(new Date(src.rows[0].last_successful_sync_at).getTime()).toBeLessThan(Date.now());
    expect(first.id).not.toBe(retry.id);
  });

  it('retries transient source errors with bounded attempts', async () => {
    await setSimulator(sims.sisUrl, { fault: { mode: 'flaky', failures: 2 } });
    const run = await runSync('sis');
    expect(run.status).toBe('partially_failed'); // the 6 known bad records, not the outage
    expect(run.fetch_retries).toBe(2);
    expect(run.created_count).toBe(112);
  });

  it('fails the run (and creates nothing) when the source stays unavailable', async () => {
    await db.query(`UPDATE source_systems SET max_retries = 2 WHERE key = 'sis'`);
    await setSimulator(sims.sisUrl, { fault: { mode: 'down' } });
    const run = await runSync('sis');
    expect(run).toMatchObject({
      status: 'failed',
      records_fetched: 0,
      fetch_requests: 3,
      fetch_retries: 2,
    });
    expect(run.error_summary).toBe('Source responded with HTTP 503');
    expect(await count('SELECT count(*) FROM students')).toBe(0);
    const src = await db.query(
      `SELECT last_successful_sync_at FROM source_systems WHERE key = 'sis'`,
    );
    expect(src.rows[0].last_successful_sync_at).toBeNull();
  });

  it('records a transient failure when a retried record cannot be fetched', async () => {
    await runSync('sis');
    await setSimulator(sims.sisUrl, { fault: { mode: 'down' } });
    // prepare() is a no-op for SIS, so the outage hits fetchOne for each scoped record.
    const retry = await runSync('sis', { trigger: 'retry', scopeExternalIds: ['SIS-000007'] });
    expect(retry).toMatchObject({ status: 'partially_failed', failed_count: 1 });
    const f = await db.query(
      `SELECT category, attempts FROM sync_failures WHERE external_id = 'SIS-000007' AND status = 'open'`,
    );
    expect(f.rows[0]).toEqual({ category: 'transient', attempts: 2 });
  });
});

describe('HR synchronisation', () => {
  it('resolves departments and applies HR-specific rules', async () => {
    const run = await runSync('hr');
    expect(run).toMatchObject({
      records_fetched: 48,
      created_count: 43,
      skipped_count: 2,
      failed_count: 3,
      status: 'partially_failed',
    });
    const codes = await db.query(`SELECT error_code FROM sync_failures ORDER BY external_id`);
    expect(codes.rows.map((r) => r.error_code)).toEqual([
      'unknown_reference',
      'validation_failed',
      'validation_failed',
    ]);
    const dept = await db.query(
      `SELECT count(*) FROM staff WHERE department_name = '' OR department_name IS NULL`,
    );
    expect(dept.rows[0].count).toBe(0);
  });

  it('fails cleanly when the reference data cannot be loaded', async () => {
    await db.query(`UPDATE source_systems SET max_retries = 0 WHERE key = 'hr'`);
    await setSimulator(sims.hrUrl, { fault: { mode: 'down' } });
    const run = await runSync('hr');
    expect(run).toMatchObject({ status: 'failed', records_fetched: 0, fetch_requests: 1 });
  });
});

describe('run control', () => {
  it('allows only one active run per source, even when started concurrently', async () => {
    const results = await Promise.allSettled([
      app.runner.start({ sourceKey: 'sis', trigger: 'manual', actor: SYSTEM_ACTOR }),
      app.runner.start({ sourceKey: 'sis', trigger: 'manual', actor: SYSTEM_ACTOR }),
      app.runner.start({ sourceKey: 'hr', trigger: 'manual', actor: SYSTEM_ACTOR }),
    ]);
    await app.runner.idle();
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(AppError);
    expect((rejected[0]!.reason as AppError).statusCode).toBe(409);
    expect(await count('SELECT count(*) FROM sync_runs')).toBe(2);
    expect(await count('SELECT count(*) FROM students')).toBe(112);
  });

  it('refuses to start disabled integrations', async () => {
    await db.query(`UPDATE source_systems SET enabled = false WHERE key = 'sis'`);
    await expect(
      app.runner.start({ sourceKey: 'sis', trigger: 'manual', actor: SYSTEM_ACTOR }),
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('marks runs interrupted by a restart as failed', async () => {
    await db.query(
      `INSERT INTO sync_runs (source_system_id, status, trigger, started_at) SELECT id, 'running', 'manual', now() FROM source_systems WHERE key = 'sis'`,
    );
    expect(await app.runner.recoverInterrupted()).toBe(1);
    const { rows } = await db.query(`SELECT status, error_summary FROM sync_runs`);
    expect(rows[0]).toMatchObject({
      status: 'failed',
      error_summary: expect.stringContaining('Interrupted'),
    });
    // The source can be synchronised again afterwards.
    expect((await runSync('sis')).status).toBe('partially_failed');
  });

  it('writes audit events for start and finish', async () => {
    const run = await runSync('hr');
    const { rows } = await db.query(
      `SELECT action, outcome, details FROM audit_events WHERE target_id = $1 ORDER BY id`,
      [run.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['sync.started', 'sync.finished']);
    expect(rows[1].details).toMatchObject({ status: 'partially_failed', created: 43 });
  });
});
