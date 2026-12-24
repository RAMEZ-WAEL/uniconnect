/**
 * Regression tests for defects found while trying to break the running system.
 * Each test failed before its fix and states the behaviour that replaced the defect.
 */
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { buildApp } from '../src/app.js';
import { SYSTEM_ACTOR } from '../src/audit/audit.js';
import { loadConfig } from '../src/config.js';
import { type Db, createPool } from '../src/db/pool.js';
import { createHrAdapter } from '../src/integrations/hr-adapter.js';
import { getJson } from '../src/integrations/http-client.js';
import { createSisAdapter, normalizeSisStudent } from '../src/integrations/sis-adapter.js';
import type { IntegrationSettings, SourceAdapter } from '../src/integrations/types.js';
import { executeSyncRun } from '../src/sync/engine.js';
import { createPgSyncStore } from '../src/sync/pg-store.js';
import { SyncRunner } from '../src/sync/runner.js';
import { buildTestApp, login, resetDb, seedTestData, testConfig, testDb } from './helpers.js';

const urls = { sisUrl: 'http://127.0.0.1:1', hrUrl: 'http://127.0.0.1:1' };
const settings = (baseUrl: string): IntegrationSettings => ({
  baseUrl,
  timeoutMs: 300,
  maxRetries: 2,
  retryBaseDelayMs: 10,
  pageSize: 2,
});
const noSleep = async () => undefined;
const quiet = { info() {}, warn() {}, error() {} };

const student = (id: number, overrides: Record<string, unknown> = {}) => ({
  id: `SIS-${String(id).padStart(6, '0')}`,
  student_no: `S2024-${String(id).padStart(4, '0')}`,
  given_name: 'Ada',
  family_name: 'Lovelace',
  email: `s${id}@example.test`,
  program: { code: 'CS', title: 'Computer Science' },
  status: 'ENR',
  intake_year: 2024,
  updated_at: null,
  ...overrides,
});

/** A source that serves fixed pages, so a test decides exactly what the feed contains. */
function feed(...pages: unknown[][]): SourceAdapter {
  return {
    key: 'sis',
    entityType: 'student',
    checkHealth: async () => ({ status: 'healthy', latencyMs: 1, error: null }),
    prepare: async () => normalizeSisStudent,
    async *fetchPages() {
      yield* pages;
    },
    fetchOne: async () => null,
  };
}

let db: Db;
let app: App | undefined;
let server: Server | undefined;

