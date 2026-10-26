import { z } from 'zod';
import { API_VERSION, type Api, type AppDeps } from '../app.js';
import { requirePermission } from '../http/auth-hooks.js';
import { errors, iso } from '../http/schemas.js';

const startedAt = new Date();

const statusDto = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  environment: z.string(),
  startedAt: z.string(),
  uptimeSeconds: z.number().int(),
  nodeVersion: z.string(),
  database: z.object({
    ok: z.boolean(),
    latencyMs: z.number().int().nullable(),
    schemaVersion: z.number().int().nullable(),
    error: z.string().nullable(),
  }),
  activeRuns: z.number().int(),
  sessions: z.object({ active: z.number().int() }),
  integrations: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      healthStatus: z.string(),
      checkedAt: z.string().nullable(),
      latencyMs: z.number().int().nullable(),
      error: z.string().nullable(),
    }),
  ),
});

export function registerSystemRoutes(api: Api, deps: AppDeps) {
  const { db } = deps;

  async function pingDb() {
    const started = Date.now();
    try {
      const { rows } = await db.query<{ version: number | null }>(
        'SELECT max(version) AS version FROM schema_migrations',
      );
      return {
        ok: true,
        latencyMs: Date.now() - started,
        schemaVersion: rows[0]?.version ?? null,
        error: null,
      };
    } catch {
      return { ok: false, latencyMs: null, schemaVersion: null, error: 'Database unreachable' };
    }
  }

  api.get(
    '/health/live',
    {
      schema: {
        tags: ['system'],
        summary: 'Liveness probe (public)',
        security: [],
        response: { 200: z.object({ status: z.literal('ok') }) },
      },
    },
    async () => ({ status: 'ok' as const }),
  );

  api.get(
    '/health/ready',
    {
      schema: {
        tags: ['system'],
        summary: 'Readiness probe: database reachable and migrated (public, minimal)',
        security: [],
        response: {
          200: z.object({ status: z.literal('ready') }),
          503: z.object({ status: z.literal('unavailable') }),
        },
      },
    },
    async (_request, reply) => {
      const dbStatus = await pingDb();
      if (!dbStatus.ok || dbStatus.schemaVersion === null)
        return reply.code(503).send({ status: 'unavailable' as const });
      return { status: 'ready' as const };
    },
  );

  api.get(
    '/system/status',
    {
      preHandler: requirePermission(db, 'system:read'),
      schema: {
        tags: ['system'],
        summary: 'Operational status of the API, database and integrations',
        response: { 200: statusDto, ...errors(401, 403) },
      },
    },
    async () => {
      const database = await pingDb();
      const sources = database.ok
        ? (
            await db.query<{
              key: string;
              name: string;
              health_status: string;
              health_checked_at: Date | null;
              health_latency_ms: number | null;
              health_error: string | null;
            }>(
              'SELECT key, name, health_status, health_checked_at, health_latency_ms, health_error FROM source_systems ORDER BY id',
            )
          ).rows
        : [];
      const sessions = database.ok
        ? ((
            await db.query<{ count: number }>(
              'SELECT count(*) FROM sessions WHERE expires_at > now()',
            )
          ).rows[0]?.count ?? 0)
        : 0;
      const degraded =
        !database.ok ||
        sources.some((s) => s.health_status === 'down' || s.health_status === 'degraded');
      return {
        status: degraded ? ('degraded' as const) : ('ok' as const),
        version: API_VERSION,
        environment: deps.config.env,
        startedAt: startedAt.toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
        database,
        activeRuns: api.runner.activeCount,
        sessions: { active: sessions },
        integrations: sources.map((s) => ({
          key: s.key,
          name: s.name,
          healthStatus: s.health_status,
          checkedAt: iso(s.health_checked_at),
          latencyMs: s.health_latency_ms,
          error: s.health_error,
        })),
      };
    },
  );
}
