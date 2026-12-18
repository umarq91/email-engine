import { and, count, eq, sql } from "drizzle-orm";
import { deliverabilityIssues, type DeliverabilityIssue } from "@/lib/deliverability";
import { db } from "./db";
import { sendingAccounts } from "./db/schema";
import { env } from "./env";
import { getSettings } from "./settings";

/** What currently makes real mail from this workspace look untrustworthy. Empty when nothing stands out. */
export async function getDeliverabilityIssues(): Promise<DeliverabilityIssue[]> {
  const [settings, [row]] = await Promise.all([
    getSettings(),
    db
      .select({ n: count() })
      .from(sendingAccounts)
      .where(and(eq(sendingAccounts.provider, "gmail"), eq(sendingAccounts.status, "active"), sql`btrim(${sendingAccounts.displayName}) = ''`)),
  ]);
  return deliverabilityIssues({ appUrl: env().APP_URL, postalAddress: settings.postalAddress, accountsWithoutName: row?.n ?? 0 });
}
