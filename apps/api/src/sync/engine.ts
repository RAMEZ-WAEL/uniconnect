import { SourceError } from '../integrations/http-client.js';
import type { FetchStats, Normalizer, SourceAdapter } from '../integrations/types.js';
import { contentHash } from '../lib/content-hash.js';
import {
  type Counters,
  RecordConflictError,
  type RunContext,
  type RunStatus,
  type SyncLogger,
  type SyncStore,
  emptyCounters,
} from './types.js';

export interface SyncRunInput {
  ctx: RunContext;
  /** When set, only these external IDs are re-fetched individually (retry run). */
  scopeExternalIds: string[] | null;
  adapter: SourceAdapter;
  store: SyncStore;
  log: SyncLogger;
}

export interface SyncRunResult {
  status: RunStatus;
  counters: Counters;
  stats: FetchStats;
  errorSummary: string | null;
}

const MAX_PAYLOAD_BYTES = 8_000;

/** Keeps failed payloads small enough to store and display. */
function boundedPayload(raw: unknown): unknown {
  try {
    const json = JSON.stringify(raw);
    if (json === undefined) return null;
    return json.length <= MAX_PAYLOAD_BYTES
      ? raw
      : { truncated: true, preview: json.slice(0, MAX_PAYLOAD_BYTES) };
  } catch {
    return { unserializable: true };
  }
}

/** Messages that are safe to persist and show. Unknown errors are not echoed verbatim. */
function describeFetchError(error: unknown): string {
  if (error instanceof SourceError) return error.message;
  if (error instanceof Error && /unexpected .*format|did not terminate/.test(error.message))
    return error.message;
  return 'Unexpected error while reading from the source system';
}

/**
 * Executes one synchronisation run. Decides the outcome of every record, keeps counters,
 * persists progress after each page and reports partial failure honestly.
 * The engine never throws: every failure ends in a finished run with a status and summary.
 */
export async function executeSyncRun(input: SyncRunInput): Promise<SyncRunResult> {
  const { ctx, adapter, store, log, scopeExternalIds } = input;
  const counters = emptyCounters();
  const stats: FetchStats = { requests: 0, retries: 0 };
  const seen = new Set<string>();
  let fetchError: string | null = null;
  let fetchCompleted = false;

  const processRecord = async (normalize: Normalizer, raw: unknown) => {
    counters.fetched += 1;
    const result = normalize(raw);
    if (result.kind !== 'invalid' && seen.has(result.externalId)) {
      counters.skipped += 1;
      await store.applySkip(
        ctx,
        result.externalId,
        'duplicate_in_feed',
        'The same record appeared more than once in this feed',
      );
      return;
    }
    if (result.kind === 'invalid') {
      if (result.externalId) seen.add(result.externalId);
      counters.failed += 1;
      await store.applyFailure(ctx, {
        externalId: result.externalId,
        category: 'validation',
        code: result.code,
        message: result.message,
        details: { issues: result.issues },
        payload: boundedPayload(raw),
      });
      return;
    }
    seen.add(result.externalId);
    if (result.kind === 'skip') {
      counters.skipped += 1;
      await store.applySkip(ctx, result.externalId, result.reason, result.message);
      return;
    }
    try {
      const outcome = await store.applyValid(
        ctx,
        result.externalId,
        result.record,
        contentHash(stripVolatile(result.record)),
      );
      counters[outcome] += 1;
    } catch (error) {
      if (!(error instanceof RecordConflictError)) throw error;
      counters.failed += 1;
      await store.applyFailure(ctx, {
        externalId: result.externalId,
        category: 'conflict',
        code: 'duplicate_key',
        message: error.message,
        details: { field: error.field },
        payload: boundedPayload(raw),
      });
    }
  };

  try {
    await store.markRunning(ctx.runId);
    const normalize = await adapter.prepare(stats);

    if (scopeExternalIds) {
      for (const externalId of scopeExternalIds) {
        let raw: unknown;
        try {
          raw = await adapter.fetchOne(externalId, stats);
        } catch (error) {
          counters.failed += 1;
          await store.applyFailure(ctx, {
            externalId,
            category: 'transient',
            code: 'source_unavailable',
            message: describeFetchError(error),
          });
          continue;
        }
        if (raw === null) {
          counters.skipped += 1;
          await store.applySkip(
            ctx,
            externalId,
            'not_found_in_source',
            'The source system no longer has this record',
          );
          continue;
        }
        await processRecord(normalize, raw);
      }
      await store.saveProgress(ctx.runId, counters, stats);
    } else {
      for await (const page of adapter.fetchPages(stats)) {
        for (const raw of page) await processRecord(normalize, raw);
        await store.saveProgress(ctx.runId, counters, stats);
      }
    }
    fetchCompleted = !scopeExternalIds; // only a full feed proves the source was read completely
  } catch (error) {
    fetchError = describeFetchError(error);
    log.warn({ runId: ctx.runId, err: error }, 'sync run stopped early');
  }

  let status: RunStatus;
  let errorSummary: string | null = null;
  if (fetchError) {
    status = counters.fetched > 0 ? 'partially_failed' : 'failed';
    errorSummary =
      counters.fetched > 0
        ? `Stopped after ${counters.fetched} records: ${fetchError}`
        : fetchError;
  } else if (counters.failed > 0) {
    status = 'partially_failed';
    errorSummary = `${counters.failed} record(s) failed. See the failure details for each record.`;
  } else {
    status = 'succeeded';
  }

  try {
    await store.finishRun(ctx, { status, counters, stats, errorSummary, fetchCompleted });
  } catch (error) {
    log.error({ runId: ctx.runId, err: error }, 'could not persist sync run result');
    throw error;
  }
  log.info(
    { runId: ctx.runId, status, ...counters, requests: stats.requests, retries: stats.retries },
    'sync run finished',
  );
  return { status, counters, stats, errorSummary };
}

/** Source timestamps change without business data changing; they must not count as updates. */
function stripVolatile<T extends { sourceUpdatedAt: string | null }>(
  record: T,
): Omit<T, 'sourceUpdatedAt'> {
  const { sourceUpdatedAt: _ignored, ...rest } = record;
  return rest;
}
