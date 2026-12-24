import type { Db, DbClient } from '../db/pool.js';

/**
 * Shows that the process executing a run is alive.
 *
 * The process holds a PostgreSQL advisory lock for the whole run, on a connection of its own. The
 * database releases it by itself when the process or its connection dies, so no heartbeat, timeout
 * or clean-up is needed: a run that is marked active while its lock is free has been abandoned.
 */
const KEY = `hashtextextended('sync-run:' || $1::text, 0)`;

export interface RunLease {
  release(): Promise<void>;
}

export async function holdRunLease(db: Db, runId: string): Promise<RunLease> {
  const client = await db.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(${KEY})`, [runId]);
  } catch (error) {
    client.release(true);
    throw error;
  }
  return {
    async release() {
      // If unlocking fails the connection is closed, which frees the lock as well.
      const unlocked = await client.query(`SELECT pg_advisory_unlock(${KEY})`, [runId]).then(
        () => true,
        () => false,
      );
      client.release(!unlocked);
    },
  };
}

/** True when no process holds the lease. Must run inside a transaction, which then holds it itself. */
export async function isAbandoned(client: DbClient, runId: string): Promise<boolean> {
  const { rows } = await client.query<{ free: boolean }>(
    `SELECT pg_try_advisory_xact_lock(${KEY}) AS free`,
    [runId],
  );
  return rows[0]!.free;
}
