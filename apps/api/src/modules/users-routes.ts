import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { recordAudit } from '../audit/audit.js';
import { MIN_PASSWORD_LENGTH, hashPassword } from '../auth/password.js';
import { deleteUserSessions } from '../auth/sessions.js';
import { isUniqueViolation, withTransaction } from '../db/pool.js';
import { actorOf, requirePermission } from '../http/auth-hooks.js';
import { errors, iso, uuidParam } from '../http/schemas.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { likePattern, offsetOf, pageOf, paginated, paginationQuery } from '../lib/pagination.js';

const userDto = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.string(),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});

const roleDto = z.object({
  name: z.string(),
  description: z.string(),
  permissions: z.array(z.string()),
  userCount: z.number().int(),
});

const auditDto = z.object({
  id: z.number().int(),
  occurredAt: z.string(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  outcome: z.enum(['success', 'failure', 'denied']),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  details: z.unknown(),
});

const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(200);
const roleName = z.enum(['admin', 'operator', 'viewer']);

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
}
const toUser = (u: UserRow): z.infer<typeof userDto> => ({
  id: u.id,
  email: u.email,
  displayName: u.display_name,
  role: u.role,
  isActive: u.is_active,
  lastLoginAt: iso(u.last_login_at),
  createdAt: iso(u.created_at)!,
});
const SELECT_USER = `SELECT u.id, u.email, u.display_name, r.name AS role, u.is_active, u.last_login_at, u.created_at
                       FROM users u JOIN roles r ON r.id = u.role_id`;

