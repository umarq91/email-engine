import { eq } from "drizzle-orm";
import { signValue } from "./crypto";
import { db } from "./db";
import { appSettings } from "./db/schema";
import { isPublicHttpsUrl } from "@/lib/deliverability";
import { env } from "./env";

export type Settings = typeof appSettings.$inferSelect;

export async function getSettings(): Promise<Settings> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
  if (row) return row;
  const [created] = await db.insert(appSettings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(appSettings).where(eq(appSettings.id, 1)))[0];
}

const base = () => env().APP_URL.replace(/\/$/, "");

/** Human-facing unsubscribe page (footer link). */
export function unsubscribePageUrl(messageId: string): string {
  return `${base()}/u/${signValue("unsubscribe", messageId)}`;
}

/** RFC 8058 one-click endpoint (List-Unsubscribe header). */
export function unsubscribeOneClickUrl(messageId: string): string {
  return `${base()}/api/unsubscribe/${signValue("unsubscribe", messageId)}`;
}

/**
 * Links recipients can actually open. Null when APP_URL is not a public https address (for example localhost):
 * a link to your own computer does nothing for them and Gmail distrusts it, so callers leave it out.
 */
export function unsubscribeLinks(messageId: string): { page: string; oneClick: string } | null {
  if (!isPublicHttpsUrl(env().APP_URL)) return null;
  return { page: unsubscribePageUrl(messageId), oneClick: unsubscribeOneClickUrl(messageId) };
}
