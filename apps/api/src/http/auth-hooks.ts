import type { FastifyReply, FastifyRequest } from 'fastify';
import { type AuditActor, recordAudit } from '../audit/audit.js';
import { type AuthUser, type Permission, hasPermission } from '../auth/permissions.js';
import type { Db } from '../db/pool.js';
import { forbidden, unauthorized } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function actorOf(request: FastifyRequest): AuditActor {
  return {
    userId: request.user?.id ?? null,
    email: request.user?.email ?? null,
    ip: request.ip,
    requestId: request.id,
  };
}

/** preHandler factory: 401 without a session, 403 without the permission (denials of writes are audited). */
export function requirePermission(db: Db, permission: Permission) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.user) throw unauthorized();
    if (!hasPermission(request.user, permission)) {
      if (request.method !== 'GET') {
        await recordAudit(db, actorOf(request), {
          action: 'authz.denied',
          outcome: 'denied',
          details: { permission, method: request.method, route: request.routeOptions.url },
        });
      }
      throw forbidden();
    }
  };
}
