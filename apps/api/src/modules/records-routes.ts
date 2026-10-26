import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { requirePermission } from '../http/auth-hooks.js';
import { errors, iso, uuidParam } from '../http/schemas.js';
import { notFound } from '../lib/errors.js';
import { likePattern, offsetOf, pageOf, paginated, paginationQuery } from '../lib/pagination.js';

const sortDir = z.enum(['asc', 'desc']).default('asc');

export const studentDto = z.object({
  id: z.uuid(),
  externalId: z.string(),
  source: z.string(),
  studentNumber: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  programCode: z.string(),
  programName: z.string(),
  enrollmentStatus: z.enum(['enrolled', 'leave_of_absence', 'graduated', 'withdrawn']),
  intakeYear: z.number().int(),
  sourceUpdatedAt: z.string().nullable(),
  firstSyncedAt: z.string(),
  lastChangedAt: z.string(),
});

export const staffDto = z.object({
  id: z.uuid(),
  externalId: z.string(),
  source: z.string(),
  employeeNumber: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  departmentCode: z.string(),
  departmentName: z.string(),
  jobTitle: z.string(),
  staffCategory: z.enum(['academic', 'professional']),
  employmentStatus: z.enum(['active', 'on_leave', 'terminated']),
  startDate: z.string(),
  sourceUpdatedAt: z.string().nullable(),
  firstSyncedAt: z.string(),
  lastChangedAt: z.string(),
});

/* eslint-disable @typescript-eslint/no-explicit-any -- row mappers over pg result rows */
const studentOf = (r: any): z.infer<typeof studentDto> => ({
  id: r.id,
  externalId: r.external_id,
  source: r.source_key,
  studentNumber: r.student_number,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  programCode: r.program_code,
  programName: r.program_name,
  enrollmentStatus: r.enrollment_status,
  intakeYear: r.intake_year,
  sourceUpdatedAt: iso(r.source_updated_at),
  firstSyncedAt: iso(r.first_synced_at)!,
  lastChangedAt: iso(r.last_changed_at)!,
});

const staffOf = (r: any): z.infer<typeof staffDto> => ({
  id: r.id,
  externalId: r.external_id,
  source: r.source_key,
  employeeNumber: r.employee_number,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  departmentCode: r.department_code,
  departmentName: r.department_name,
  jobTitle: r.job_title,
  staffCategory: r.staff_category,
  employmentStatus: r.employment_status,
  startDate: r.start_date,
  sourceUpdatedAt: iso(r.source_updated_at),
  firstSyncedAt: iso(r.first_synced_at)!,
  lastChangedAt: iso(r.last_changed_at)!,
});
/* eslint-enable @typescript-eslint/no-explicit-any */

// Whitelisted ORDER BY expressions: user input selects a key, never raw SQL.
const STUDENT_SORT = {
  name: 'lower(t.last_name), lower(t.first_name)',
  studentNumber: 't.student_number',
  intakeYear: 't.intake_year',
  status: 't.enrollment_status',
  lastChangedAt: 't.last_changed_at',
} as const;
const STAFF_SORT = {
  name: 'lower(t.last_name), lower(t.first_name)',
  employeeNumber: 't.employee_number',
  department: 't.department_name',
  startDate: 't.start_date',
  lastChangedAt: 't.last_changed_at',
} as const;

const facet = z.object({ value: z.string(), label: z.string(), count: z.number().int() });

