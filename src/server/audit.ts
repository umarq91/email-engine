import { db, type Tx } from "./db";
import { auditLogs } from "./db/schema";
import { logger } from "./logger";

export type AuditInput = {
  userId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  ip?: string | null;
};

/** Record who did what. Never throws: auditing must not break the action itself. */
export async function audit(input: AuditInput, tx?: Tx): Promise<void> {
  try {
    await (tx ?? db).insert(auditLogs).values({
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata ?? {},
      ip: input.ip ?? null,
    });
  } catch (err) {
    if (tx) throw err;
    logger.error("audit write failed", { action: input.action, err });
  }
}
