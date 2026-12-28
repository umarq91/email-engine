import nodemailer from "nodemailer";
import { decryptSecret } from "../../crypto";
import type { SendingAccount } from "../../db/schema";
import { SendError, type SendResult } from "./types";

/**
 * Gmail over SMTP with an app password. Same mailbox, same Gmail limits as the OAuth path, but
 * connecting needs only the address and a 16-character app password: no Google Cloud project.
 * The password is decrypted per send, held in memory for the length of one connection, and never
 * logged or returned to the browser.
 */
export type SmtpTarget = { host: string; port: number; secure: boolean; ignoreTLS?: boolean };

const GMAIL_SMTP: SmtpTarget = { host: "smtp.gmail.com", port: 465, secure: true };
let target: SmtpTarget = GMAIL_SMTP;

/** Tests only: point the provider at a local SMTP server. Pass null to restore Gmail. */
export function setSmtpTargetForTests(t: SmtpTarget | null) {
  target = t ?? GMAIL_SMTP;
}

/** Google shows app passwords as "abcd efgh ijkl mnop"; accept it pasted either way. */
export function normalizeAppPassword(input: string): string {
  return input.replace(/\s+/g, "");
}

/** App passwords are always 16 lowercase letters. */
export function isValidAppPassword(input: string): boolean {
  return /^[a-z]{16}$/i.test(normalizeAppPassword(input));
}

