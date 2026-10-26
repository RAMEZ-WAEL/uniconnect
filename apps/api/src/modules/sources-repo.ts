import type { Queryable } from '../db/pool.js';
import type { EntityType, HealthResult, IntegrationSettings } from '../integrations/types.js';

export interface SourceSystemRow {
  id: number;
  key: string;
  name: string;
  description: string;
  entity_type: EntityType;
  base_url: string;
  enabled: boolean;
  timeout_ms: number;
  max_retries: number;
  retry_base_delay_ms: number;
  page_size: number;
  health_status: 'unknown' | 'healthy' | 'degraded' | 'down';
  health_checked_at: Date | null;
  health_latency_ms: number | null;
  health_error: string | null;
  last_successful_sync_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export const settingsOf = (s: SourceSystemRow): IntegrationSettings => ({
  baseUrl: s.base_url,
  timeoutMs: s.timeout_ms,
  maxRetries: s.max_retries,
  retryBaseDelayMs: s.retry_base_delay_ms,
  pageSize: s.page_size,
});

export async function listSources(db: Queryable): Promise<SourceSystemRow[]> {
  const { rows } = await db.query<SourceSystemRow>('SELECT * FROM source_systems ORDER BY id');
  return rows;
}

export async function getSourceByKey(db: Queryable, key: string): Promise<SourceSystemRow | null> {
  const { rows } = await db.query<SourceSystemRow>('SELECT * FROM source_systems WHERE key = $1', [
    key,
  ]);
  return rows[0] ?? null;
}

export async function saveHealth(db: Queryable, id: number, health: HealthResult): Promise<void> {
  await db.query(
    `UPDATE source_systems SET health_status = $2, health_latency_ms = $3, health_error = $4, health_checked_at = now()
      WHERE id = $1`,
    [id, health.status, health.latencyMs, health.error],
  );
}

export interface SettingsPatch {
  enabled?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  pageSize?: number;
}

const COLUMN: Record<keyof SettingsPatch, string> = {
  enabled: 'enabled',
  timeoutMs: 'timeout_ms',
  maxRetries: 'max_retries',
  retryBaseDelayMs: 'retry_base_delay_ms',
  pageSize: 'page_size',
};

export async function updateSettings(
  db: Queryable,
  key: string,
  patch: SettingsPatch,
): Promise<SourceSystemRow | null> {
  const entries = (Object.keys(COLUMN) as (keyof SettingsPatch)[]).filter(
    (k) => patch[k] !== undefined,
  );
  if (entries.length === 0) return getSourceByKey(db, key);
  // Column names come from the fixed COLUMN map above, never from user input.
  const sets = entries.map((k, i) => `${COLUMN[k]} = $${i + 2}`).join(', ');
  const { rows } = await db.query<SourceSystemRow>(
    `UPDATE source_systems SET ${sets} WHERE key = $1 RETURNING *`,
    [key, ...entries.map((k) => patch[k])],
  );
  return rows[0] ?? null;
}
