import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import type { Db } from '../src/db/pool.js';
import {
  PASSWORD,
  buildTestApp,
  login,
  resetDb,
  seedTestData,
  startSimulators,
  testConfig,
  testDb,
} from './helpers.js';

let db: Db;
let sims: Awaited<ReturnType<typeof startSimulators>>;
let app: App;
const cookies: Record<string, string> = {};

beforeAll(async () => {
  db = testDb();
  sims = await startSimulators();
  await resetDb(db);
  await seedTestData(db, sims);
  app = await buildTestApp(db, testConfig(sims));
  for (const role of ['admin', 'operator', 'viewer'] as const)
    cookies[role] = await login(app, role);
});
afterAll(async () => {
  await app.close();
  await sims.close();
  await db.end();
});

const get = (url: string, role?: keyof typeof cookies) =>
  app.inject({ method: 'GET', url, headers: role ? { cookie: cookies[role] } : {} });
const post = (
  url: string,
  role: keyof typeof cookies | undefined,
  payload?: object,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method: 'POST',
    url,
    payload,
    headers: { ...(role ? { cookie: cookies[role] } : {}), ...headers },
  });
const patch = (url: string, role: keyof typeof cookies, payload: object) =>
  app.inject({ method: 'PATCH', url, payload, headers: { cookie: cookies[role] } });

describe('authentication', () => {
  it('rejects wrong passwords with a generic message and audits the attempt', async () => {
    const res = await post('/api/v1/auth/login', undefined, {
      email: 'admin@uniconnect.test',
      password: 'wrong-password',
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatchObject({
      code: 'invalid_credentials',
      message: 'Email or password is incorrect',
    });
    expect(res.json().error.requestId).toBeTruthy();
    const unknown = await post('/api/v1/auth/login', undefined, {
      email: 'nobody@uniconnect.test',
      password: 'whatever-123',
    });
    expect(unknown.json().error.message).toBe(res.json().error.message);
    const { rows } = await db.query(
      `SELECT details FROM audit_events WHERE action = 'auth.login' AND outcome = 'failure'`,
    );
    expect(rows.map((r) => r.details.reason).sort()).toEqual(['bad_password', 'unknown_account']);
    expect(JSON.stringify(rows)).not.toContain('wrong-password');
  });

  it('validates the login body', async () => {
    const res = await post('/api/v1/auth/login', undefined, {
      email: 'not-an-email',
      password: '',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_error');
  });

  it('issues an HttpOnly, SameSite session cookie and stores only its hash', async () => {
    const res = await post('/api/v1/auth/login', undefined, {
      email: 'viewer@uniconnect.test',
      password: PASSWORD,
    });
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === 'uc_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Lax');
    const { rows } = await db.query(`SELECT token_hash FROM sessions`);
    expect(rows.some((r) => r.token_hash === cookie.value)).toBe(false);
    expect(res.json()).toMatchObject({ email: 'viewer@uniconnect.test', role: 'viewer' });
    expect(res.json()).not.toHaveProperty('passwordHash');
  });

  it('returns the current user and requires a session for protected routes', async () => {
    expect((await get('/api/v1/auth/me', 'operator')).json()).toMatchObject({
      role: 'operator',
      permissions: expect.arrayContaining(['syncs:run']),
    });
    expect((await get('/api/v1/auth/me')).statusCode).toBe(401);
    expect((await get('/api/v1/students')).statusCode).toBe(401);
    const forged = await app.inject({
      method: 'GET',
      url: '/api/v1/students',
      headers: { cookie: 'uc_session=forged-token' },
    });
    expect(forged.statusCode).toBe(401);
  });

  it('logout invalidates the session server-side', async () => {
    const cookie = await login(app, 'viewer');
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } })).statusCode,
    ).toBe(200);
    const out = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie },
    });
    expect(out.statusCode).toBe(204);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } })).statusCode,
    ).toBe(401);
  });

  it('rate-limits repeated login attempts', async () => {
    const limited = await buildTestApp(
      db,
      testConfig(sims, { loginRateLimit: { max: 3, windowMs: 60_000 } }),
    );
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await limited.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin@uniconnect.test', password: 'nope-nope-nope' },
      });
      statuses.push(res.statusCode);
    }
    await limited.close();
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });
});