beforeAll(() => {
  db = testDb();
});
afterAll(async () => {
  await db.end();
});
beforeEach(async () => {
  await resetDb(db);
  await seedTestData(db, urls);
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

const listen = async (handler: Parameters<typeof createServer>[1]) => {
  server = createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const appWith = (adapter: SourceAdapter) =>
  buildApp({ config: testConfig(urls), db, adapterFor: () => adapter, logger: false });
const start = (runner: SyncRunner) =>
  runner.start({ sourceKey: 'sis', trigger: 'manual', actor: SYSTEM_ACTOR });
const runRow = async (id: string) =>
  (await db.query('SELECT * FROM sync_runs WHERE id = $1', [id])).rows[0];

describe('one bad record does not stop the rest', () => {
  it.each([
    ['a NUL character', 'A\u0000da'],
    ['half of a surrogate pair', 'A\ud800da'],
  ])('%s in a name fails that record only', async (_label, name) => {
    app = await appWith(feed([student(1), student(2, { given_name: name }), student(3)]));
    const { id } = await start(app.runner);
    await app.runner.idle();
    expect(await runRow(id)).toMatchObject({
      status: 'partially_failed',
      created_count: 2,
      failed_count: 1,
    });
    const { rows } = await db.query('SELECT external_id, category FROM sync_failures');
    expect(rows).toEqual([{ external_id: 'SIS-000002', category: 'validation' }]);
  });

  it('a number handed from one student to the next in the same feed is not a conflict', async () => {
    app = await appWith(feed([student(1), student(2)]));
    await start(app.runner);
    await app.runner.idle();
    await app.close();
    // 1 takes the number 2 had; 2 gets a new one further down the feed.
    app = await appWith(
      feed([student(1, { student_no: 'S2024-0002' })], [student(2, { student_no: 'S2024-0009' })]),
    );
    const { id } = await start(app.runner);
    await app.runner.idle();
    expect(await runRow(id)).toMatchObject({
      status: 'succeeded',
      updated_count: 2,
      failed_count: 0,
    });
  });
});

describe('a feed that ends too early is not a success', () => {
  const sis = async (body: (page: number) => unknown) => {
    const url = await listen((req, res) => {
      const page = Number(new URL(req.url!, 'http://x').searchParams.get('page'));
      res.setHeader('content-type', 'application/json').end(JSON.stringify(body(page)));
    });
    app = await appWith(createSisAdapter(settings(url), 'key-12345678', noSleep));
    const { id } = await start(app.runner);
    await app.runner.idle();
    return runRow(id);
  };

  it('SIS: an empty page in the middle', async () => {
    const run = await sis((page) => ({
      data: page === 1 ? [student(1)] : [],
      meta: { page, total_pages: 3 },
    }));
    expect(run).toMatchObject({ status: 'partially_failed', created_count: 1 });
  });

  it('SIS: a source that ignores the page number', async () => {
    const run = await sis(() => ({ data: [student(1)], meta: { page: 1, total_pages: 3 } }));
    expect(run).toMatchObject({ status: 'partially_failed', created_count: 1, skipped_count: 0 });
  });

  it('HR: cursors that go round in circles', async () => {
    let requests = 0;
    const url = await listen((req, res) => {
      requests += 1;
      const cursor = new URL(req.url!, 'http://x').searchParams.get('cursor');
      const body = { items: [{}], nextCursor: cursor === 'a' ? 'b' : 'a' };
      res.setHeader('content-type', 'application/json').end(JSON.stringify(body));
    });
    const adapter = createHrAdapter(settings(url), 'key-12345678', noSleep);
    const readAll = async () => {
      for await (const page of adapter.fetchPages({ requests: 0, retries: 0 }))
        if (page.length === 0 || requests > 20) return;
    };
    await expect(readAll()).rejects.toThrow('did not terminate');
    expect(requests).toBeLessThan(5);
  });
});

describe('source connections', () => {
  it('a response cut off half way is retried, not treated as bad data', async () => {
    let requests = 0;
    const url = await listen((_req, res) => {
      requests += 1;
      const body = JSON.stringify({ data: student(1) });
      res.setHeader('content-type', 'application/json').setHeader('content-length', body.length);
      if (requests > 1) return void res.end(body);
      res.write(body.slice(0, 20));
      setTimeout(() => res.destroy(), 20);
    });
    await expect(getJson({ url, headers: {}, timeoutMs: 500 })).rejects.toMatchObject({
      kind: 'transient',
    });
    const adapter = createSisAdapter(settings(url), 'key-12345678', noSleep);
    requests = 0;
    const stats = { requests: 0, retries: 0 };
    expect(await adapter.fetchOne('SIS-000001', stats)).toMatchObject({ id: 'SIS-000001' });
    expect(stats.retries).toBe(1);
  });
});

describe('a source is never blocked by a run that cannot finish', () => {
  it('a run whose result could not be saved at first is saved a moment later', async () => {
    const store = createPgSyncStore(db);
    let attempts = 0;
    const flaky = {
      ...store,
      finishRun: async (...args: Parameters<typeof store.finishRun>) => {
        attempts += 1;
        if (attempts < 3) throw new Error('connection lost');
        return store.finishRun(...args);
      },
    };
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO sync_runs (source_system_id, trigger) VALUES (1, 'manual') RETURNING id`,
    );
    const ctx = { runId: rows[0]!.id, sourceId: 1, entityType: 'student' as const };
    await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: feed([student(1)]),
      store: flaky,
      log: quiet,
      sleep: noSleep,
    });
    expect(await runRow(ctx.runId)).toMatchObject({ status: 'succeeded' });
  });

  it('a run that cannot even start is marked as failed, and the next one may start', async () => {
    let broken = true;
    const runner = new SyncRunner(
      db,
      () => {
        if (broken) throw new Error('no adapter');
        return feed([student(1)]);
      },
      quiet,
    );
    await expect(start(runner)).rejects.toThrow('no adapter');
    const { rows } = await db.query('SELECT status FROM sync_runs');
    expect(rows).toEqual([{ status: 'failed' }]);
    broken = false;
    const { id } = await start(runner);
    await runner.idle();
    expect(await runRow(id)).toMatchObject({ status: 'succeeded' });
  });

  it('starts after being switched off for more than 25 days', async () => {
    // The duration in milliseconds no longer fits an integer, which used to stop the API from starting.
    await db.query(
      `INSERT INTO sync_runs (source_system_id, trigger, status, created_at, started_at)
       VALUES (1, 'manual', 'running', now() - interval '40 days', now() - interval '40 days')`,
    );
    const runner = new SyncRunner(db, () => feed(), quiet);
    expect(await runner.recoverInterrupted()).toBe(1);
  });

  it('a second API process does not declare the runs of the first one dead', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: SourceAdapter = {
      ...feed(),
      async *fetchPages() {
        yield [student(1)];
        await gate;
        yield [student(2)];
      },
    };
    const first = new SyncRunner(db, () => slow, quiet);
    const { id } = await start(first);
    const second = new SyncRunner(db, () => slow, quiet);
    expect(await second.recoverInterrupted()).toBe(0);
    release();
    await first.idle();
    expect(await runRow(id)).toMatchObject({ status: 'succeeded', created_count: 2 });
    expect(await second.recoverInterrupted()).toBe(0);
  });

  it('losing an idle database connection does not end the process', async () => {
    const pool = createPool(process.env.TEST_DATABASE_URL!, 1);
    const { rows } = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await db.query('SELECT pg_terminate_backend($1)', [rows[0]!.pid]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await pool.query('SELECT 1 AS ok')).rows).toEqual([{ ok: 1 }]);
    await pool.end();
  });
});

describe('dismissed failures', () => {
  const broken = (note: string) => student(2, { email: note });
  const failures = async () =>
    (await db.query('SELECT status, attempts FROM sync_failures ORDER BY first_seen_at')).rows;
  const syncOnce = async (record: unknown) => {
    app = await appWith(feed([student(1), record]));
    await start(app.runner);
    await app.runner.idle();
    await app.close();
    app = undefined;
  };
  const dismissAll = () =>
    db.query(
      `UPDATE sync_failures SET status = 'dismissed', resolved_at = now(), dismiss_reason = 'known'`,
    );

  it('stay dismissed while the source keeps sending the same record', async () => {
    await syncOnce(broken('not an address'));
    await dismissAll();
    await syncOnce(broken('not an address'));
    expect(await failures()).toEqual([{ status: 'dismissed', attempts: 2 }]);
  });

  it('come back when the source sends something else that is also wrong', async () => {
    await syncOnce(broken('not an address'));
    await dismissAll();
    await syncOnce(broken('still not an address'));
    expect(await failures()).toEqual([
      { status: 'dismissed', attempts: 1 },
      { status: 'open', attempts: 1 },
    ]);
  });

  it('can be dismissed once only, also by two people at the same moment', async () => {
    await syncOnce(broken('not an address'));
    const { rows } = await db.query<{ id: string }>('SELECT id FROM sync_failures');
    app = await buildTestApp(db, testConfig(urls));
    const cookie = await login(app, 'admin');
    const dismiss = (reason: string) =>
      app!.inject({
        method: 'POST',
        url: `/api/v1/failures/${rows[0]!.id}/dismiss`,
        headers: { cookie },
        payload: { reason },
      });
    const codes = (await Promise.all(['first', 'second', 'third'].map(dismiss))).map(
      (r) => r.statusCode,
    );
    expect(codes.sort()).toEqual([200, 409, 409]);
    const audit = await db.query(`SELECT 1 FROM audit_events WHERE action = 'failure.dismissed'`);
    expect(audit.rowCount).toBe(1);
  });
});

describe('a change and its audit entry are saved together or not at all', () => {
  beforeEach(async () => {
    await db.query(`
      CREATE OR REPLACE FUNCTION test_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'audit storage is full'; END $$;
      CREATE TRIGGER test_refuse_audit BEFORE INSERT ON audit_events FOR EACH ROW
        WHEN (NEW.action IN ('user.created', 'user.updated', 'integration.updated')) EXECUTE FUNCTION test_refuse_audit()`);
  });
  afterEach(async () => {
    await db.query(
      'DROP TRIGGER test_refuse_audit ON audit_events; DROP FUNCTION test_refuse_audit()',
    );
  });

  it('creating a user, changing a user, changing an integration', async () => {
    app = await buildTestApp(db, testConfig(urls));
    const cookie = await login(app, 'admin');
    const send = async (method: 'POST' | 'PATCH', url: string, payload: object) =>
      (await app!.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload }))
        .statusCode;
    const state = async () => [
      (await db.query('SELECT email, display_name, is_active FROM users ORDER BY email')).rows,
      (await db.query('SELECT key, page_size FROM source_systems ORDER BY key')).rows,
    ];
    const viewer = (
      await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'viewer@uniconnect.test'`)
    ).rows[0]!.id;
    const before = await state();
    expect(
      await send('POST', '/users', {
        email: 'new@uniconnect.test',
        displayName: 'New',
        role: 'viewer',
        password: 'long-enough-password',
      }),
    ).toBe(500);
    expect(await send('PATCH', `/users/${viewer}`, { displayName: 'Renamed' })).toBe(500);
    expect(await send('PATCH', '/integrations/sis', { pageSize: 7 })).toBe(500);
    expect(await state()).toEqual(before);
  });
});

describe('sessions and accounts', () => {
  it('using the application extends the cookie together with the session', async () => {
    app = await buildTestApp(db, testConfig(urls));
    const cookie = await login(app, 'viewer');
    const me = () => app!.inject({ url: '/api/v1/auth/me', headers: { cookie } });
    expect((await me()).cookies).toEqual([]);
    await db.query(
      `UPDATE sessions SET last_seen_at = now() - interval '5 minutes', expires_at = now() + interval '1 minute'`,
    );
    const renewed = (await me()).cookies.find((c) => c.name === 'uc_session');
    expect(`uc_session=${renewed?.value}`).toBe(cookie);
    expect(renewed?.httpOnly).toBe(true);
    expect(renewed!.expires!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
  });

  it('two administrators who demote each other at once leave one administrator', async () => {
    app = await buildTestApp(db, testConfig(urls));
    const admin = await login(app, 'admin');
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { cookie: admin },
      payload: {
        email: 'second@uniconnect.test',
        displayName: 'Second',
        role: 'admin',
        password: 'correct-horse-battery',
      },
    });
    const secondLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'second@uniconnect.test', password: 'correct-horse-battery' },
    });
    const second = `uc_session=${secondLogin.cookies[0]!.value}`;
    const firstId = (
      await app.inject({ url: '/api/v1/auth/me', headers: { cookie: admin } })
    ).json().id;
    const demote = (cookie: string, id: string) =>
      app!.inject({
        method: 'PATCH',
        url: `/api/v1/users/${id}`,
        headers: { cookie },
        payload: { role: 'viewer' },
      });
    const answers = await Promise.all([demote(admin, created.json().id), demote(second, firstId)]);
    // The other one lost the role before the request (401/403) or during it (409), but nothing crashed.
    const codes = answers.map((a) => a.statusCode).sort();
    expect(codes[0]).toBe(200);
    expect([401, 403, 409]).toContain(codes[1]);
    const { rows } = await db.query<{ count: number }>(
      `SELECT count(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'admin' AND u.is_active`,
    );
    expect(rows[0]!.count).toBe(1);
  });

  it('a made-up X-Forwarded-For header does not reset the login limit', async () => {
    const env = {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      SIS_BASE_URL: urls.sisUrl,
      HR_BASE_URL: urls.hrUrl,
      SIS_API_KEY: 'test-sis-key',
      HR_API_KEY: 'test-hr-key',
      TRUST_PROXY: 'true',
    };
    const { trustProxy } = loadConfig(env);
    app = await buildTestApp(
      db,
      testConfig(urls, { trustProxy, loginRateLimit: { max: 3, windowMs: 60_000 } }),
    );
    const codes = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        // The proxy appends the real address; everything before it was sent by the client.
        headers: { 'x-forwarded-for': `6.6.6.${i}, 10.0.0.1` },
        payload: { email: 'viewer@uniconnect.test', password: 'wrong' },
      });
      codes.push(res.statusCode);
    }
    expect(codes).toEqual([401, 401, 401, 429]);
  });
});

describe('unusual input is refused, never a 500', () => {
  it.each([
    '/students?q=%00',
    '/students?program=%00',
    '/staff?q=a%00b',
    '/staff?department=%00',
    '/failures?q=%00',
    '/failures?source=%00',
    '/sync-runs?source=%00',
    '/audit-events?actor=%00',
    '/audit-events?action=%00',
  ])('GET %s', async (path) => {
    app = await buildTestApp(db, testConfig(urls));
    const cookie = await login(app, 'admin');
    const res = await app.inject({ url: `/api/v1${path}`, headers: { cookie } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_error');
  });

  it('a NUL character in a display name', async () => {
    app = await buildTestApp(db, testConfig(urls));
    const cookie = await login(app, 'admin');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { cookie },
      payload: {
        email: 'x@y.test',
        displayName: 'a\u0000b',
        role: 'viewer',
        password: 'correct-horse-battery',
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
