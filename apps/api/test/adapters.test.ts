import { buildHrDataset, buildSisDataset } from '@uniconnect/simulators';
import { describe, expect, it } from 'vitest';
import { createHrNormalizer } from '../src/integrations/hr-adapter.js';
import {
  SourceError,
  backoffDelay,
  classifyStatus,
  withRetry,
} from '../src/integrations/http-client.js';
import { normalizeSisStudent } from '../src/integrations/sis-adapter.js';
import type { NormalizedStaff, NormalizedStudent } from '../src/integrations/types.js';
import { contentHash } from '../src/lib/content-hash.js';

const sis = (id: number) =>
  buildSisDataset(1).find((s) => s.id === `SIS-${String(id).padStart(6, '0')}`);
const departments = new Map([
  ['DEP-CS', 'School of Computing'],
  ['DEP-IT', 'IT Services'],
  ['DEP-LIB', 'Library'],
  ['DEP-ENG', 'Faculty of Engineering'],
  ['DEP-BUS', 'Business School'],
  ['DEP-LIFE', 'Life Sciences'],
  ['DEP-REG', 'Registry'],
]);
const hr = (n: number) => buildHrDataset(1).find((e) => e.employeeId === `E-${4000 + n}`);

describe('SIS mapping and validation', () => {
  it('maps a valid record and normalises status codes', () => {
    const result = normalizeSisStudent(sis(1));
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.externalId).toBe('SIS-000001');
    expect(['enrolled', 'leave_of_absence', 'graduated', 'withdrawn']).toContain(
      (result.record as NormalizedStudent).enrollmentStatus,
    );
  });

  it('trims names and lower-cases emails', () => {
    const result = normalizeSisStudent(sis(70));
    expect(result).toMatchObject({
      kind: 'ok',
      record: { firstName: 'Leila', email: 'leila.upper70@student.uniconnect.test' },
    });
  });

  it.each([
    [7, 'email'],
    [13, 'email'],
    [21, 'status'],
    [34, 'intake_year'],
    [63, 'program'],
  ])('rejects SIS-%i with an issue on %s', (id, path) => {
    const result = normalizeSisStudent(sis(id));
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.externalId).toBe(`SIS-${String(id).padStart(6, '0')}`);
    expect(result.issues.map((i) => i.path)).toContain(path);
  });

  it('skips applicants', () => {
    expect(normalizeSisStudent(sis(55))).toMatchObject({ kind: 'skip', reason: 'applicant' });
  });

  it('handles non-object input without throwing', () => {
    expect(normalizeSisStudent(null)).toMatchObject({ kind: 'invalid', externalId: null });
    expect(normalizeSisStudent('garbage')).toMatchObject({ kind: 'invalid', externalId: null });
  });
});

describe('HR mapping and validation', () => {
  const normalize = createHrNormalizer(departments);

  it('maps nested names, department names and categories', () => {
    const result = normalize(hr(1));
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok')
      expect((result.record as NormalizedStaff).departmentName).toBe(
        departments.get(hr(1)!.department),
      );
  });

  it('rejects unknown departments, impossible dates and missing personnel numbers', () => {
    expect(normalize(hr(5))).toMatchObject({ kind: 'invalid', code: 'unknown_reference' });
    expect(normalize(hr(9))).toMatchObject({ kind: 'invalid', issues: [{ path: 'startDate' }] });
    expect(normalize(hr(12))).toMatchObject({
      kind: 'invalid',
      issues: [{ path: 'personnelNumber' }],
    });
  });

  it('skips external contractors and test accounts', () => {
    expect(normalize(hr(18))).toMatchObject({ kind: 'skip', reason: 'external_contractor' });
    expect(normalize(hr(24))).toMatchObject({ kind: 'skip', reason: 'test_account' });
  });

  it('normalises email case', () => {
    expect(normalize(hr(30))).toMatchObject({
      kind: 'ok',
      record: { email: 'mixed.case30@staff.uniconnect.test' },
    });
  });
});

describe('content hash', () => {
  it('ignores key order', () => {
    expect(contentHash({ a: 1, b: { c: 2, d: 3 } })).toBe(contentHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
  });
});

describe('retry policy', () => {
  const policy = { maxRetries: 3, baseDelayMs: 100 };

  it('classifies HTTP statuses', () => {
    expect(classifyStatus(503)).toBe('transient');
    expect(classifyStatus(429)).toBe('transient');
    expect(classifyStatus(404)).toBe('not_found');
    expect(classifyStatus(401)).toBe('permanent');
    expect(classifyStatus(400)).toBe('permanent');
  });

  it('grows exponentially with bounded jitter and a cap', () => {
    expect(backoffDelay(1, policy, () => 0)).toBe(50);
    expect(backoffDelay(1, policy, () => 1)).toBe(100);
    expect(backoffDelay(3, policy, () => 1)).toBe(400);
    expect(backoffDelay(20, policy, () => 1)).toBe(10_000);
  });

  it('retries transient errors and then succeeds', async () => {
    let calls = 0;
    const delays: number[] = [];
    const stats = { requests: 0, retries: 0 };
    const result = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw new SourceError('transient', 'HTTP 503', 503);
        return 'ok';
      },
      policy,
      stats,
      async (ms) => {
        delays.push(ms);
      },
    );
    expect(result).toBe('ok');
    expect(stats).toEqual({ requests: 3, retries: 2 });
    expect(delays).toHaveLength(2);
  });

  it('gives up after maxRetries (no infinite loop)', async () => {
    const stats = { requests: 0, retries: 0 };
    await expect(
      withRetry(
        async () => {
          throw new SourceError('transient', 'down');
        },
        policy,
        stats,
        async () => undefined,
      ),
    ).rejects.toThrow('down');
    expect(stats).toEqual({ requests: 4, retries: 3 });
  });

  it('does not retry permanent errors', async () => {
    const stats = { requests: 0, retries: 0 };
    await expect(
      withRetry(
        async () => {
          throw new SourceError('permanent', 'HTTP 401', 401);
        },
        policy,
        stats,
        async () => undefined,
      ),
    ).rejects.toThrow('HTTP 401');
    expect(stats).toEqual({ requests: 1, retries: 0 });
  });
});
