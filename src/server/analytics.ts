import { and, count, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { auditLogs, campaigns, generatedMessages, leads, sendingAccounts, users } from "./db/schema";

export async function workspaceTotals() {
  const [[l], [m], [acc], [camp]] = await Promise.all([
    db.select({ total: count(), ready: sql<number>`count(*) filter (where email_valid and not excluded)::int` }).from(leads),
    db
      .select({
        pending: sql<number>`count(*) filter (where status = 'pending')::int`,
        approved: sql<number>`count(*) filter (where status in ('approved', 'queued', 'sending'))::int`,
        sent: sql<number>`count(*) filter (where status = 'sent' and not is_test)::int`,
        simulated: sql<number>`count(*) filter (where status = 'sent' and is_test)::int`,
        failed: sql<number>`count(*) filter (where status = 'failed')::int`,
        skipped: sql<number>`count(*) filter (where status = 'skipped')::int`,
        sentToday: sql<number>`count(*) filter (where status = 'sent' and not is_test and sent_at > now() - interval '24 hours')::int`,
      })
      .from(generatedMessages),
    db
      .select({
        total: count(),
        attention: sql<number>`count(*) filter (where status in ('reauth_required', 'error'))::int`,
        rateLimited: sql<number>`count(*) filter (where status = 'rate_limited')::int`,
      })
      .from(sendingAccounts)
      .where(sql`${sendingAccounts.status} <> 'disconnected'`),
    db.select({ total: count() }).from(campaigns),
  ]);
  return { leads: l, messages: m, accounts: acc, campaigns: camp };
}

export async function recentAudit(limit = 10) {
  return db
    .select({ log: auditLogs, userName: users.name })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.userId))
    .where(sql`${auditLogs.action} not in ('auth.login_failed')`)
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
}

export async function activeCampaignIds() {
  const rows = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(inArray(campaigns.status, ["sending", "scheduled", "paused", "approved", "ready_for_review"]))
    .orderBy(desc(campaigns.updatedAt))
    .limit(8);
  return rows.map((r) => r.id);
}

export async function recentlyCompleted() {
  return db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(and(eq(campaigns.status, "completed"), gt(campaigns.completedAt, new Date(Date.now() - 7 * 86400_000))))
    .limit(3);
}