export function registerRecordRoutes(api: Api, { db }: AppDeps) {
  const read = requirePermission(db, 'records:read');

  async function list(
    table: 'students' | 'staff',
    where: string[],
    params: unknown[],
    order: string,
    dir: 'asc' | 'desc',
    page: number,
    pageSize: number,
  ) {
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await db.query<{ count: number }>(
      `SELECT count(*) FROM ${table} t ${clause}`,
      params,
    );
    const orderBy = order
      .split(', ')
      .map((part) => `${part} ${dir.toUpperCase()}`)
      .join(', ');
    const { rows } = await db.query(
      `SELECT t.*, s.key AS source_key FROM ${table} t JOIN source_systems s ON s.id = t.source_system_id
       ${clause} ORDER BY ${orderBy}, t.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offsetOf(page, pageSize)],
    );
    return { rows, total: total.rows[0]?.count ?? 0 };
  }

  api.get(
    '/students',
    {
      preHandler: read,
      schema: {
        tags: ['records'],
        summary: 'Student records synchronised from the SIS',
        querystring: z.object({
          ...paginationQuery,
          q: z
            .string()
            .trim()
            .max(100)
            .optional()
            .describe('Matches name, email or student number'),
          status: studentDto.shape.enrollmentStatus.optional(),
          program: z.string().trim().max(20).optional(),
          sort: z.enum(Object.keys(STUDENT_SORT) as [keyof typeof STUDENT_SORT]).default('name'),
          dir: sortDir,
        }),
        response: { 200: paginated(studentDto), ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      const q = request.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (q.q) {
        const i = params.push(likePattern(q.q));
        where.push(
          `(t.first_name || ' ' || t.last_name ILIKE $${i} OR t.email ILIKE $${i} OR t.student_number ILIKE $${i})`,
        );
      }
      if (q.status) where.push(`t.enrollment_status = $${params.push(q.status)}`);
      if (q.program) where.push(`t.program_code = $${params.push(q.program)}`);
      const { rows, total } = await list(
        'students',
        where,
        params,
        STUDENT_SORT[q.sort],
        q.dir,
        q.page,
        q.pageSize,
      );
      return pageOf(rows.map(studentOf), total, q.page, q.pageSize);
    },
  );

  api.get(
    '/students/facets',
    {
      preHandler: read,
      schema: {
        tags: ['records'],
        summary: 'Programme and status values with counts (for filters)',
        response: {
          200: z.object({ programs: z.array(facet), statuses: z.array(facet) }),
          ...errors(401, 403),
        },
      },
    },
    async () => {
      const programs = await db.query<{ value: string; label: string; count: number }>(
        `SELECT program_code AS value, min(program_name) AS label, count(*) FROM students GROUP BY program_code ORDER BY 2`,
      );
      const statuses = await db.query<{ value: string; label: string; count: number }>(
        `SELECT enrollment_status AS value, enrollment_status AS label, count(*) FROM students GROUP BY 1 ORDER BY 1`,
      );
      return { programs: programs.rows, statuses: statuses.rows };
    },
  );

  api.get(
    '/students/:id',
    {
      preHandler: read,
      schema: {
        tags: ['records'],
        summary: 'One student',
        params: uuidParam,
        response: { 200: studentDto, ...errors(400, 401, 403, 404) },
      },
    },
    async (request) => {
      const { rows } = await db.query(
        `SELECT t.*, s.key AS source_key FROM students t JOIN source_systems s ON s.id = t.source_system_id WHERE t.id = $1`,
        [request.params.id],
      );
      if (!rows[0]) throw notFound('Student');
      return studentOf(rows[0]);
    },
  );

  api.get(
    '/staff',
    {
      preHandler: read,
      schema: {
        tags: ['records'],
        summary: 'Staff directory synchronised from HR',
        querystring: z.object({
          ...paginationQuery,
          q: z
            .string()
            .trim()
            .max(100)
            .optional()
            .describe('Matches name, email, job title or personnel number'),
          status: staffDto.shape.employmentStatus.optional(),
          department: z.string().trim().max(20).optional(),
          category: staffDto.shape.staffCategory.optional(),
          sort: z.enum(Object.keys(STAFF_SORT) as [keyof typeof STAFF_SORT]).default('name'),
          dir: sortDir,
        }),
        response: { 200: paginated(staffDto), ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      const q = request.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (q.q) {
        const i = params.push(likePattern(q.q));
        where.push(
          `(t.first_name || ' ' || t.last_name ILIKE $${i} OR t.email ILIKE $${i} OR t.job_title ILIKE $${i} OR t.employee_number ILIKE $${i})`,
        );
      }
      if (q.status) where.push(`t.employment_status = $${params.push(q.status)}`);
      if (q.department) where.push(`t.department_code = $${params.push(q.department)}`);
      if (q.category) where.push(`t.staff_category = $${params.push(q.category)}`);
      const { rows, total } = await list(
        'staff',
        where,
        params,
        STAFF_SORT[q.sort],
        q.dir,
        q.page,
        q.pageSize,
      );
      return pageOf(rows.map(staffOf), total, q.page, q.pageSize);
    },
  );

  api.get(
    '/staff/facets',
    {
      preHandler: read,
      schema: {
        tags: ['records'],
        summary: 'Department and status values with counts (for filters)',
        response: {
          200: z.object({ departments: z.array(facet), statuses: z.array(facet) }),
          ...errors(401, 403),
        },
      },
    },
    async () => {
      const departments = await db.query<{ value: string; label: string; count: number }>(
        `SELECT department_code AS value, min(department_name) AS label, count(*) FROM staff GROUP BY department_code ORDER BY 2`,
      );
      const statuses = await db.query<{ value: string; label: string; count: number }>(
        `SELECT employment_status AS value, employment_status AS label, count(*) FROM staff GROUP BY 1 ORDER BY 1`,
      );
      return { departments: departments.rows, statuses: statuses.rows };
    },
  );

  api.get(
    '/staff/:id',
    {
      preHandler: read,
      schema: {
        tags: ['records'],
        summary: 'One staff member',
        params: uuidParam,
        response: { 200: staffDto, ...errors(400, 401, 403, 404) },
      },
    },
    async (request) => {
      const { rows } = await db.query(
        `SELECT t.*, s.key AS source_key FROM staff t JOIN source_systems s ON s.id = t.source_system_id WHERE t.id = $1`,
        [request.params.id],
      );
      if (!rows[0]) throw notFound('Staff member');
      return staffOf(rows[0]);
    },
  );
}
