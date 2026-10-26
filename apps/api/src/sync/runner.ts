import { type AuditActor, SYSTEM_ACTOR, recordAudit } from '../audit/audit.js';
import { type Db, isUniqueViolation } from '../db/pool.js';
import type { AdapterFactory } from '../integrations/registry.js';
import { conflict, notFound, unprocessable } from '../lib/errors.js';
import { getSourceByKey, settingsOf } from '../modules/sources-repo.js';
import { executeSyncRun } from './engine.js';
import { createPgSyncStore } from './pg-store.js';
import type { SyncLogger } from './types.js';

export interface StartRunInput {
  sourceKey: string;
  trigger: 'manual' | 'retry';
  actor: AuditActor;
  scopeExternalIds?: string[];
  parentRunId?: string | null;
}

export interface StartedRun {
  id: string;
  sourceKey: string;
  status: string;
}

/**
 * Starts sync runs and executes them in the background of this process.
 * Concurrency guard: the partial unique index `sync_runs_one_active_per_source` makes a second
 * active run for the same source impossible, even across several API processes.
 */
export class SyncRunner {
  private readonly active = new Map<string, Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly adapterFor: AdapterFactory,
    private readonly log: SyncLogger,
  ) {}

  get activeCount(): number {
    return this.active.size;
  }

  async start(input: StartRunInput): Promise<StartedRun> {
    const source = await getSourceByKey(this.db, input.sourceKey);
    if (!source) throw notFound('Integration');
    if (!source.enabled)
      throw unprocessable(
        'integration_disabled',
        `${source.name} is disabled. Enable it before synchronising.`,
      );
    if (
      input.trigger === 'retry' &&
      (!input.scopeExternalIds || input.scopeExternalIds.length === 0)
    ) {
      throw unprocessable('nothing_to_retry', 'There are no open failures to retry');
    }

    let runId: string;
    try {
      const { rows } = await this.db.query<{ id: string }>(
        `INSERT INTO sync_runs (source_system_id, status, trigger, scope_external_ids, parent_run_id, triggered_by)
         VALUES ($1, 'queued', $2, $3, $4, $5) RETURNING id`,
        [
          source.id,
          input.trigger,
          input.scopeExternalIds ?? null,
          input.parentRunId ?? null,
          input.actor.userId,
        ],
      );
      runId = rows[0]!.id;
    } catch (error) {
      if (isUniqueViolation(error, 'sync_runs_one_active_per_source')) {
        throw conflict(
          'sync_in_progress',
          `A synchronisation for ${source.name} is already running`,
        );
      }
      throw error;
    }

    await recordAudit(this.db, input.actor, {
      action: input.trigger === 'retry' ? 'sync.retry_started' : 'sync.started',
      outcome: 'success',
      targetType: 'sync_run',
      targetId: runId,
      details: { source: source.key, scopeSize: input.scopeExternalIds?.length ?? null },
    });

    const adapter = this.adapterFor(source.key, settingsOf(source));
    const execution = executeSyncRun({
      ctx: { runId, sourceId: source.id, entityType: source.entity_type },
      scopeExternalIds: input.scopeExternalIds ?? null,
      adapter,
      store: createPgSyncStore(this.db),
      log: this.log,
    })
      .then((result) =>
        recordAudit(this.db, SYSTEM_ACTOR, {
          action: 'sync.finished',
          outcome: result.status === 'failed' ? 'failure' : 'success',
          targetType: 'sync_run',
          targetId: runId,
          details: { source: source.key, status: result.status, ...result.counters },
        }),
      )
      .catch((error) => this.log.error({ runId, err: error }, 'sync run crashed'))
      .finally(() => this.active.delete(runId));
    this.active.set(runId, execution);
    return { id: runId, sourceKey: source.key, status: 'queued' };
  }

  /** Resolves when every run started by this process has finished (used by tests and shutdown). */
  async idle(): Promise<void> {
    while (this.active.size > 0) await Promise.allSettled([...this.active.values()]);
  }

  /** Marks runs that were active when the process last stopped as failed, so they can be re-run. */
  async recoverInterrupted(): Promise<number> {
    const result = await this.db.query(
      `UPDATE sync_runs
          SET status = 'failed', finished_at = now(), started_at = COALESCE(started_at, now()),
              duration_ms = (EXTRACT(EPOCH FROM (now() - COALESCE(started_at, now()))) * 1000)::int,
              error_summary = 'Interrupted: the API stopped before this run finished'
        WHERE status IN ('queued', 'running')`,
    );
    return result.rowCount ?? 0;
  }
}
