"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { isValidEmail, normalizeEmail } from "@/lib/email";
import { audit } from "@/server/audit";
import { requireUser } from "@/server/auth/session";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { db } from "@/server/db";
import { generatedMessages, sendingAccounts, sendingJobs } from "@/server/db/schema";
import { env } from "@/server/env";
import { runAccountTestSend } from "@/server/account-test";
import { revokeGoogleToken } from "@/server/sending/providers/gmail";
import { isValidAppPassword, normalizeAppPassword, verifyAppPassword } from "@/server/sending/providers/gmail-smtp";
import { SMTP_PORTS, validateSmtpHost, verifySmtpLogin } from "@/server/sending/providers/smtp";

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
  return { ok: true, message: "Test account added. Emails sent from it are practice only and never delivered." };
}

const appPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter the Gmail address you want to send from."),
  appPassword: z.string().refine(isValidAppPassword, "An app password is 16 letters. Google shows it as four groups of four; paste it as shown."),
  displayName: z.string().trim().max(100).optional().default(""),
});

/**
 * Connect (or reconnect) a Gmail / Google Workspace mailbox with an app password instead of OAuth.
 * The login is checked against Gmail before anything is stored; the password is encrypted at rest
 * and never returned to the browser.
 */
export async function connectGmailWithAppPassword(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = appPasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { email, displayName } = parsed.data;
  const password = normalizeAppPassword(parsed.data.appPassword);

  const check = await verifyAppPassword(email, password);
  if (!check.ok) return { ok: false, error: check.error };

  const [existing] = await db
    .select()
    .from(sendingAccounts)
    .where(and(eq(sendingAccounts.provider, "gmail"), eq(sendingAccounts.email, email)));
  // Switching an OAuth account to an app password: drop the Google grant so nothing stale lingers.
  if (existing?.encryptedRefreshToken) await revokeGoogleToken(decryptSecret(existing.encryptedRefreshToken));

  const values = {
    status: "active" as const,
    authMethod: "app_password" as const,
    encryptedAppPassword: encryptSecret(password),
    encryptedRefreshToken: null,
    encryptedAccessToken: null,
    accessTokenExpiresAt: null,
    scopes: null,
    lastError: null,
    lastTestAt: null,
    lastTestError: null,
    rateLimitedUntil: null,
    connectedBy: user.id,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(sendingAccounts)
    .values({ provider: "gmail", email, displayName, ...values })
    .onConflictDoUpdate({
      target: [sendingAccounts.provider, sendingAccounts.email],
      // Keep the chosen limits; only overwrite the name if a new one was typed.
      set: { ...values, ...(displayName ? { displayName } : {}) },
    })
    .returning({ id: sendingAccounts.id });
  await audit({ userId: user.id, action: "account.connected", entityType: "sending_account", entityId: row.id, metadata: { email, provider: "gmail", method: "app_password" } });
  revalidatePath("/accounts");
  return { ok: true, message: `${email} connected. The app password is encrypted and never shown again.` };
}

const smtpSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter the address you want to send from."),
  host: z.string().trim().min(1, "Enter your provider's SMTP server name."),
  port: z.coerce.number().int().refine((n) => (SMTP_PORTS as readonly number[]).includes(n), "Use port 465 or 587 (2525 is accepted too)."),
  username: z.string().trim().max(200).optional().default(""),
  password: z.string().min(1, "Enter the mailbox password.").max(512),
  displayName: z.string().trim().max(100).optional().default(""),
});

/**
 * Connect (or reconnect) any mailbox that offers authenticated SMTP, such as an address on your own
 * domain. The login is checked against the server before anything is stored. The password is
 * encrypted at rest and never returned to the browser or written to a log.
 */
export async function connectSmtpAccount(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = smtpSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { email, displayName, port } = parsed.data;
  const hostCheck = validateSmtpHost(parsed.data.host);
  if (!hostCheck.ok) return { ok: false, error: hostCheck.error };
  const host = hostCheck.host;
  // Left blank, the login name is the address itself, which is what most providers expect.
  const username = parsed.data.username || email;
  const password = parsed.data.password;

  const check = await verifySmtpLogin({ host, port, username }, password);
  if (!check.ok) return { ok: false, error: check.error };

  const values = {
    status: "active" as const,
    authMethod: "password" as const,
    encryptedAppPassword: encryptSecret(password),
    smtpHost: host,
    smtpPort: port,
    smtpUsername: username === email ? null : username,
    encryptedRefreshToken: null,
    encryptedAccessToken: null,
    accessTokenExpiresAt: null,
    scopes: null,
    lastError: null,
    lastTestAt: null,
    lastTestError: null,
    rateLimitedUntil: null,
    connectedBy: user.id,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(sendingAccounts)
    .values({ provider: "smtp", email, displayName, ...values })
    .onConflictDoUpdate({
      target: [sendingAccounts.provider, sendingAccounts.email],
      set: { ...values, ...(displayName ? { displayName } : {}) },
    })
    .returning({ id: sendingAccounts.id });
  await audit({ userId: user.id, action: "account.connected", entityType: "sending_account", entityId: row.id, metadata: { email, provider: "smtp", method: "password", host, port } });
  revalidatePath("/accounts");
  return { ok: true, message: `${email} connected through ${host}. The password is encrypted and never shown again. Send a test email to confirm it can deliver.` };
}

const updateSchema = z.object({
  displayName: z.string().trim().max(100),
  dailyLimit: z.coerce.number().int().min(1, "Daily limit must be at least 1").max(2000, "The daily limit cannot be above 2,000"),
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
    .set({ status: "disconnected", encryptedRefreshToken: null, encryptedAppPassword: null, encryptedAccessToken: null, accessTokenExpiresAt: null, lastTestAt: null, lastTestError: null, updatedAt: new Date() })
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
  if (account.provider !== "test" && !account.encryptedRefreshToken && !account.encryptedAppPassword) return { ok: false, error: "Reconnect this account first." };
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
  if (account.provider !== "test" && account.status !== "disconnected") return { ok: false, error: "Disconnect the account before removing it." };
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

/**
 * Send one clearly labelled message from this account to the signed-in user's own address, so
 * "ready to send" is proven rather than assumed. It is not a campaign message: no lead is
 * contacted, nothing enters the queue, and it only happens when someone clicks the button.
 */
export async function sendTestEmail(accountId: string): Promise<ActionResult> {
  const user = await requireUser();
  const result = await runAccountTestSend(id.parse(accountId), user.email);
  await audit({ userId: user.id, action: "account.test_sent", entityType: "sending_account", entityId: accountId, metadata: { ok: result.ok } });
  revalidatePath("/accounts");
  return result;
}
