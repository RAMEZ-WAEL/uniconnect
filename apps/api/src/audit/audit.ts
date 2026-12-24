import type { Queryable } from '../db/pool.js';
import { toJsonb } from '../lib/text.js';

export interface AuditActor {
  userId: string | null;
  email: string | null;
  ip?: string | null;
  requestId?: string | null;
}

export interface AuditEntry {
  action: string;
  outcome: 'success' | 'failure' | 'denied';
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

export const SYSTEM_ACTOR: AuditActor = { userId: null, email: 'system' };

const SENSITIVE_KEYS = /pass(word)?|token|secret|api[-_]?key|authorization|cookie/i;

/** Removes anything that looks like a credential before it is persisted. */
export function redact(details: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).map(([k, v]) => [k, SENSITIVE_KEYS.test(k) ? '[redacted]' : v]),
  );
}

export async function recordAudit(
  db: Queryable,
  actor: AuditActor,
  entry: AuditEntry,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_events (actor_user_id, actor_email, action, target_type, target_id, outcome, ip, request_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      actor.userId,
      actor.email,
      entry.action,
      entry.targetType ?? null,
      entry.targetId ?? null,
      entry.outcome,
      actor.ip ?? null,
      actor.requestId ?? null,
      toJsonb(redact(entry.details ?? {})),
    ],
  );
}
