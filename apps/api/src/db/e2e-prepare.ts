/**
 * Prepares the isolated end-to-end database: migrate, wipe application data, seed demo users.
 * Refuses to touch any database whose name does not end in `_e2e`.
 */
import { createPool } from './pool.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error('E2E_DATABASE_URL is not set');
const name = new URL(url).pathname.slice(1);
if (!name.endsWith('_e2e'))
  throw new Error(`Refusing to reset "${name}": the database name must end in _e2e`);

const db = createPool(url, 2);
try {
  await migrate(db);
  await db.query(
    'TRUNCATE sync_run_items, sync_failures, sync_runs, students, staff, sessions, audit_events, users, source_systems RESTART IDENTITY CASCADE',
  );
  await seed(db, {
    sources: { sis: process.env.SIS_BASE_URL!, hr: process.env.HR_BASE_URL! },
    passwords: {
      admin: 'e2e-admin-password',
      operator: 'e2e-operator-password',
      viewer: 'e2e-viewer-password',
    },
  });
  await db.query(`UPDATE source_systems SET retry_base_delay_ms = 50`);
} finally {
  await db.end();
}
