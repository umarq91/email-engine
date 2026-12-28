import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { decryptSecret } from "../../crypto";
import type { SendingAccount } from "../../db/schema";
import { classifySmtpError } from "./gmail-smtp";
import { SendError, type EmailProvider, type SendResult } from "./types";

/**
 * Any mailbox that offers authenticated SMTP: a custom-domain address on Zoho, Namecheap, Microsoft 365,
 * cPanel hosting and so on. Same rules as the Gmail path: the password is encrypted at rest, decrypted
 * per send, never logged or returned to the browser. TLS is always required, so the login never
 * crosses the network in the clear.
 */

/** Submission ports only. Port 25 is server-to-server mail and is blocked by most hosts, so it is not offered. */
export const SMTP_PORTS = [465, 587, 2525] as const;

export type SmtpSettings = { host: string; port: number; username: string };

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * A mail server name typed by a person. Refuses IP addresses and internal names so a pasted value
 * cannot make this server probe its own network. (DNS can still point a public name inward; this
 * app is for trusted staff, so that is accepted.)
 */
export function validateSmtpHost(input: string): { ok: true; host: string } | { ok: false; error: string } {
  const host = input.trim().toLowerCase().replace(/\.$/, "");
  if (!HOSTNAME.test(host) || /\.(local|localhost|internal|lan|home|corp)$/.test(host)) {
    return { ok: false, error: "Enter the mail server's name, such as smtp.yourprovider.com. IP addresses and internal names are not accepted." };
  }
  return { ok: true, host };
}

type TransportOptions = SMTPTransport.Options;
let testOverride: Partial<TransportOptions> | null = null;

/** Tests only: point the provider at a local plain-text SMTP server. Pass null to restore. */
export function setSmtpTransportOverrideForTests(o: Partial<TransportOptions> | null) {
  testOverride = o;
}

function transportFor(s: SmtpSettings, password: string) {
  const secure = s.port === 465;
  return nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure,
    // 587 and 2525 start in the clear and upgrade; refuse to continue if the server will not upgrade.
    requireTLS: !secure,
    tls: { minVersion: "TLSv1.2" },
    auth: { user: s.username, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 45_000,
    pool: false,
    logger: false,
    debug: false,
    ...testOverride,
  });
}

type ErrLike = { code?: string; responseCode?: number; response?: string; message?: string };

function serverSays(e: ErrLike, password: string): string {
  const first = (e.response ?? "").split("\n")[0]?.replace(/^(\d{3})-/, "$1 ").trim() ?? "";
  if (!first) return "";
  const scrubbed = password ? first.split(password).join("…") : first;
  return ` Server said: ${scrubbed.slice(0, 160)}`;
}

/** Turn a failed login or connection into the most likely cause, in plain words. Exported for tests. */
export function describeSmtpFailure(s: SmtpSettings, err: unknown, password = ""): string {
  const e = (err ?? {}) as ErrLike;
  const msg = `${e.code ?? ""} ${e.message ?? ""}`;
  const c = classifySmtpError(err);

  if (c.kind === "auth") {
    return (
      `${s.host} did not accept this login. Check the password, and that the username is right: most hosts want the full address, a few want only the part before the @. ` +
      `Some providers need an app-specific or SMTP password instead of the normal one, and Microsoft 365 admins must allow SMTP sign-in for the mailbox.` +
      serverSays(e, password)
    );
  }
  if (c.kind === "rate_limited") return "The mail server is limiting sign-in attempts for this mailbox. Wait a few minutes and try again.";
  if (/ENOTFOUND|EDNS|getaddrinfo/i.test(msg)) return `Could not find a mail server called ${s.host}. Check the spelling in your provider's SMTP settings.`;
  if (/certificate|self.signed|altnames|hostname/i.test(msg)) {
    return `${s.host} presented a certificate that does not match its name, so the connection was refused for safety. Use the exact server name your provider lists.`;
  }
  if (/ssl|tls|wrong version|STARTTLS/i.test(msg)) {
    return `Could not set up an encrypted connection on port ${s.port}. Use 465 for implicit TLS or 587 for STARTTLS, as your provider says.`;
  }
  if (/ETIMEDOUT|ECONNREFUSED|ECONNECTION|ESOCKET|ECONNRESET/i.test(msg)) {
    return `Could not connect to ${s.host} on port ${s.port}. Check the port, and note that some networks block outgoing mail ports.`;
  }
  return `Could not check this login (${c.code}).${serverSays(e, password)}`;
}

/** Real login check used when connecting. Nothing is sent. */
export async function verifySmtpLogin(s: SmtpSettings, password: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const transport = transportFor(s, password);
  try {
    await transport.verify();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describeSmtpFailure(s, err, password) };
  } finally {
    transport.close();
  }
}

export async function sendViaCustomSmtp(account: SendingAccount, raw: string, meta: { messageId: string; to: string }): Promise<SendResult> {
  if (!account.encryptedAppPassword || !account.smtpHost || !account.smtpPort) {
    throw new SendError("auth", "no_smtp_login", "No stored mail server login. Reconnect the account.");
  }
  const transport = transportFor(
    { host: account.smtpHost, port: account.smtpPort, username: account.smtpUsername || account.email },
    decryptSecret(account.encryptedAppPassword),
  );
  try {
    const info = await transport.sendMail({ envelope: { from: account.email, to: [meta.to] }, raw });
    if (!info.accepted?.length) throw new SendError("permanent", "smtp_not_accepted", "The mail server did not accept the recipient address.");
    return { providerMessageId: info.messageId || `smtp-${meta.messageId}`, simulated: false };
  } catch (err) {
    if (err instanceof SendError) throw err;
    throw classifySmtpError(err);
  } finally {
    transport.close();
  }
}

export const smtpProvider: EmailProvider = {
  kind: "smtp",
  send: sendViaCustomSmtp,
};
