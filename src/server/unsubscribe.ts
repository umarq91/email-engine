import { eq } from "drizzle-orm";
import { audit } from "./audit";
import { verifySignedValue } from "./crypto";
import { db } from "./db";
import { generatedMessages, suppressions, unsubscribeRecords } from "./db/schema";
import { skipSuppressedMessages } from "./suppression";

export async function resolveUnsubscribeToken(token: string) {
  const messageId = verifySignedValue("unsubscribe", token);
  if (!messageId || !/^[0-9a-f-]{36}$/i.test(messageId)) return null;
  const [m] = await db
    .select({ id: generatedMessages.id, email: generatedMessages.toEmail, campaignId: generatedMessages.campaignId })
    .from(generatedMessages)
    .where(eq(generatedMessages.id, messageId));
  return m ?? null;
}

/** Idempotent: suppress the address, record the event, and skip every unsent message to it. */
export async function unsubscribe(token: string, method: "link" | "one_click", meta: { ip?: string | null; userAgent?: string | null }) {
  const m = await resolveUnsubscribeToken(token);
  if (!m) return null;
  await db.transaction(async (tx) => {
    await tx
      .insert(suppressions)
      .values({ kind: "email", value: m.email, reason: "unsubscribed", note: `Unsubscribed via ${method === "one_click" ? "one-click header" : "email link"}` })
      .onConflictDoNothing();
    await tx.insert(unsubscribeRecords).values({ email: m.email, messageId: m.id, campaignId: m.campaignId, method, ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null });
    await skipSuppressedMessages(tx);
    await audit({ action: "contact.unsubscribed", entityType: "message", entityId: m.id, metadata: { email: m.email, method } }, tx);
  });
  return m;
}
