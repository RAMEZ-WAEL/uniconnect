import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { recordAudit } from '../audit/audit.js';
import { withTransaction } from '../db/pool.js';
import { actorOf, requirePermission } from '../http/auth-hooks.js';
import { errors, iso } from '../http/schemas.js';
import { badRequest, notFound } from '../lib/errors.js';
import { getRun, runDto } from './runs-repo.js';
import {
  type SourceSystemRow,
  getSourceByKey,
  listSources,
  saveHealth,
  settingsOf,
  updateSettings,
} from './sources-repo.js';

export const integrationDto = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  entityType: z.enum(['student', 'staff']),
  baseUrl: z.string(),
  enabled: z.boolean(),
  settings: z.object({
    timeoutMs: z.number().int(),
    maxRetries: z.number().int(),
    retryBaseDelayMs: z.number().int(),
    pageSize: z.number().int(),
  }),
  health: z.object({
    status: z.enum(['unknown', 'healthy', 'degraded', 'down']),
    checkedAt: z.string().nullable(),
    latencyMs: z.number().int().nullable(),
    error: z.string().nullable(),
  }),
  lastSuccessfulSyncAt: z.string().nullable(),
  recordCount: z.number().int(),
  openFailures: z.number().int(),
  lastRun: runDto.nullable(),
  activeRunId: z.uuid().nullable(),
  updatedAt: z.string(),
});

const keyParam = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/) });

const settingsPatch = z
  .object({
    enabled: z.boolean().optional(),
    timeoutMs: z.number().int().min(500).max(60000).optional(),
    maxRetries: z.number().int().min(0).max(10).optional(),
    retryBaseDelayMs: z.number().int().min(10).max(30000).optional(),
    pageSize: z.number().int().min(1).max(200).optional(),
  })
  .strict();

export function registerIntegrationRoutes(api: Api, deps: AppDeps) {
  const { db } = deps;

  async function toDto(s: SourceSystemRow) {
    const table = s.entity_type === 'student' ? 'students' : 'staff';
    const { rows } = await db.query<{
      record_count: number;
      open_failures: number;
      last_run_id: string | null;
      active_run_id: string | null;
    }>(
      `SELECT (SELECT count(*) FROM ${table} WHERE source_system_id = $1) AS record_count,
              (SELECT count(*) FROM sync_failures WHERE source_system_id = $1 AND status = 'open') AS open_failures,
              (SELECT id FROM sync_runs WHERE source_system_id = $1 ORDER BY created_at DESC LIMIT 1) AS last_run_id,
              (SELECT id FROM sync_runs WHERE source_system_id = $1 AND status IN ('queued', 'running') LIMIT 1) AS active_run_id`,
      [s.id],
    );
    const stats = rows[0]!;
    return {
      key: s.key,
      name: s.name,
      description: s.description,
      entityType: s.entity_type,
      baseUrl: s.base_url,
      enabled: s.enabled,
      settings: {
        timeoutMs: s.timeout_ms,
        maxRetries: s.max_retries,
        retryBaseDelayMs: s.retry_base_delay_ms,
        pageSize: s.page_size,
      },
      health: {
        status: s.health_status,
        checkedAt: iso(s.health_checked_at),
        latencyMs: s.health_latency_ms,
        error: s.health_error,
      },
      lastSuccessfulSyncAt: iso(s.last_successful_sync_at),
      recordCount: stats.record_count,
      openFailures: stats.open_failures,
      lastRun: stats.last_run_id ? await getRun(db, stats.last_run_id) : null,
      activeRunId: stats.active_run_id,
      updatedAt: iso(s.updated_at)!,
    };
  }

  api.get(
    '/integrations',
    {
      preHandler: requirePermission(db, 'integrations:read'),
      schema: {
        tags: ['integrations'],
        summary: 'List source system integrations',
        response: { 200: z.object({ data: z.array(integrationDto) }), ...errors(401, 403) },
      },
    },
    async () => ({ data: await Promise.all((await listSources(db)).map(toDto)) }),
  );

  api.get(
    '/integrations/:key',
    {
      preHandler: requirePermission(db, 'integrations:read'),
      schema: {
        tags: ['integrations'],
        summary: 'Integration detail',
        params: keyParam,
        response: { 200: integrationDto, ...errors(401, 403, 404) },
      },
    },
    async (request) => {
      const source = await getSourceByKey(db, request.params.key);
      if (!source) throw notFound('Integration');
      return toDto(source);
    },
  );

  api.patch(
    '/integrations/:key',
    {
      preHandler: requirePermission(db, 'integrations:manage'),
      schema: {
        tags: ['integrations'],
        summary: 'Update integration settings (admin)',
        description:
          'The base URL and credentials come from server configuration and cannot be changed through the API.',
        params: keyParam,
        body: settingsPatch,
        response: { 200: integrationDto, ...errors(400, 401, 403, 404) },
      },
    },
    async (request) => {
      if (Object.keys(request.body).length === 0)
        throw badRequest('Provide at least one setting to change');
      const before = await getSourceByKey(db, request.params.key);
      if (!before) throw notFound('Integration');
      const updated = await withTransaction(db, async (client) => {
        const row = await updateSettings(client, before.key, request.body);
        await recordAudit(client, actorOf(request), {
          action: 'integration.updated',
          outcome: 'success',
          targetType: 'integration',
          targetId: before.key,
          details: { changes: request.body },
        });
        return row;
      });
      return toDto(updated!);
    },
  );

  api.post(
    '/integrations/:key/health-check',
    {
      preHandler: requirePermission(db, 'integrations:check'),
      schema: {
        tags: ['integrations'],
        summary: 'Probe the source system now',
        params: keyParam,
        response: { 200: integrationDto, ...errors(401, 403, 404) },
      },
    },
    async (request) => {
      const source = await getSourceByKey(db, request.params.key);
      if (!source) throw notFound('Integration');
      const health = await deps.adapterFor(source.key, settingsOf(source)).checkHealth();
      await saveHealth(db, source.id, health);
      await recordAudit(db, actorOf(request), {
        action: 'integration.health_checked',
        outcome: health.status === 'down' ? 'failure' : 'success',
        targetType: 'integration',
        targetId: source.key,
        details: { status: health.status, latencyMs: health.latencyMs },
      });
      return toDto((await getSourceByKey(db, source.key))!);
    },
  );

  api.post(
    '/integrations/:key/sync',
    {
      preHandler: requirePermission(db, 'syncs:run'),
      schema: {
        tags: ['integrations'],
        summary: 'Start a full synchronisation',
        description:
          'Returns 202 with the queued run. Poll `GET /sync-runs/{id}` for progress. Returns 409 if a run is already active.',
        params: keyParam,
        response: { 202: runDto, ...errors(401, 403, 404, 409, 422) },
      },
    },
    async (request, reply) => {
      const started = await api.runner.start({
        sourceKey: request.params.key,
        trigger: 'manual',
        actor: actorOf(request),
      });
      return reply.code(202).send((await getRun(db, started.id))!);
    },
  );
}
