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
import { externalIdOf, invalid, issuesFrom } from './validation.js';

const STATUS_MAP = {
  ENR: 'enrolled',
  LOA: 'leave_of_absence',
  GRD: 'graduated',
  WDN: 'withdrawn',
} as const;

const name = z.string().trim().min(1, 'Required').max(100);

const sisStudentSchema = z.object({
  id: z.string().regex(/^SIS-\d{6}$/, 'Expected an id like SIS-000001'),
  student_no: z
    .string({ error: 'Student number is required' })
    .regex(/^S\d{4}-\d{4}$/, 'Expected a student number like S2024-0001'),
  given_name: name,
  family_name: name,
  email: z
    .string({ error: 'Email is required' })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: 'Invalid email address' })),
  program: z.object(
    { code: z.string().trim().min(1).max(20), title: z.string().trim().min(1).max(200) },
    { error: 'Programme is required' },
  ),
  status: z.enum(['ENR', 'LOA', 'GRD', 'WDN'], { error: 'Unknown enrolment status code' }),
  intake_year: z.number({ error: 'Intake year must be a number' }).int().min(1990).max(2100),
  updated_at: z.iso.datetime().nullable().optional(),
});

/** Maps one SIS record (snake_case, coded statuses) to the UniConnect student model. */
export function normalizeSisStudent(raw: unknown): NormalizeResult {
  const externalId = externalIdOf(raw, 'id');
  const status = (raw as Record<string, unknown> | null)?.status;
  if (externalId && status === 'APP') {
    return {
      kind: 'skip',
      externalId,
      reason: 'applicant',
      message: 'Applicant, not yet enrolled',
    };
  }
  const parsed = sisStudentSchema.safeParse(raw);
  if (!parsed.success) return invalid(externalId, issuesFrom(parsed.error));
  const r = parsed.data;
  return {
    kind: 'ok',
    externalId: r.id,
    record: {
      studentNumber: r.student_no,
      firstName: r.given_name,
      lastName: r.family_name,
      email: r.email,
      programCode: r.program.code.toUpperCase(),
      programName: r.program.title,
      enrollmentStatus: STATUS_MAP[r.status],
      intakeYear: r.intake_year,
      sourceUpdatedAt: r.updated_at ?? null,
    },
  };
}

const pageSchema = z.object({
  data: z.array(z.unknown()),
  meta: z.object({ page: z.number().int(), total_pages: z.number().int().min(0) }),
});

export function createSisAdapter(
  settings: IntegrationSettings,
  apiKey: string,
  sleep?: Sleep,
): SourceAdapter {
  const headers = { 'x-api-key': apiKey };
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
    key: 'sis',
    entityType: 'student',

    async checkHealth(): Promise<HealthResult> {
      const started = Date.now();
      try {
        await getJson({
          url: new URL('/health', settings.baseUrl).toString(),
          headers,
          timeoutMs: settings.timeoutMs,
        });
        const latencyMs = Date.now() - started;
        return {
          status: latencyMs > settings.timeoutMs / 2 ? 'degraded' : 'healthy',
          latencyMs,
          error: null,
        };
      } catch (error) {
        return { status: 'down', latencyMs: Date.now() - started, error: (error as Error).message };
      }
    },

    async prepare(): Promise<Normalizer> {
      return normalizeSisStudent;
    },

    async *fetchPages(stats: FetchStats) {
      for (let page = 1; ; page += 1) {
        const body = pageSchema.safeParse(
          await get(`/api/students?page=${page}&per_page=${settings.pageSize}`, stats),
        );
        if (!body.success) throw new Error('SIS returned an unexpected page format');
        yield body.data.data;
        if (page >= body.data.meta.total_pages || body.data.data.length === 0) return;
      }
    },

    async fetchOne(externalId: string, stats: FetchStats) {
      try {
        const body = (await get(`/api/students/${encodeURIComponent(externalId)}`, stats)) as {
          data?: unknown;
        };
        return body.data ?? null;
      } catch (error) {
        if ((error as { kind?: string }).kind === 'not_found') return null;
        throw error;
      }
    },
  };
}