describe('authorisation (server-enforced)', () => {
  it('lets viewers read but not run, retry, change settings or manage users', async () => {
    expect((await get('/api/v1/integrations', 'viewer')).statusCode).toBe(200);
    expect((await post('/api/v1/integrations/sis/sync', 'viewer')).statusCode).toBe(403);
    expect((await post('/api/v1/integrations/sis/health-check', 'viewer')).statusCode).toBe(403);
    expect((await patch('/api/v1/integrations/sis', 'viewer', { pageSize: 10 })).statusCode).toBe(
      403,
    );
    expect((await get('/api/v1/users', 'viewer')).statusCode).toBe(403);
    expect((await get('/api/v1/audit-events', 'viewer')).statusCode).toBe(403);
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM audit_events WHERE action = 'authz.denied'`,
    );
    expect(rows[0].n).toBeGreaterThanOrEqual(3);
  });

  it('lets operators run syncs but not manage settings or users', async () => {
    expect((await patch('/api/v1/integrations/sis', 'operator', { pageSize: 10 })).statusCode).toBe(
      403,
    );
    expect((await get('/api/v1/users', 'operator')).statusCode).toBe(403);
    expect(
      (await post('/api/v1/integrations/hr/health-check', 'operator')).json().health.status,
    ).toBe('healthy');
  });
});

describe('synchronisation API', () => {
  let runId: string;

  it('starts a run (202), rejects a concurrent one (409) and exposes progress', async () => {
    const started = await post('/api/v1/integrations/sis/sync', 'operator');
    expect(started.statusCode).toBe(202);
    runId = started.json().id;
    // The run executes in the background, so it may already be running when the 202 is built.
    expect(['queued', 'running']).toContain(started.json().status);
    expect(started.json()).toMatchObject({
      trigger: 'manual',
      triggeredBy: 'operator@uniconnect.test',
    });
    const second = await post('/api/v1/integrations/sis/sync', 'admin');
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('sync_in_progress');
    await app.runner.idle();
    const run = (await get(`/api/v1/sync-runs/${runId}`, 'viewer')).json();
    expect(run).toMatchObject({
      status: 'partially_failed',
      counts: { fetched: 121, created: 112, skipped: 3, failed: 6 },
    });
  });

  it('lists history with filters and per-record items with pagination', async () => {
    const list = (await get('/api/v1/sync-runs?source=sis&pageSize=5', 'viewer')).json();
    expect(list.pagination).toMatchObject({ page: 1, pageSize: 5, total: 1, totalPages: 1 });
    const failed = (await get(`/api/v1/sync-runs/${runId}/items?outcome=failed`, 'viewer')).json();
    expect(failed.data).toHaveLength(6);
    expect(failed.data[0]).toMatchObject({
      outcome: 'failed',
      reasonCode: expect.any(String),
      message: expect.any(String),
    });
    const page2 = (
      await get(`/api/v1/sync-runs/${runId}/items?outcome=created&page=2&pageSize=50`, 'viewer')
    ).json();
    expect(page2.data).toHaveLength(50);
    expect(page2.pagination.totalPages).toBe(3);
  });

  it('returns 400 for invalid query parameters and 404 for unknown runs', async () => {
    expect((await get('/api/v1/sync-runs?pageSize=1000', 'viewer')).statusCode).toBe(400);
    expect((await get('/api/v1/sync-runs/not-a-uuid', 'viewer')).statusCode).toBe(400);
    expect(
      (await get('/api/v1/sync-runs/00000000-0000-4000-8000-000000000000', 'viewer')).statusCode,
    ).toBe(404);
  });

  it('exposes failures with payloads, and retries or dismisses them', async () => {
    const list = (await get('/api/v1/failures?source=sis', 'viewer')).json();
    expect(list.pagination.total).toBe(6);
    const conflictFailure = list.data.find((f: { category: string }) => f.category === 'conflict');
    expect(conflictFailure).toMatchObject({ externalId: 'SIS-000042', errorCode: 'duplicate_key' });
    const detail = (await get(`/api/v1/failures/${conflictFailure.id}`, 'viewer')).json();
    expect(detail.payload).toMatchObject({ id: 'SIS-000042' });
    const search = (await get('/api/v1/failures?q=email', 'viewer')).json();
    expect(search.pagination.total).toBe(2);

    expect((await post(`/api/v1/failures/${conflictFailure.id}/retry`, 'viewer')).statusCode).toBe(
      403,
    );
    sims.sis.state.revision = 3; // the source fixed the duplicate student number
    const retry = await post(`/api/v1/failures/${conflictFailure.id}/retry`, 'operator');
    expect(retry.statusCode).toBe(202);
    expect(retry.json()).toMatchObject({ trigger: 'retry', scopeSize: 1, parentRunId: runId });
    await app.runner.idle();
    expect((await get(`/api/v1/failures/${conflictFailure.id}`, 'viewer')).json().status).toBe(
      'resolved',
    );
    expect(
      (await post(`/api/v1/failures/${conflictFailure.id}/retry`, 'operator')).statusCode,
    ).toBe(409);

    const open = (await get('/api/v1/failures?source=sis', 'viewer')).json().data[0];
    expect(
      (await post(`/api/v1/failures/${open.id}/dismiss`, 'operator', { reason: 'known issue' }))
        .statusCode,
    ).toBe(403);
    const dismissed = await post(`/api/v1/failures/${open.id}/dismiss`, 'admin', {
      reason: 'Known test record',
    });
    expect(dismissed.json()).toMatchObject({
      status: 'dismissed',
      dismissedBy: 'admin@uniconnect.test',
    });
  });

  it('retries all open failures of a run, and reports when nothing is left', async () => {
    const res = await post(`/api/v1/sync-runs/${runId}/retry-failures`, 'operator');
    expect(res.statusCode).toBe(202);
    await app.runner.idle();
    const retryRun = (await get(`/api/v1/sync-runs/${res.json().id}`, 'viewer')).json();
    expect(retryRun).toMatchObject({ status: 'succeeded', counts: { failed: 0 } });
    const again = await post(`/api/v1/sync-runs/${runId}/retry-failures`, 'operator');
    expect(again.statusCode).toBe(422);
    expect(again.json().error.code).toBe('nothing_to_retry');
  });
});

describe('integrations, records and dashboard', () => {
  it('lets admins change settings within limits and audits the change', async () => {
    const res = await patch('/api/v1/integrations/hr', 'admin', { maxRetries: 2, pageSize: 10 });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toMatchObject({ maxRetries: 2, pageSize: 10 });
    expect((await patch('/api/v1/integrations/hr', 'admin', { maxRetries: 50 })).statusCode).toBe(
      400,
    );
    expect(
      (await patch('/api/v1/integrations/hr', 'admin', { baseUrl: 'http://evil.example' }))
        .statusCode,
    ).toBe(400);
    const { rows } = await db.query(
      `SELECT details FROM audit_events WHERE action = 'integration.updated'`,
    );
    expect(rows[0].details).toMatchObject({ changes: { maxRetries: 2, pageSize: 10 } });
  });

  it('rejects syncing a disabled integration with 422', async () => {
    await patch('/api/v1/integrations/hr', 'admin', { enabled: false });
    expect((await post('/api/v1/integrations/hr/sync', 'operator')).statusCode).toBe(422);
    await patch('/api/v1/integrations/hr', 'admin', { enabled: true });
    expect((await post('/api/v1/integrations/hr/sync', 'operator')).statusCode).toBe(202);
    await app.runner.idle();
  });

  it('searches, filters, sorts and paginates students and staff', async () => {
    const all = (await get('/api/v1/students?pageSize=10', 'viewer')).json();
    expect(all.pagination.total).toBeGreaterThan(100);
    expect(all.data).toHaveLength(10);
    const one = (await get('/api/v1/students?q=leila.upper70', 'viewer')).json();
    expect(one.data).toHaveLength(1);
    const wildcard = (await get('/api/v1/students?q=%25', 'viewer')).json();
    expect(wildcard.pagination.total).toBe(0); // % is matched literally, not as a wildcard
    const graduated = (
      await get('/api/v1/students?status=graduated&sort=intakeYear&dir=desc', 'viewer')
    ).json();
    expect(
      graduated.data.every((s: { enrollmentStatus: string }) => s.enrollmentStatus === 'graduated'),
    ).toBe(true);
    const years = graduated.data.map((s: { intakeYear: number }) => s.intakeYear);
    expect(years).toEqual([...years].sort((a, b) => b - a));
    expect((await get('/api/v1/students?sort=password', 'viewer')).statusCode).toBe(400);
    const staff = (await get('/api/v1/staff?department=DEP-CS&pageSize=100', 'viewer')).json();
    expect(staff.data.every((s: { departmentCode: string }) => s.departmentCode === 'DEP-CS')).toBe(
      true,
    );
    const facets = (await get('/api/v1/staff/facets', 'viewer')).json();
    expect(facets.departments.length).toBeGreaterThan(3);
    const detail = await get(`/api/v1/staff/${staff.data[0].id}`, 'viewer');
    expect(detail.json().employeeNumber).toMatch(/^P\d{6}$/);
  });

  it('computes dashboard figures and system status from live data', async () => {
    const summary = (await get('/api/v1/dashboard/summary', 'viewer')).json();
    expect(summary.students.total).toBe(
      (await db.query(`SELECT count(*)::int AS n FROM students`)).rows[0].n,
    );
    expect(summary.runsLast7Days).toHaveLength(7);
    expect(summary.recentRuns.length).toBeGreaterThan(0);
    const status = (await get('/api/v1/system/status', 'viewer')).json();
    expect(status.database).toMatchObject({ ok: true, schemaVersion: 2 });
    expect((await get('/api/v1/health/ready')).json()).toEqual({ status: 'ready' });
  });
});

describe('user administration', () => {
  it('creates users, rejects duplicates and weak passwords', async () => {
    const created = await post('/api/v1/users', 'admin', {
      email: 'New.Person@Uniconnect.test',
      displayName: 'New Person',
      role: 'viewer',
      password: 'a-long-enough-pass',
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      email: 'new.person@uniconnect.test',
      role: 'viewer',
      isActive: true,
    });
    expect(
      (
        await post('/api/v1/users', 'admin', {
          email: 'new.person@uniconnect.test',
          displayName: 'X',
          role: 'viewer',
          password: 'a-long-enough-pass',
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await post('/api/v1/users', 'admin', {
          email: 'short@uniconnect.test',
          displayName: 'X',
          role: 'viewer',
          password: 'short',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post('/api/v1/users', 'admin', {
          email: 'x@uniconnect.test',
          displayName: 'X',
          role: 'superuser',
          password: 'a-long-enough-pass',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('deactivating a user ends their sessions; admins cannot lock themselves out', async () => {
    const users = (await get('/api/v1/users', 'admin')).json().data;
    const target = users.find((u: { email: string }) => u.email === 'new.person@uniconnect.test');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: target.email, password: 'a-long-enough-pass' },
    });
    const cookie = `uc_session=${res.cookies.find((c) => c.name === 'uc_session')!.value}`;
    expect(
      (await patch(`/api/v1/users/${target.id}`, 'admin', { isActive: false })).json().isActive,
    ).toBe(false);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } })).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { email: target.email, password: 'a-long-enough-pass' },
        })
      ).statusCode,
    ).toBe(401);

    const me = users.find((u: { email: string }) => u.email === 'admin@uniconnect.test');
    expect((await patch(`/api/v1/users/${me.id}`, 'admin', { role: 'viewer' })).statusCode).toBe(
      400,
    );
    expect((await patch(`/api/v1/users/${me.id}`, 'admin', { isActive: false })).statusCode).toBe(
      400,
    );
  });

  it('exposes the audit log to admins with filters', async () => {
    const res = (await get('/api/v1/audit-events?action=user.&pageSize=50', 'admin')).json();
    expect(res.data.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(['user.created', 'user.updated']),
    );
    expect(JSON.stringify(res.data)).not.toContain('a-long-enough-pass');
    const roles = (await get('/api/v1/roles', 'admin')).json().data;
    expect(roles.map((r: { name: string }) => r.name)).toEqual(['admin', 'operator', 'viewer']);
  });
});

describe('HTTP hardening', () => {
  it('rejects non-JSON bodies and foreign origins on state-changing requests', async () => {
    const text = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: 'email=x',
      headers: { 'content-type': 'text/plain' },
    });
    expect(text.statusCode).toBe(415);
    const form = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: 'email=x',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(form.statusCode).toBe(415);
    const foreign = await post('/api/v1/integrations/sis/sync', 'admin', undefined, {
      origin: 'https://evil.example',
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json().error.code).toBe('origin_not_allowed');
  });

  it('sets security headers and a request id, and hides internals on 404', async () => {
    const res = await get('/api/v1/does-not-exist', 'viewer');
    expect(res.statusCode).toBe(404);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-request-id']).toBe(res.json().error.requestId);
  });

  it('serves the OpenAPI document', async () => {
    const res = await get('/api/docs/json');
    expect(res.statusCode).toBe(200);
    expect(res.json().paths).toHaveProperty('/api/v1/integrations/{key}/sync');
  });
});
