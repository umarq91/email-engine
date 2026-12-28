import { and, eq, gt, inArray, or, sql } from "drizzle-orm";
import { db } from "./db";
import { campaignSendingAccounts, generatedMessages, sendingAccounts } from "./db/schema";

/**
 * Columns that are safe to show in the UI. Token columns are deliberately absent so they can
 * never be serialised into a client component by accident.
 */
export const publicAccountColumns = {
  id: sendingAccounts.id,
  provider: sendingAccounts.provider,
  authMethod: sendingAccounts.authMethod,
  smtpHost: sendingAccounts.smtpHost,
  smtpPort: sendingAccounts.smtpPort,
  smtpUsername: sendingAccounts.smtpUsername,
  email: sendingAccounts.email,
  displayName: sendingAccounts.displayName,
  status: sendingAccounts.status,
  dailyLimit: sendingAccounts.dailyLimit,
  minIntervalSeconds: sendingAccounts.minIntervalSeconds,
  nextAvailableAt: sendingAccounts.nextAvailableAt,
  rateLimitedUntil: sendingAccounts.rateLimitedUntil,
  lastError: sendingAccounts.lastError,
  lastUsedAt: sendingAccounts.lastUsedAt,
  lastTestAt: sendingAccounts.lastTestAt,
  lastTestError: sendingAccounts.lastTestError,
  scopes: sendingAccounts.scopes,
  createdAt: sendingAccounts.createdAt,
};

export type PublicAccount = {
  [K in keyof typeof publicAccountColumns]: (typeof sendingAccounts.$inferSelect)[K];
};

/**
 * The subqueries qualify the outer id by hand: Drizzle renders `${sendingAccounts.id}` as a bare "id"
 * in a single-table select, and inside the subquery that resolves to the messages table's own id.
 */
export async function listAccounts() {
  const since = new Date(Date.now() - 24 * 3600_000);
  return db
    .select({
      ...publicAccountColumns,
      sentLast24h: sql<number>`(select count(*)::int from ${generatedMessages} m where m.sending_account_id = "sending_accounts"."id"
        and (m.status in ('queued', 'sending') or (m.status = 'sent' and m.sent_at > ${since.toISOString()}::timestamptz)))`,
      campaignCount: sql<number>`(select count(*)::int from ${campaignSendingAccounts} c where c.sending_account_id = "sending_accounts"."id")`,
    })
    .from(sendingAccounts)
    .where(inArray(sendingAccounts.status, ["active", "reauth_required", "rate_limited", "error", "disconnected"]))
    .orderBy(sendingAccounts.createdAt);
}

export async function usableAccounts() {
  return db
    .select(publicAccountColumns)
    .from(sendingAccounts)
    .where(or(eq(sendingAccounts.status, "active"), eq(sendingAccounts.status, "rate_limited"), eq(sendingAccounts.status, "reauth_required")))
    .orderBy(sendingAccounts.email);
}

export async function sentInLast24h(accountId: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(generatedMessages)
    .where(and(eq(generatedMessages.sendingAccountId, accountId), eq(generatedMessages.status, "sent"), gt(generatedMessages.sentAt, new Date(Date.now() - 86400_000))));
  return n;
}
