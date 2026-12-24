import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../db/pool.js';
import type { AuthUser, Permission } from './permissions.js';

export const SESSION_COOKIE = 'uc_session';

/** Attributes of the session cookie, the same whether it is set, renewed or cleared. */
export const sessionCookie = (secure: boolean) =>
  ({ httpOnly: true, sameSite: 'lax', secure, path: '/' }) as const;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(
  db: Queryable,
  userId: string,
  ttlMs: number,
  meta: { ip?: string; userAgent?: string },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlMs);
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)`,
    [hashToken(token), userId, expiresAt, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null],
  );
  return { token, expiresAt };
}

interface SessionRow {
  user_id: string;
  email: string;
  display_name: string;
  role: string;
  permissions: Permission[];
  last_seen_at: Date;
}

/**
 * Resolves a session token to an active user. Expired sessions and deactivated users resolve to
 * null. Sliding expiry: activity extends the session, at most once per minute; `renewedUntil` is
 * then set and the browser's cookie must be extended to match.
 */
export async function resolveSession(
  db: Queryable,
  token: string,
  ttlMs: number,
): Promise<{ user: AuthUser; renewedUntil: Date | null } | null> {
  if (!token || token.length > 200) return null;
  const tokenHash = hashToken(token);
  const { rows } = await db.query<SessionRow>(
    `SELECT s.user_id, u.email, u.display_name, r.name AS role, s.last_seen_at,
            COALESCE(array_agg(rp.permission ORDER BY rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
       FROM sessions s
       JOIN users u ON u.id = s.user_id AND u.is_active
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
      WHERE s.token_hash = $1 AND s.expires_at > now()
      GROUP BY s.user_id, u.email, u.display_name, r.name, s.last_seen_at`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row) return null;
  let renewedUntil: Date | null = null;
  if (Date.now() - row.last_seen_at.getTime() > 60_000) {
    renewedUntil = new Date(Date.now() + ttlMs);
    await db.query(
      `UPDATE sessions SET last_seen_at = now(), expires_at = $2 WHERE token_hash = $1`,
      [tokenHash, renewedUntil],
    );
  }
  const user: AuthUser = {
    id: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    permissions: row.permissions,
  };
  return { user, renewedUntil };
}

export async function deleteSession(db: Queryable, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

export async function deleteUserSessions(db: Queryable, userId: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

export async function purgeExpiredSessions(db: Queryable): Promise<number> {
  const result = await db.query('DELETE FROM sessions WHERE expires_at <= now()');
  return result.rowCount ?? 0;
}
