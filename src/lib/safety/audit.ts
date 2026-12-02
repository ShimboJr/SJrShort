import { auditLog, db } from "@/lib/db";

export interface AuditLogInput {
  actorId?: string | null;
  action: string;
  targetType: string;
  targetId: string | number;
  meta?: Record<string, unknown> | null;
}

/**
 * Writes an immutable audit log record to PostgreSQL.
 * Never logs raw IPs, secrets, or manage tokens.
 */
export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  await db.insert(auditLog).values({
    actorId: input.actorId ?? null,
    action: input.action,
    targetType: input.targetType,
    targetId: String(input.targetId),
    meta: input.meta ?? null,
  });
}

