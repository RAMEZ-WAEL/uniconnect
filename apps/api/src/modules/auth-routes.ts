import { z } from 'zod';
import type { Api, AppDeps } from '../app.js';
import { recordAudit } from '../audit/audit.js';
import { getDummyHash, verifyPassword } from '../auth/password.js';
import { SESSION_COOKIE, createSession, deleteSession } from '../auth/sessions.js';
import { actorOf } from '../http/auth-hooks.js';
import { errors } from '../http/schemas.js';
import { AppError, unauthorized } from '../lib/errors.js';

export const meResponse = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.string(),
  permissions: z.array(z.string()),
});

const loginBody = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email({ error: 'Enter a valid email address' })),
  password: z.string().min(1, 'Password is required').max(200),
});

export function registerAuthRoutes(api: Api, { db, config }: AppDeps) {
  api.post(
    '/auth/login',
    {
      config: {
        rateLimit: { max: config.loginRateLimit.max, timeWindow: config.loginRateLimit.windowMs },
      },
      schema: {
        tags: ['auth'],
        summary: 'Log in with email and password',
        description: 'Sets the `uc_session` HttpOnly cookie. Rate limited per client IP.',
        security: [],
        body: loginBody,
        response: { 200: meResponse, ...errors(400, 401, 429) },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;
      const { rows } = await db.query<{
        id: string;
        password_hash: string;
        is_active: boolean;
        display_name: string;
      }>('SELECT id, password_hash, is_active, display_name FROM users WHERE email = $1', [email]);
      const user = rows[0];
      // Always run one hash verification so timing does not reveal whether the account exists.
      const valid = await verifyPassword(password, user?.password_hash ?? (await getDummyHash()));
      if (!user || !valid || !user.is_active) {
        await recordAudit(
          db,
          { userId: user?.id ?? null, email, ip: request.ip, requestId: request.id },
          {
            action: 'auth.login',
            outcome: 'failure',
            details: {
              reason: !user
                ? 'unknown_account'
                : !user.is_active
                  ? 'inactive_account'
                  : 'bad_password',
            },
          },
        );
        throw new AppError(401, 'invalid_credentials', 'Email or password is incorrect');
      }
      const session = await createSession(db, user.id, config.sessionTtlMs, {
        ip: request.ip,
        userAgent: request.headers['user-agent'],
      });
      await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
      await recordAudit(
        db,
        { userId: user.id, email, ip: request.ip, requestId: request.id },
        { action: 'auth.login', outcome: 'success' },
      );
      reply.setCookie(SESSION_COOKIE, session.token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
        path: '/',
        expires: session.expiresAt,
      });
      const { rows: perms } = await db.query<{ role: string; permissions: string[] }>(
        `SELECT r.name AS role, array_agg(rp.permission ORDER BY rp.permission) AS permissions
           FROM users u JOIN roles r ON r.id = u.role_id JOIN role_permissions rp ON rp.role_id = r.id
          WHERE u.id = $1 GROUP BY r.name`,
        [user.id],
      );
      return {
        id: user.id,
        email,
        displayName: user.display_name,
        role: perms[0]?.role ?? 'viewer',
        permissions: perms[0]?.permissions ?? [],
      };
    },
  );

  api.post(
    '/auth/logout',
    { schema: { tags: ['auth'], summary: 'End the current session', response: { 204: z.null() } } },
    async (request, reply) => {
      const token = request.cookies[SESSION_COOKIE];
      if (token) await deleteSession(db, token);
      if (request.user)
        await recordAudit(db, actorOf(request), { action: 'auth.logout', outcome: 'success' });
      reply.clearCookie(SESSION_COOKIE, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
      });
      return reply.code(204).send(null);
    },
  );

  api.get(
    '/auth/me',
    {
      schema: {
        tags: ['auth'],
        summary: 'Current user and permissions',
        response: { 200: meResponse, ...errors(401) },
      },
    },
    async (request) => {
      if (!request.user) throw unauthorized();
      return request.user;
    },
  );
}
