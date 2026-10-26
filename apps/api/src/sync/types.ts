import type { EntityType, FetchStats, NormalizedRecord } from '../integrations/types.js';

export type RunStatus = 'queued' | 'running' | 'succeeded' | 'partially_failed' | 'failed';
export type ApplyOutcome = 'created' | 'updated' | 'unchanged';
export type FailureCategory = 'validation' | 'conflict' | 'transient';

export interface RunContext {
  runId: string;
  sourceId: number;
  entityType: EntityType;
}

export interface Counters {
  fetched: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
}

export const emptyCounters = (): Counters => ({
  fetched: 0,
  created: 0,
  updated: 0,
  unchanged: 0,
  skipped: 0,
  failed: 0,
});

export interface FailureInput {
  externalId: string | null;
  category: FailureCategory;
  code: string;
  message: string;
  details?: unknown;
  payload?: unknown;
}

/** Thrown by the store when a record collides with a different record on a unique business key. */
export class RecordConflictError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'RecordConflictError';
  }
}

/** Persistence used by the sync engine. Each method is atomic. */
export interface SyncStore {
  markRunning(runId: string): Promise<void>;
  applyValid(
    ctx: RunContext,
    externalId: string,
    record: NormalizedRecord,
    hash: string,
  ): Promise<ApplyOutcome>;
  applySkip(ctx: RunContext, externalId: string, reason: string, message: string): Promise<void>;
  applyFailure(ctx: RunContext, failure: FailureInput): Promise<void>;
  saveProgress(runId: string, counters: Counters, stats: FetchStats): Promise<void>;
  finishRun(
    ctx: RunContext,
    result: {
      status: RunStatus;
      counters: Counters;
      stats: FetchStats;
      errorSummary: string | null;
      fetchCompleted: boolean;
    },
  ): Promise<void>;
}

export interface SyncLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}
