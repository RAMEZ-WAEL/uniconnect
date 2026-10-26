import type { AddressInfo } from 'node:net';
import { createHrServer, createSisServer } from '@uniconnect/simulators';
import { buildApp, type App } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import type { AppConfig } from '../src/config.js';
import { createPool, type Db } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { createAdapterFactory } from '../src/integrations/registry.js';

export const SIS_KEY = 'test-sis-key-123';
export const HR_KEY = 'test-hr-key-123';
export const CONTROL = 'test-control-token';
export const PASSWORD = 'correct-horse-battery';

/** Connects to TEST_DATABASE_URL and refuses anything that is not clearly a test database. */
export function testDb(): Db {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test'))
    throw new Error(`Refusing to run tests against "${name}": the database name must end in _test`);
  return createPool(url, 10);
}

const TABLES = [
  'sync_run_items',
  'sync_failures',
  'sync_runs',
  'students',
  'staff',
  'sessions',
  'audit_events',
  'users',
  'source_systems',
];

export async function resetDb(db: Db) {
  await migrate(db);
  await db.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
}

export async function startSimulators() {
  const sis = createSisServer({ apiKey: SIS_KEY, controlToken: CONTROL });
  const hr = createHrServer({ apiKey: HR_KEY, controlToken: CONTROL });
  await sis.app.listen({ host: '127.0.0.1', port: 0 });
  await hr.app.listen({ host: '127.0.0.1', port: 0 });
  const url = (a: typeof sis.app) => `http://127.0.0.1:${(a.server.address() as AddressInfo).port}`;
  return {
    sis,
    hr,
    sisUrl: url(sis.app),
    hrUrl: url(hr.app),
    close: async () => {
      await sis.app.close();
      await hr.app.close();
    },
  };
}

export function testConfig(
  urls: { sisUrl: string; hrUrl: string },
  overrides: Partial<AppConfig> = {},
): AppConfig {
  return {
    env: 'test',
    logLevel: 'silent',
    host: '127.0.0.1',
    port: 0,
    corsOrigins: ['http://localhost:5173'],
    cookieSecure: false,
    sessionTtlMs: 3600_000,
    databaseUrl: process.env.TEST_DATABASE_URL!,
    sources: {
      sis: { baseUrl: urls.sisUrl, apiKey: SIS_KEY },
      hr: { baseUrl: urls.hrUrl, apiKey: HR_KEY },
    },
    healthCheckIntervalMs: 0,
    trustProxy: false,
    loginRateLimit: { max: 1000, windowMs: 60_000 },
    ...overrides,
  };
}

/** Inserts source systems (fast retry settings) and one user per role. */
export async function seedTestData(db: Db, urls: { sisUrl: string; hrUrl: string }) {
  await db.query(
    `INSERT INTO source_systems (key, name, entity_type, base_url, timeout_ms, max_retries, retry_base_delay_ms, page_size)
     VALUES ('sis', 'Student Information System', 'student', $1, 2000, 3, 10, 50),
            ('hr', 'HR / Staff Directory', 'staff', $2, 2000, 3, 10, 20)`,
    [urls.sisUrl, urls.hrUrl],
  );
  const hash = await hashPassword(PASSWORD);
  for (const role of ['admin', 'operator', 'viewer']) {
    await db.query(
      `INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, $2, $3, (SELECT id FROM roles WHERE name = $4))`,
      [`${role}@uniconnect.test`, `Test ${role}`, hash, role],
    );
  }
}

export async function buildTestApp(db: Db, config: AppConfig): Promise<App> {
  const noSleep = async () => undefined;
  return buildApp({ config, db, adapterFor: createAdapterFactory(config, noSleep), logger: false });
}

export async function login(app: App, role: 'admin' | 'operator' | 'viewer'): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: `${role}@uniconnect.test`, password: PASSWORD },
  });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === 'uc_session');
  return `uc_session=${cookie!.value}`;
}

export async function setSimulator(baseUrl: string, body: unknown) {
  const res = await fetch(`${baseUrl}/__control/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-control-token': CONTROL },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`control failed ${res.status}`);
}
