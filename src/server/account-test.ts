import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { ActionResult } from "@/lib/action-result";
import { db } from "./db";
import { sendingAccounts } from "./db/schema";
import { buildMime } from "./sending/mime";
import { getProvider, SendError } from "./sending/providers";

export const TEST_COOLDOWN_MS = 30_000;

/**
 * Send one labelled test message from a real mailbox (Gmail or SMTP) to `toEmail` and record the outcome on the
 * account (last_test_at / last_test_error). Not a campaign message: no lead, no queue, no
 * generated_messages row. The caller must have authenticated the user and chosen the recipient.
 */
export async function runAccountTestSend(accountId: string, toEmail: string, now = new Date()): Promise<ActionResult> {
  const [account] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, accountId));
  if (!account) return { ok: false, error: "Account not found" };
  if (account.provider === "test") return { ok: false, error: "Local test accounts do not deliver real mail, so there is nothing to test." };
  if (account.status === "disconnected") return { ok: false, error: "Reconnect this account first." };
  if (account.lastTestAt && now.getTime() - account.lastTestAt.getTime() < TEST_COOLDOWN_MS) {
    return { ok: false, error: "A test email was just sent. Wait a few seconds before sending another." };
  }

  const messageId = randomUUID();
  const built = buildMime({
    messageId,
    from: { email: account.email, name: account.displayName },
    to: toEmail,
    subject: "Email Engine test: this mailbox can send",
    body: `This is a test message from Email Engine.\n\nIt was sent from ${account.email} because ${toEmail} clicked “Send test email” on the Sending Accounts page. No lead or campaign is involved, and nothing was queued.\n\nIf you can read this, the account is connected and the mail server accepted a message from it. Check whether it arrived in the inbox or in spam: that is how your real emails will land too.`,
    footer: null,
    unsubscribePostUrl: null,
  });

  try {
    await getProvider(account.provider).send(account, built.raw, { messageId, to: toEmail });
  } catch (raw) {
    const err = raw instanceof SendError ? raw : new SendError("transient", "provider_error", raw instanceof Error ? raw.message : "Unknown error");
    await db
      .update(sendingAccounts)
      .set({
        lastTestAt: new Date(),
        lastTestError: err.message.slice(0, 300),
        updatedAt: new Date(),
        // Same rule as a real send: credentials Google refuses mean the account needs reconnecting.
        ...(err.kind === "auth" ? { status: "reauth_required" as const, lastError: err.message } : {}),
      })
      .where(eq(sendingAccounts.id, account.id));
    return { ok: false, error: err.kind === "unknown_outcome" ? err.message : `Test email failed: ${err.message}` };
  }

  await db.update(sendingAccounts).set({ lastTestAt: new Date(), lastTestError: null, updatedAt: new Date() }).where(eq(sendingAccounts.id, account.id));
  return { ok: true, message: `The mail server accepted a test email to ${toEmail}. Open that inbox, and check spam, to see how it lands.` };
}
