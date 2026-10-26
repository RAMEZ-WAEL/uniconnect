import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/pool.js';
import { MIGRATIONS_DIR, migrate, migrationStatus } from '../src/db/migrate.js';
import { resetDb, testDb } from './helpers.js';

let db: Db;
beforeAll(async () => {
  db = testDb();
  await resetDb(db);
});
afterAll(async () => db.end());

describe('migrations', () => {
  it('are applied and re-running them is a no-op', async () => {
    expect(await migrate(db)).toEqual([]);
    const status = await migrationStatus(db);
    expect(status.length).toBeGreaterThanOrEqual(2);
    expect(status.every((m) => m.applied)).toBe(true);
  });

  it('refuse to run when an applied migration was edited', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'uc-mig-'));
    for (const file of await readdir(MIGRATIONS_DIR)) {
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await writeFile(path.join(dir, file), file.startsWith('0001') ? `${sql}\n-- edited` : sql);
    }
    await expect(migrate(db, dir)).rejects.toThrow(/modified after being applied/);
  });
});

describe('schema integrity rules', () => {
  it('keeps the audit log append-only', async () => {
    await db.query(`INSERT INTO audit_events (action, outcome) VALUES ('test.event', 'success')`);
    await expect(db.query(`UPDATE audit_events SET outcome = 'failure'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(db.query(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
  });

  it('rejects inconsistent run states and invalid values', async () => {
    await db.query(
      `INSERT INTO source_systems (key, name, entity_type, base_url) VALUES ('sis', 'SIS', 'student', 'http://x')`,
    );
    await expect(
      db.query(
        `INSERT INTO sync_runs (source_system_id, status, trigger) SELECT id, 'succeeded', 'manual' FROM source_systems`,
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(db.query(`UPDATE source_systems SET max_retries = 99`)).rejects.toThrow(
      /check constraint/,
    );
    await expect(
      db.query(
        `INSERT INTO users (email, display_name, password_hash, role_id) SELECT 'UPPER@x.test', 'x', 'h', id FROM roles LIMIT 1`,
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('defines the expected roles and permissions', async () => {
    const { rows } = await db.query<{ name: string; n: number }>(
      `SELECT r.name, count(*)::int AS n FROM roles r JOIN role_permissions p ON p.role_id = r.id GROUP BY r.name ORDER BY r.name`,
    );
    expect(rows).toEqual([
      { name: 'admin', n: 13 },
      { name: 'operator', n: 9 },
      { name: 'viewer', n: 6 },
    ]);
  });
});
