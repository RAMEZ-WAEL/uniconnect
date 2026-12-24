import { z } from 'zod';
import { type Sleep, getJson, withRetry } from './http-client.js';
import type {
  FetchStats,
  HealthResult,
  IntegrationSettings,
  NormalizeResult,
  Normalizer,
  SourceAdapter,
} from './types.js';
import { externalIdOf, invalid, isCalendarDate, issuesFrom, sourceText } from './validation.js';

const STATUS_MAP = { A: 'active', L: 'on_leave', T: 'terminated' } as const;
const CATEGORY_MAP = { ACADEMIC: 'academic', PROFESSIONAL: 'professional' } as const;

const name = sourceText(100);

const hrEmployeeSchema = z.object({
  employeeId: z.string().regex(/^E-\d{1,8}$/, 'Expected an id like E-4001'),
  personnelNumber: z
    .string({ error: 'Personnel number is required' })
    .regex(/^P\d{6}$/, 'Expected a personnel number like P004001'),
  name: z.object({ first: name, last: name }),
  workEmail: z
    .string({ error: 'Work email is required' })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: 'Invalid email address' })),
  department: sourceText(50),
  jobTitle: sourceText(150),
  staffCategory: z.enum(['ACADEMIC', 'PROFESSIONAL'], { error: 'Unknown staff category' }),
  employmentStatus: z.enum(['A', 'L', 'T'], { error: 'Unknown employment status code' }),
  startDate: z.string().refine(isCalendarDate, 'Start date must be a real date (YYYY-MM-DD)'),
  lastModified: z.iso.datetime().nullable().optional(),
});

/**
 * Builds the HR normaliser. Department codes are resolved against the HR department list, so a
 * record pointing at an unknown department fails validation instead of being stored half-empty.
 */
export function createHrNormalizer(departments: Map<string, string>): Normalizer {
  return (raw: unknown): NormalizeResult => {
    const externalId = externalIdOf(raw, 'employeeId');
    const r0 = (raw ?? {}) as Record<string, unknown>;
    if (externalId && r0.isTestAccount === true) {
      return {
        kind: 'skip',
        externalId,
        reason: 'test_account',
        message: 'Test account, not a real staff member',
      };
    }
    if (externalId && r0.staffCategory === 'EXTERNAL') {
      return {
        kind: 'skip',
        externalId,
        reason: 'external_contractor',
        message: 'External contractor, out of scope',
      };
    }
    const parsed = hrEmployeeSchema.safeParse(raw);
    if (!parsed.success) return invalid(externalId, issuesFrom(parsed.error));
    const r = parsed.data;
    const departmentName = departments.get(r.department);
    if (!departmentName) {
      return invalid(
        externalId,
        [{ path: 'department', message: `Unknown department code ${r.department}` }],
        'unknown_reference',
      );
    }
    return {
      kind: 'ok',
      externalId: r.employeeId,
      record: {
        employeeNumber: r.personnelNumber,
        firstName: r.name.first,
        lastName: r.name.last,
        email: r.workEmail,
        departmentCode: r.department,
        departmentName,
        jobTitle: r.jobTitle,
        staffCategory: CATEGORY_MAP[r.staffCategory],
        employmentStatus: STATUS_MAP[r.employmentStatus],
        startDate: r.startDate,
        sourceUpdatedAt: r.lastModified ?? null,
      },
    };
  };
}

const pageSchema = z.object({ items: z.array(z.unknown()), nextCursor: z.string().nullable() });
const departmentsSchema = z.object({
  items: z.array(z.object({ code: sourceText(50), name: sourceText(200) })),
});

export function createHrAdapter(
  settings: IntegrationSettings,
  apiKey: string,
  sleep?: Sleep,
): SourceAdapter {
  const headers = { authorization: `Bearer ${apiKey}` };
  const policy = { maxRetries: settings.maxRetries, baseDelayMs: settings.retryBaseDelayMs };
  const get = (path: string, stats: FetchStats) =>
    withRetry(
      () =>
        getJson({
          url: new URL(path, settings.baseUrl).toString(),
          headers,
          timeoutMs: settings.timeoutMs,
        }),
      policy,
      stats,
      sleep,
    );

  return {
    key: 'hr',
    entityType: 'staff',

    async checkHealth(): Promise<HealthResult> {
      const started = Date.now();
      try {
        const body = (await getJson({
          url: new URL('/health', settings.baseUrl).toString(),
          headers,
          timeoutMs: settings.timeoutMs,
        })) as { status?: string };
        const latencyMs = Date.now() - started;
        if (body.status !== 'UP')
          return { status: 'degraded', latencyMs, error: `Reported status ${String(body.status)}` };
        return {
          status: latencyMs > settings.timeoutMs / 2 ? 'degraded' : 'healthy',
          latencyMs,
          error: null,
        };
      } catch (error) {
        return { status: 'down', latencyMs: Date.now() - started, error: (error as Error).message };
      }
    },

    async prepare(stats: FetchStats): Promise<Normalizer> {
      const parsed = departmentsSchema.safeParse(await get('/v2/departments', stats));
      if (!parsed.success) throw new Error('HR returned an unexpected department list format');
      return createHrNormalizer(new Map(parsed.data.items.map((d) => [d.code, d.name])));
    },

    async *fetchPages(stats: FetchStats) {
      let cursor: string | null = null;
      const used = new Set<string>();
      for (;;) {
        const query = `limit=${Math.min(settings.pageSize, 100)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const body = pageSchema.safeParse(await get(`/v2/employees?${query}`, stats));
        if (!body.success) throw new Error('HR returned an unexpected page format');
        yield body.data.items;
        cursor = body.data.nextCursor;
        if (!cursor) return;
        // A cursor that comes back would repeat the same pages for ever.
        if (used.has(cursor)) throw new Error('HR pagination did not terminate');
        used.add(cursor);
      }
    },

    async fetchOne(externalId: string, stats: FetchStats) {
      try {
        return await get(`/v2/employees/${encodeURIComponent(externalId)}`, stats);
      } catch (error) {
        if ((error as { kind?: string }).kind === 'not_found') return null;
        throw error;
      }
    },
  };
}
