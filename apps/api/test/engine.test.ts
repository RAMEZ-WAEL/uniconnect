import { describe, expect, it } from 'vitest';
import { SourceError } from '../src/integrations/http-client.js';
import type { NormalizeResult, SourceAdapter } from '../src/integrations/types.js';
import { executeSyncRun } from '../src/sync/engine.js';
import { RecordConflictError, type SyncStore } from '../src/sync/types.js';

/** In-memory store that mimics the real one closely enough to test orchestration rules. */
function memoryStore() {
  const rows = new Map<string, string>();
  const items: { externalId: string; outcome: string; reason?: string }[] = [];
  const failures: { externalId: string | null; category: string }[] = [];
  const takenNumbers = new Map<string, string>();
  let finished: Parameters<SyncStore['finishRun']>[1] | undefined;
  const store: SyncStore = {
    async markRunning() {},
    async applyValid(_ctx, externalId, record, hash) {
      const number = (record as { studentNumber: string }).studentNumber;
      const owner = takenNumbers.get(number);
      if (owner && owner !== externalId)
        throw new RecordConflictError('studentNumber', 'duplicate');
      takenNumbers.set(number, externalId);
      const prev = rows.get(externalId);
      rows.set(externalId, hash);
      const outcome = prev === undefined ? 'created' : prev === hash ? 'unchanged' : 'updated';
      if (outcome !== 'unchanged') items.push({ externalId, outcome });
      return outcome;
    },
    async applySkip(_ctx, externalId, reason) {
      items.push({ externalId, outcome: 'skipped', reason });
    },
    async applyFailure(_ctx, f) {
      items.push({ externalId: f.externalId ?? '?', outcome: 'failed', reason: f.code });
      failures.push({ externalId: f.externalId, category: f.category });
    },
    async saveProgress() {},
    async finishRun(_ctx, result) {
      finished = result;
    },
  };
  return { store, rows, items, failures, finished: () => finished };
}

const student = (id: string, number = `S2024-${id.padStart(4, '0')}`): NormalizeResult => ({
  kind: 'ok',
  externalId: id,
  record: {
    studentNumber: number,
    firstName: 'A',
    lastName: 'B',
    email: `${id}@x.test`,
    programCode: 'CS',
    programName: 'CS',
    enrollmentStatus: 'enrolled',
    intakeYear: 2024,
    sourceUpdatedAt: null,
  },
});

function adapter(
  pages: (NormalizeResult[] | Error)[],
  single: Record<string, NormalizeResult | null> = {},
): SourceAdapter {
  return {
    key: 'fake',
    entityType: 'student',
    async checkHealth() {
      return { status: 'healthy', latencyMs: 1, error: null };
    },
    async prepare() {
      return (raw) => raw as NormalizeResult;
    },
    async *fetchPages(stats) {
      for (const page of pages) {
        stats.requests += 1;
        if (page instanceof Error) throw page;
        yield page;
      }
    },
    async fetchOne(id) {
      if (!(id in single))
        throw new SourceError('transient', 'Source responded with HTTP 503', 503);
      return single[id] ?? null;
    },
  };
}

const ctx = { runId: 'run-1', sourceId: 1, entityType: 'student' as const };
const log = { info() {}, warn() {}, error() {} };

describe('sync engine', () => {
  it('creates, then reports unchanged on an identical second run (idempotent)', async () => {
    const mem = memoryStore();
    const pages = [[student('1'), student('2')], [student('3')]];
    const first = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter(pages),
      store: mem.store,
      log,
    });
    expect(first.status).toBe('succeeded');
    expect(first.counters).toMatchObject({ fetched: 3, created: 3, unchanged: 0 });
    const second = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter(pages),
      store: mem.store,
      log,
    });
    expect(second.counters).toMatchObject({ fetched: 3, created: 0, updated: 0, unchanged: 3 });
    expect(mem.rows.size).toBe(3);
  });

  it('detects updates through the content hash', async () => {
    const mem = memoryStore();
    await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter([[student('1')]]),
      store: mem.store,
      log,
    });
    const changed = student('1');
    if (changed.kind === 'ok') changed.record.email = 'new@x.test';
    const run = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter([[changed]]),
      store: mem.store,
      log,
    });
    expect(run.counters).toMatchObject({ updated: 1, created: 0 });
  });

  it('skips duplicates within one feed and fails conflicting business keys', async () => {
    const mem = memoryStore();
    const page = [student('1'), student('1'), student('2', 'S2024-0001')];
    const run = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter([page]),
      store: mem.store,
      log,
    });
    expect(run.counters).toMatchObject({ created: 1, skipped: 1, failed: 1 });
    expect(mem.items).toContainEqual({
      externalId: '1',
      outcome: 'skipped',
      reason: 'duplicate_in_feed',
    });
    expect(mem.failures).toEqual([{ externalId: '2', category: 'conflict' }]);
    expect(run.status).toBe('partially_failed');
  });

  it('records validation failures and keeps going', async () => {
    const mem = memoryStore();
    const bad: NormalizeResult = {
      kind: 'invalid',
      externalId: '9',
      code: 'validation_failed',
      message: 'email: Invalid',
      issues: [],
    };
    const run = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter([[bad, student('1')]]),
      store: mem.store,
      log,
    });
    expect(run.counters).toMatchObject({ failed: 1, created: 1 });
    expect(run.status).toBe('partially_failed');
  });

  it('marks the run partially failed when a later page cannot be fetched', async () => {
    const mem = memoryStore();
    const pages = [
      [student('1')],
      new SourceError('transient', 'Source responded with HTTP 503', 503),
    ];
    const run = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter(pages),
      store: mem.store,
      log,
    });
    expect(run.status).toBe('partially_failed');
    expect(run.errorSummary).toContain('Stopped after 1 records');
    expect(mem.finished()?.fetchCompleted).toBe(false);
  });

  it('marks the run failed when nothing could be fetched, without leaking internal messages', async () => {
    const mem = memoryStore();
    const run = await executeSyncRun({
      ctx,
      scopeExternalIds: null,
      adapter: adapter([new Error('ECONNREFUSED 10.0.0.1 secret')]),
      store: mem.store,
      log,
    });
    expect(run.status).toBe('failed');
    expect(run.errorSummary).toBe('Unexpected error while reading from the source system');
  });

  it('retry runs process only the scoped ids and handle missing or unavailable records', async () => {
    const mem = memoryStore();
    const run = await executeSyncRun({
      ctx,
      scopeExternalIds: ['1', 'gone', 'flaky'],
      adapter: adapter([], { '1': student('1'), gone: null }),
      store: mem.store,
      log,
    });
    expect(run.counters).toMatchObject({ fetched: 1, created: 1, skipped: 1, failed: 1 });
    expect(mem.failures).toEqual([{ externalId: 'flaky', category: 'transient' }]);
    expect(mem.finished()?.fetchCompleted).toBe(false);
  });
});
