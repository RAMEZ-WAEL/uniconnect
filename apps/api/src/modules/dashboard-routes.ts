import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { requirePermission } from '../http/auth-hooks.js';
import { errors, iso } from '../http/schemas.js';
import { listRuns, runDto } from './runs-repo.js';

const countBy = z.array(z.object({ value: z.string(), count: z.number().int() }));

const summaryDto = z.object({
  students: z.object({ total: z.number().int(), byStatus: countBy }),
  staff: z.object({ total: z.number().int(), byStatus: countBy }),
  integrations: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      enabled: z.boolean(),
      healthStatus: z.string(),
      healthCheckedAt: z.string().nullable(),
      lastSuccessfulSyncAt: z.string().nullable(),
      openFailures: z.number().int(),
    }),
  ),
  openFailures: z.number().int(),
  runsLast7Days: z.array(
    z.object({
      day: z.string(),
      succeeded: z.number().int(),
      partiallyFailed: z.number().int(),
      failed: z.number().int(),
    }),
  ),
  recentRuns: z.array(runDto),
});

export function registerDashboardRoutes(api: Api, { db }: AppDeps) {
  api.get(
    '/dashboard/summary',
    {
      preHandler: requirePermission(db, 'dashboard:read'),
      schema: {
        tags: ['dashboard'],
        summary: 'Figures for the dashboard, computed live',
        response: { 200: summaryDto, ...errors(401, 403) },
      },
    },
    async () => {
      const [students, staff, sources, days, recent] = await Promise.all([
        db.query<{ value: string; count: number }>(
          `SELECT enrollment_status AS value, count(*) FROM students GROUP BY 1 ORDER BY 1`,
        ),
        db.query<{ value: string; count: number }>(
          `SELECT employment_status AS value, count(*) FROM staff GROUP BY 1 ORDER BY 1`,
        ),
        db.query<{
          key: string;
          name: string;
          enabled: boolean;
          health_status: string;
          health_checked_at: Date | null;
          last_successful_sync_at: Date | null;
          open_failures: number;
        }>(
          `SELECT s.key, s.name, s.enabled, s.health_status, s.health_checked_at, s.last_successful_sync_at,
                  (SELECT count(*) FROM sync_failures f WHERE f.source_system_id = s.id AND f.status = 'open') AS open_failures
             FROM source_systems s ORDER BY s.id`,
        ),
        db.query<{ day: string; succeeded: number; partially_failed: number; failed: number }>(
          `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
                  count(r.id) FILTER (WHERE r.status = 'succeeded') AS succeeded,
                  count(r.id) FILTER (WHERE r.status = 'partially_failed') AS partially_failed,
                  count(r.id) FILTER (WHERE r.status = 'failed') AS failed
             FROM generate_series(current_date - 6, current_date, interval '1 day') AS d(day)
             LEFT JOIN sync_runs r ON r.created_at >= d.day AND r.created_at < d.day + interval '1 day'
            GROUP BY d.day ORDER BY d.day`,
        ),
        listRuns(db, { page: 1, pageSize: 5 }),
      ]);
      const sum = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);
      return {
        students: { total: sum(students.rows), byStatus: students.rows },
        staff: { total: sum(staff.rows), byStatus: staff.rows },
        integrations: sources.rows.map((s) => ({
          key: s.key,
          name: s.name,
          enabled: s.enabled,
          healthStatus: s.health_status,
          healthCheckedAt: iso(s.health_checked_at),
          lastSuccessfulSyncAt: iso(s.last_successful_sync_at),
          openFailures: s.open_failures,
        })),
        openFailures: sum(sources.rows.map((s) => ({ count: s.open_failures }))),
        runsLast7Days: days.rows.map((d) => ({
          day: d.day,
          succeeded: d.succeeded,
          partiallyFailed: d.partially_failed,
          failed: d.failed,
        })),
        recentRuns: recent.rows,
      };
    },
  );
}
