import { type Sleep, SourceError, backoffDelay, realSleep } from '../integrations/http-client.js';
import type {
  FetchStats,
  NormalizeResult,
  Normalizer,
  SourceAdapter,
} from '../integrations/types.js';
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
  sleep?: Sleep;
}

export interface SyncRunResult {
  status: RunStatus;
  counters: Counters;
  stats: FetchStats;
  errorSummary: string | null;
}

const MAX_PAYLOAD_BYTES = 8_000;
const FINISH_ATTEMPTS = 8;

type ValidRecord = Extract<NormalizeResult, { kind: 'ok' }>;
interface ConflictedRecord {
  raw: unknown;
  result: ValidRecord;
  error: RecordConflictError;
}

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
  if (error instanceof Error && /^(SIS|HR) (returned|pagination)/.test(error.message))
    return error.message;
  return 'Unexpected error while reading from the source system';
}

/**
 * Executes one synchronisation run. Decides the outcome of every record, keeps counters,
 * persists progress after each page and reports partial failure honestly.
 * It throws only when the result cannot be stored at all, after several attempts.
 */
export async function executeSyncRun(input: SyncRunInput): Promise<SyncRunResult> {
  const { ctx, adapter, store, log, scopeExternalIds, sleep = realSleep } = input;
  const counters = emptyCounters();
  const stats: FetchStats = { requests: 0, retries: 0 };
  const seen = new Set<string>();
  let conflicts: ConflictedRecord[] = [];
  let fetchError: string | null = null;
  let fetchCompleted = false;

  const applyValid = async (record: ValidRecord) => {
    const outcome = await store.applyValid(
      ctx,
      record.externalId,
      record.record,
      contentHash(stripVolatile(record.record)),
    );
    counters[outcome] += 1;
  };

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
      await applyValid(result);
    } catch (error) {
      if (!(error instanceof RecordConflictError)) throw error;
      conflicts.push({ raw, result, error });
    }
  };

  /**
   * A number can move from one person to another within a single feed. Whether the new owner comes
   * before or after the old one is chance, so conflicts are tried again once everything else is
   * applied, for as long as that settles at least one of them. What remains is a real conflict.
   */
  const settleConflicts = async () => {
    let before: number;
    do {
      before = conflicts.length;
      const remaining: ConflictedRecord[] = [];
      for (const conflict of conflicts) {
        try {
          await applyValid(conflict.result);
        } catch (error) {
          if (!(error instanceof RecordConflictError)) throw error;
          remaining.push({ ...conflict, error });
        }
      }
      conflicts = remaining;
    } while (conflicts.length > 0 && conflicts.length < before);
    for (const { raw, result, error } of conflicts) {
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
  try {
    await settleConflicts();
  } catch (error) {
    fetchError ??= describeFetchError(error);
    log.warn({ runId: ctx.runId, err: error }, 'conflicts could not be settled');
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

  // Until this is stored the run counts as active and blocks the next one, so a short database
  // outage must not be the end of it.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await store.finishRun(ctx, { status, counters, stats, errorSummary, fetchCompleted });
      break;
    } catch (error) {
      log.error({ runId: ctx.runId, attempt, err: error }, 'could not store the sync run result');
      if (attempt === FINISH_ATTEMPTS) throw error;
      await sleep(backoffDelay(attempt, { maxRetries: FINISH_ATTEMPTS, baseDelayMs: 500 }));
    }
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
