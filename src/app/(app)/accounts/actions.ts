"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { isValidEmail, normalizeEmail } from "@/lib/email";
import { audit } from "@/server/audit";
import { requireUser } from "@/server/auth/session";
import { decryptSecret } from "@/server/crypto";
import { db } from "@/server/db";
import { generatedMessages, sendingAccounts, sendingJobs } from "@/server/db/schema";
import { env } from "@/server/env";
import { revokeGoogleToken } from "@/server/sending/providers/gmail";

const id = z.string().uuid();

export async function createTestAccount(input: { email: string; displayName: string }): Promise<ActionResult> {
  const user = await requireUser();
  if (!env().ENABLE_TEST_SENDING) return { ok: false, error: "Local test sending is disabled on this server." };
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) return { ok: false, error: "Enter a valid From address." };
  const [row] = await db
    .insert(sendingAccounts)
    .values({ provider: "test", email, displayName: input.displayName.trim().slice(0, 100), status: "active", dailyLimit: 500, minIntervalSeconds: 10, connectedBy: user.id })
    .onConflictDoUpdate({ target: [sendingAccounts.provider, sendingAccounts.email], set: { status: "active", updatedAt: new Date() } })
    .returning({ id: sendingAccounts.id });
  await audit({ userId: user.id, action: "account.test_created", entityType: "sending_account", entityId: row.id, metadata: { email } });
  revalidatePath("/accounts");
  return { ok: true, message: "Test account added. Messages sent through it are written to the local outbox only." };
}

const updateSchema = z.object({
  displayName: z.string().trim().max(100),
  dailyLimit: z.coerce.number().int().min(1, "Daily limit must be at least 1").max(2000, "Gmail does not allow more than 2,000 per day"),
  minIntervalSeconds: z.coerce.number().int().min(10, "Use at least 10 seconds between emails").max(86400),
});

export async function updateAccount(accountId: string, input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  await db.update(sendingAccounts).set({ ...parsed.data, updatedAt: new Date() }).where(eq(sendingAccounts.id, id.parse(accountId)));
  await audit({ userId: user.id, action: "account.updated", entityType: "sending_account", entityId: accountId, metadata: parsed.data });
  revalidatePath("/accounts");
  return { ok: true, message: "Account settings saved" };
}

/** Return anything queued on this account to `approved` so another account or a later run picks it up. */
async function releaseQueued(accountId: string) {
  const released = await db
    .update(generatedMessages)
    .set({ status: "approved", sendingAccountId: null, updatedAt: new Date() })
    .where(and(eq(generatedMessages.sendingAccountId, accountId), inArray(generatedMessages.status, ["queued"])))
    .returning({ id: generatedMessages.id });
  if (released.length) {
    await db
      .update(sendingJobs)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(inArray(sendingJobs.messageId, released.map((r) => r.id)), eq(sendingJobs.status, "queued")));
  }
}

export async function disconnectAccount(accountId: string): Promise<ActionResult> {
  const user = await requireUser();
  const [account] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, id.parse(accountId)));
  if (!account) return { ok: false, error: "Account not found" };
  if (account.provider === "gmail" && account.encryptedRefreshToken) {
    await revokeGoogleToken(decryptSecret(account.encryptedRefreshToken));
  }
  await db
    .update(sendingAccounts)
    .set({ status: "disconnected", encryptedRefreshToken: null, encryptedAccessToken: null, accessTokenExpiresAt: null, updatedAt: new Date() })
    .where(eq(sendingAccounts.id, account.id));
  await releaseQueued(account.id);
  await audit({ userId: user.id, action: "account.disconnected", entityType: "sending_account", entityId: account.id, metadata: { email: account.email } });
  revalidatePath("/accounts");
  return { ok: true, message: `${account.email} disconnected and access revoked` };
}

export async function reactivateAccount(accountId: string): Promise<ActionResult> {
  const user = await requireUser();
  const [account] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, id.parse(accountId)));
  if (!account) return { ok: false, error: "Account not found" };
  if (account.provider === "gmail" && !account.encryptedRefreshToken) return { ok: false, error: "Reconnect this Gmail account first." };
  await db
    .update(sendingAccounts)
    .set({ status: "active", rateLimitedUntil: null, lastError: null, updatedAt: new Date() })
    .where(eq(sendingAccounts.id, account.id));
  await audit({ userId: user.id, action: "account.reactivated", entityType: "sending_account", entityId: account.id });
  revalidatePath("/accounts");
  return { ok: true, message: "Account reactivated" };
}

export async function removeAccount(accountId: string): Promise<ActionResult> {
  const user = await requireUser();
  const [account] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, id.parse(accountId)));
  if (!account) return { ok: false, error: "Account not found" };
  if (account.provider === "gmail" && account.status !== "disconnected") return { ok: false, error: "Disconnect the account before removing it." };
  const inFlight = await db
    .select({ id: generatedMessages.id })
    .from(generatedMessages)
    .where(and(eq(generatedMessages.sendingAccountId, account.id), inArray(generatedMessages.status, ["sending"])))
    .limit(1);
  if (inFlight.length) return { ok: false, error: "A message is being sent from this account right now. Try again in a minute." };
  await releaseQueued(account.id);
  await db.delete(sendingAccounts).where(eq(sendingAccounts.id, account.id));
  await audit({ userId: user.id, action: "account.removed", entityType: "sending_account", entityId: account.id, metadata: { email: account.email } });
  revalidatePath("/accounts");
  return { ok: true, message: "Account removed" };
}