function transportFor(email: string, password: string) {
  return nodemailer.createTransport({
    ...target,
    auth: { user: email, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 45_000,
    // One message per connection: sends are minutes apart, so pooling would only hold idle sockets.
    pool: false,
    logger: false,
    debug: false,
  });
}

type SmtpErrorLike = { code?: string; command?: string; responseCode?: number; response?: string; message?: string };

/** Commands that run before the message body is transmitted: failing here means nothing was sent. */
const BEFORE_DATA = /^(CONN|EHLO|HELO|STARTTLS|AUTH|MAIL FROM|RCPT TO)/;

/** Map an SMTP/nodemailer error to a SendError. Exported for tests. */
export function classifySmtpError(err: unknown, now = new Date()): SendError {
  const e = (err ?? {}) as SmtpErrorLike;
  const code = e.responseCode ?? 0;
  const text = `${e.response ?? ""} ${e.message ?? ""}`.toLowerCase();

  if (e.code === "EAUTH" || code === 535 || code === 534 || code === 530) {
    return new SendError(
      "auth",
      "smtp_auth_failed",
      "The mail server rejected the saved login. The password may have been revoked or changed (for Google, 2-Step Verification may have been turned off). Create a new one and reconnect the account.",
    );
  }
  if (/daily user sending|sending limit|sending quota|5\.4\.5/.test(text)) {
    return new SendError("rate_limited", "smtp_daily_limit", "This mailbox’s daily sending limit was reached.", new Date(now.getTime() + 24 * 3600_000));
  }
  if (code >= 400 && code < 500 && (code === 454 || code === 421 || /4\.7\.\d|too many|try again later/.test(text))) {
    return new SendError("rate_limited", `smtp_${code}`, "The mail server asked this mailbox to slow down. Sending resumes automatically.", new Date(now.getTime() + 30 * 60_000));
  }
  if (e.code === "EENVELOPE" || (code >= 500 && code < 600)) {
    return new SendError("permanent", `smtp_${code || "rejected"}`, (e.response ?? e.message ?? "Gmail rejected the message").slice(0, 300));
  }
  if (code >= 400 && code < 500) {
    return new SendError("transient", `smtp_${code}`, (e.response ?? e.message ?? "Temporary Gmail error").slice(0, 300));
  }

  // Network-level failure, no SMTP reply. Safe to retry only if we never got as far as DATA.
  const cmd = e.command ?? "";
  if (BEFORE_DATA.test(cmd) || e.code === "EDNS" || e.code === "ECONNECTION" || e.code === "ECONNREFUSED") {
    return new SendError("transient", `smtp_${e.code ?? "network"}`, `Could not reach Gmail (${e.code ?? "network error"}).`);
  }
  return new SendError(
    "unknown_outcome",
    `smtp_${e.code ?? "error"}`,
    "The connection to Gmail failed while the message was being sent; it may or may not have been delivered. Check the Sent folder before re-approving.",
  );
}

/** The first line of Google's reply, tidied, with the password scrubbed in case it is ever echoed. */
function googleSays(e: SmtpErrorLike, password: string): string | null {
  const first = (e.response ?? "").split("\n")[0] ?? "";
  const clean = first
    .replace(/^(\d{3})-/, "$1 ")
    .replace(/\s*For more information, go to\s*$/i, "")
    .replace(/\s*-\s*gsmtp\s*$/i, "")
    .trim();
  if (!clean) return null;
  const scrubbed = password ? clean.split(password).join("…") : clean;
  return scrubbed.slice(0, 160);
}

const PERSONAL_DOMAINS = /@(gmail|googlemail)\.com$/i;

/**
 * Turn a Google login refusal into the most likely cause. Google answers with different enhanced
 * codes for different problems, so the code points at what to fix. Exported for tests.
 */
export function describeAuthFailure(email: string, err: unknown, password = ""): string {
  const e = (err ?? {}) as SmtpErrorLike;
  const text = `${e.response ?? ""} ${e.message ?? ""}`;
  const says = googleSays(e, password);
  const tail = says ? ` Google said: ${says}` : "";
  const custom = !PERSONAL_DOMAINS.test(email);

  if (/5\.7\.14|web ?login|log in via your web browser/i.test(text)) {
    return `Google wants you to approve this sign-in in a browser first. Sign in to ${email} at mail.google.com, then try again.${tail}`;
  }
  if (/5\.7\.9|application-specific password required/i.test(text)) {
    return `Google says an app password is required, so it did not accept the password it received. Make sure 2-Step Verification is on for ${email}, create an app password at myaccount.google.com/apppasswords, and paste that 16-letter code, not your normal password.${tail}`;
  }
  if (/5\.7\.8|username and password not accepted|badcredentials/i.test(text)) {
    const common = `Google does not recognise this address and app password together. Usual causes: the app password was created while signed in to a different Google account, it was deleted or replaced, or the address is mistyped.`;
    const workspace = custom
      ? ` ${email} is not a gmail.com address. It only works if it is a Google Workspace mailbox, and a Workspace admin can switch app passwords off (Admin console > Security > Authentication > 2-Step Verification, and allow app passwords). Accounts that use security-key-only sign-in or Advanced Protection cannot create app passwords at all.`
      : " Accounts on Advanced Protection or with security-key-only sign-in cannot use app passwords.";
    return `${common}${workspace}${tail}`;
  }
  return `Google rejected that address and app password. Check that 2-Step Verification is on, the app password was created for ${email}, and it was pasted in full.${tail}`;
}

/** Real login check used when connecting. Returns a message fit to show the user on failure. */
export async function verifyAppPassword(email: string, password: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const normalized = normalizeAppPassword(password);
  const transport = transportFor(email, normalized);
  try {
    await transport.verify();
    return { ok: true };
  } catch (err) {
    const c = classifySmtpError(err);
    if (c.kind === "auth") return { ok: false, error: describeAuthFailure(email, err, normalized) };
    if (c.kind === "rate_limited") return { ok: false, error: "Google is limiting sign-in attempts for this account. Wait a few minutes and try again." };
    return { ok: false, error: `Could not reach Gmail to check the password (${c.code}). Check your internet connection and try again.` };
  } finally {
    transport.close();
  }
}

export async function sendViaSmtp(account: SendingAccount, raw: string, meta: { messageId: string; to: string }): Promise<SendResult> {
  if (!account.encryptedAppPassword) {
    throw new SendError("auth", "no_app_password", "No stored app password. Reconnect the account.");
  }
  const transport = transportFor(account.email, decryptSecret(account.encryptedAppPassword));
  try {
    const info = await transport.sendMail({ envelope: { from: account.email, to: [meta.to] }, raw });
    if (!info.accepted?.length) {
      throw new SendError("permanent", "smtp_not_accepted", "Gmail did not accept the recipient address.");
    }
    return { providerMessageId: info.messageId || `smtp-${meta.messageId}`, simulated: false };
  } catch (err) {
    if (err instanceof SendError) throw err;
    throw classifySmtpError(err);
  } finally {
    transport.close();
  }
}
