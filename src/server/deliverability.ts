import { and, count, eq, ne, sql } from "drizzle-orm";
import { deliverabilityIssues, type DeliverabilityIssue } from "@/lib/deliverability";
import { db } from "./db";
import { campaignSendingAccounts, sendingAccounts } from "./db/schema";
import { env } from "./env";
import { getSettings } from "./settings";

/**
 * What currently makes real mail look untrustworthy. Empty when nothing stands out.
 * With a campaign id, only the accounts that campaign sends from are checked; without one, every active account in the workspace.
 */
export async function getDeliverabilityIssues(campaignId?: string): Promise<DeliverabilityIssue[]> {
  const unnamed = and(ne(sendingAccounts.provider, "test"), eq(sendingAccounts.status, "active"), sql`btrim(${sendingAccounts.displayName}) = ''`);
  const [settings, [row]] = await Promise.all([
    getSettings(),
    campaignId
      ? db
          .select({ n: count() })
          .from(sendingAccounts)
          .innerJoin(campaignSendingAccounts, eq(campaignSendingAccounts.sendingAccountId, sendingAccounts.id))
          .where(and(unnamed, eq(campaignSendingAccounts.campaignId, campaignId)))
      : db.select({ n: count() }).from(sendingAccounts).where(unnamed),
  ]);
  return deliverabilityIssues({
    appUrl: env().APP_URL,
    postalAddress: settings.postalAddress,
    accountsWithoutName: row?.n ?? 0,
    unsubscribeLine: settings.unsubscribeText.trim() !== "",
  });
}