export function registerUserRoutes(api: Api, { db }: AppDeps) {
  const manage = requirePermission(db, 'users:manage');

  api.get(
    '/roles',
    {
      preHandler: manage,
      schema: {
        tags: ['admin'],
        summary: 'Roles and their permissions',
        response: { 200: z.object({ data: z.array(roleDto) }), ...errors(401, 403) },
      },
    },
    async () => {
      const { rows } = await db.query<{
        name: string;
        description: string;
        permissions: string[];
        user_count: number;
      }>(
        `SELECT r.name, r.description,
                (SELECT array_agg(permission ORDER BY permission) FROM role_permissions WHERE role_id = r.id) AS permissions,
                (SELECT count(*) FROM users WHERE role_id = r.id) AS user_count
           FROM roles r ORDER BY r.id`,
      );
      return {
        data: rows.map((r) => ({
          name: r.name,
          description: r.description,
          permissions: r.permissions ?? [],
          userCount: r.user_count,
        })),
      };
    },
  );

  api.get(
    '/users',
    {
      preHandler: manage,
      schema: {
        tags: ['admin'],
        summary: 'List users',
        querystring: z.object(paginationQuery),
        response: { 200: paginated(userDto), ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      const { page, pageSize } = request.query;
      const total = await db.query<{ count: number }>('SELECT count(*) FROM users');
      const { rows } = await db.query<UserRow>(
        `${SELECT_USER} ORDER BY u.created_at, u.email LIMIT $1 OFFSET $2`,
        [pageSize, offsetOf(page, pageSize)],
      );
      return pageOf(rows.map(toUser), total.rows[0]?.count ?? 0, page, pageSize);
    },
  );

  api.post(
    '/users',
    {
      preHandler: manage,
      schema: {
        tags: ['admin'],
        summary: 'Create a user',
        body: z.object({
          email: z
            .string()
            .trim()
            .toLowerCase()
            .max(254)
            .pipe(z.email({ error: 'Enter a valid email address' })),
          displayName: z.string().trim().min(1).max(100),
          role: roleName,
          password,
        }),
        response: { 201: userDto, ...errors(400, 401, 403, 409) },
      },
    },
    async (request, reply) => {
      const b = request.body;
      try {
        const passwordHash = await hashPassword(b.password);
        const created = await withTransaction(db, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO users (email, display_name, password_hash, role_id)
             VALUES ($1, $2, $3, (SELECT id FROM roles WHERE name = $4)) RETURNING id`,
            [b.email, b.displayName, passwordHash, b.role],
          );
          const user = (
            await client.query<UserRow>(`${SELECT_USER} WHERE u.id = $1`, [rows[0]!.id])
          ).rows[0]!;
          await recordAudit(client, actorOf(request), {
            action: 'user.created',
            outcome: 'success',
            targetType: 'user',
            targetId: user.id,
            details: { email: user.email, role: user.role },
          });
          return user;
        });
        return reply.code(201).send(toUser(created));
      } catch (error) {
        if (isUniqueViolation(error, 'users_email_key'))
          throw conflict('email_taken', 'A user with this email already exists');
        throw error;
      }
    },
  );

  api.patch(
    '/users/:id',
    {
      preHandler: manage,
      schema: {
        tags: ['admin'],
        summary: 'Change role, name, active state or password',
        description:
          'Deactivating a user or changing their password ends their sessions. Admins cannot demote or deactivate themselves.',
        params: uuidParam,
        body: z
          .object({
            displayName: z.string().trim().min(1).max(100).optional(),
            role: roleName.optional(),
            isActive: z.boolean().optional(),
            password: password.optional(),
          })
          .strict(),
        response: { 200: userDto, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request) => {
      const b = request.body;
      if (Object.keys(b).length === 0) throw badRequest('Provide at least one field to change');
      const self = request.params.id === request.user!.id;
      if (self && (b.isActive === false || (b.role && b.role !== 'admin'))) {
        throw badRequest('You cannot deactivate yourself or remove your own admin role');
      }
      const removesAdmin = b.isActive === false || (b.role !== undefined && b.role !== 'admin');
      const passwordHash = b.password ? await hashPassword(b.password) : null;
      const updated = await withTransaction(db, async (client) => {
        // Two administrators can demote each other at the same moment. Both requests lock all
        // administrators in the same order, so the second one counts what the first one left.
        const admins = removesAdmin
          ? (
              await client.query(
                `SELECT id FROM users WHERE is_active AND role_id = (SELECT id FROM roles WHERE name = 'admin')
                  ORDER BY id FOR UPDATE`,
              )
            ).rows
          : [];
        const existing = (
          await client.query<UserRow>(`${SELECT_USER} WHERE u.id = $1 FOR UPDATE OF u`, [
            request.params.id,
          ])
        ).rows[0];
        if (!existing) throw notFound('User');
        if (existing.role === 'admin' && existing.is_active && removesAdmin && admins.length < 2)
          throw conflict('last_admin', 'At least one active administrator must remain');
        await client.query(
          `UPDATE users SET display_name = COALESCE($2, display_name),
                  role_id = COALESCE((SELECT id FROM roles WHERE name = $3), role_id),
                  is_active = COALESCE($4, is_active),
                  password_hash = COALESCE($5, password_hash)
            WHERE id = $1`,
          [existing.id, b.displayName ?? null, b.role ?? null, b.isActive ?? null, passwordHash],
        );
        if (b.isActive === false || b.password || (b.role && b.role !== existing.role))
          await deleteUserSessions(client, existing.id);
        const user = (await client.query<UserRow>(`${SELECT_USER} WHERE u.id = $1`, [existing.id]))
          .rows[0]!;
        await recordAudit(client, actorOf(request), {
          action: 'user.updated',
          outcome: 'success',
          targetType: 'user',
          targetId: user.id,
          details: {
            email: user.email,
            changed: Object.keys(b),
            ...(b.role ? { role: b.role } : {}),
            ...(b.isActive !== undefined ? { isActive: b.isActive } : {}),
          },
        });
        return user;
      });
      return toUser(updated);
    },
  );

  api.get(
    '/audit-events',
    {
      preHandler: requirePermission(db, 'audit:read'),
      schema: {
        tags: ['admin'],
        summary: 'Audit log (newest first)',
        querystring: z.object({
          ...paginationQuery,
          action: z
            .string()
            .trim()
            .max(60)
            .optional()
            .describe('Prefix match, e.g. "auth." or "sync.started"'),
          outcome: z.enum(['success', 'failure', 'denied']).optional(),
          actor: z.string().trim().max(254).optional(),
        }),
        response: { 200: paginated(auditDto), ...errors(400, 401, 403) },
      },
    },
    async (request) => {
      const q = request.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (q.action)
        where.push(
          `action LIKE $${params.push(`${q.action.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)}`,
        );
      if (q.outcome) where.push(`outcome = $${params.push(q.outcome)}`);
      if (q.actor) where.push(`actor_email ILIKE $${params.push(likePattern(q.actor))}`);
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = await db.query<{ count: number }>(
        `SELECT count(*) FROM audit_events ${clause}`,
        params,
      );
      const { rows } = await db.query<{
        id: number;
        occurred_at: Date;
        actor_email: string | null;
        action: string;
        target_type: string | null;
        target_id: string | null;
        outcome: 'success' | 'failure' | 'denied';
        ip: string | null;
        request_id: string | null;
        details: unknown;
      }>(
        `SELECT * FROM audit_events ${clause} ORDER BY occurred_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, q.pageSize, offsetOf(q.page, q.pageSize)],
      );
      return pageOf(
        rows.map((r) => ({
          id: r.id,
          occurredAt: iso(r.occurred_at)!,
          actorEmail: r.actor_email,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          outcome: r.outcome,
          ip: r.ip,
          requestId: r.request_id,
          details: r.details,
        })),
        total.rows[0]?.count ?? 0,
        q.page,
        q.pageSize,
      );
    },
  );
}
