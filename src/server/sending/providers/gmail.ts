import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../../crypto";
import { db } from "../../db";
import { sendingAccounts, type SendingAccount } from "../../db/schema";
import { env } from "../../env";
import { sendViaSmtp } from "./gmail-smtp";
import { SendError, type EmailProvider, type SendResult } from "./types";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

/** Minimal scopes: send-only Gmail access, plus the address of the connected mailbox. */
export const OAUTH_STATE_COOKIE = "ee_oauth_state";

export const GMAIL_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.send"];

export function gmailRedirectUri(): string {
  return `${env().APP_URL.replace(/\/$/, "")}/api/google/callback`;
}

export function buildGoogleAuthUrl(state: string, loginHint?: string): string {
  const params = new URLSearchParams({
    client_id: env().GOOGLE_CLIENT_ID,
    redirect_uri: gmailRedirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });
  if (loginHint) params.set("login_hint", loginHint);
  return `${AUTH_URL}?${params}`;
}

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  token_type: string;
};

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env().GOOGLE_CLIENT_ID,
        client_secret: env().GOOGLE_CLIENT_SECRET,
        ...body,
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    // Token calls are idempotent: always safe to retry.
    throw new SendError("transient", "token_network_error", `Could not reach Google: ${(err as Error).message}`);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) {
    if (json.error === "invalid_grant") {
      throw new SendError("auth", "invalid_grant", "Google access was revoked or has expired. Reconnect the account.");
    }
    if (json.error === "invalid_client" || json.error === "unauthorized_client") {
      throw new SendError("auth", json.error, "Google rejected the OAuth client credentials (check GOOGLE_CLIENT_ID/SECRET).");
    }
    if (res.status >= 500) throw new SendError("transient", `token_${res.status}`, "Google token service error");
    throw new SendError("auth", json.error ?? `token_${res.status}`, json.error_description ?? "Token request failed");
  }
  return json as unknown as TokenResponse;
}

export async function exchangeAuthCode(code: string) {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: gmailRedirectUri() });
  if (!t.id_token) throw new Error("Google did not return an id_token");
  // The id_token came straight from Google's token endpoint over TLS, so its claims can be read
  // without signature verification (per Google's OpenID Connect docs).
  const claims = JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url").toString("utf8")) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (!claims.email || claims.email_verified === false) throw new Error("Google account has no verified email address");
  const granted = (t.scope ?? "").split(" ");
  if (!granted.includes("https://www.googleapis.com/auth/gmail.send")) {
    throw new Error("The Gmail send permission was not granted. Tick the Gmail checkbox on Google's consent screen.");
  }
  return {
    email: claims.email.toLowerCase(),
    name: claims.name ?? "",
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresAt: new Date(Date.now() + t.expires_in * 1000),
    scopes: t.scope ?? "",
  };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  try {
    await fetch(REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Best effort: local tokens are wiped regardless.
  }
}

async function accessTokenFor(account: SendingAccount, forceRefresh = false): Promise<string> {
  if (
    !forceRefresh &&
    account.encryptedAccessToken &&
    account.accessTokenExpiresAt &&
    account.accessTokenExpiresAt.getTime() > Date.now() + 60_000
  ) {
    return decryptSecret(account.encryptedAccessToken);
  }
  if (!account.encryptedRefreshToken) {
    throw new SendError("auth", "no_refresh_token", "No stored Google credentials. Reconnect the account.");
  }
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: decryptSecret(account.encryptedRefreshToken) });
  const expiresAt = new Date(Date.now() + t.expires_in * 1000);
  await db
    .update(sendingAccounts)
    .set({ encryptedAccessToken: encryptSecret(t.access_token), accessTokenExpiresAt: expiresAt, updatedAt: new Date() })
    .where(eq(sendingAccounts.id, account.id));
  account.encryptedAccessToken = encryptSecret(t.access_token);
  account.accessTokenExpiresAt = expiresAt;
  return t.access_token;
}

const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

/** Network failure → transient only when we know the request never reached Google. */
export function classifyNetworkError(err: unknown): SendError {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  const code = e.cause?.code ?? "";
  if (NEVER_CONNECTED.has(code)) {
    return new SendError("transient", `network_${code}`, `Could not connect to Gmail (${code})`);
  }
  return new SendError(
    "unknown_outcome",
    e.name === "TimeoutError" ? "timeout" : `network_${code || "error"}`,
    "The connection to Gmail failed after the message was sent to Google; it may or may not have been delivered. Check the Sent folder before re-approving.",
  );
}

/** Map a Gmail API error response to a SendError. Exported for tests. */
export function classifyGmailResponse(status: number, body: unknown, retryAfterHeader?: string | null, now = new Date()): SendError {
  const err = (body as { error?: { message?: string; errors?: { reason?: string }[] } })?.error;
  const message = err?.message ?? `Gmail API error ${status}`;
  const reasons = (err?.errors ?? []).map((e) => e.reason ?? "");
  const reason = reasons[0] || `http_${status}`;
  const lower = message.toLowerCase();

  const dailyQuota =
    reasons.includes("dailyLimitExceeded") || reasons.includes("quotaExceeded") || /sending limit|daily.*limit|limit.*per day/.test(lower);
  if (dailyQuota) {
    return new SendError("rate_limited", reason, message, new Date(now.getTime() + 24 * 3600_000));
  }
  if (status === 429 || reasons.some((r) => r === "rateLimitExceeded" || r === "userRateLimitExceeded")) {
    const seconds = Number(retryAfterHeader);
    const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 15 * 60_000;
    return new SendError("rate_limited", reason, message, new Date(now.getTime() + wait));
  }
  if (status === 401 || reasons.includes("authError") || reasons.includes("insufficientPermissions")) {
    return new SendError("auth", reason, message);
  }
  if (status >= 500) return new SendError("transient", reason, message);
  if (status === 403 && /suspend|disabled|not enabled|has not been used/i.test(message)) {
    return new SendError("auth", reason, message);
  }
  return new SendError("permanent", reason, message);
}

export const gmailProvider: EmailProvider = {
  kind: "gmail",
  async send(account, raw, meta): Promise<SendResult> {
    if (account.authMethod === "app_password") return sendViaSmtp(account, raw, meta);
    const attempt = async (token: string) => {
      try {
        return await fetch(SEND_URL, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ raw: Buffer.from(raw, "utf8").toString("base64url") }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (err) {
        throw classifyNetworkError(err);
      }
    };

    let res = await attempt(await accessTokenFor(account));
    if (res.status === 401) {
      // Access token rejected before anything was sent: refresh once and retry.
      res = await attempt(await accessTokenFor(account, true));
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string; threadId?: string };
    if (res.ok && json.id) return { providerMessageId: json.id, providerThreadId: json.threadId, simulated: false };
    if (res.ok) throw new SendError("unknown_outcome", "no_message_id", "Gmail accepted the request but returned no message id");
    throw classifyGmailResponse(res.status, json, res.headers.get("retry-after"));
  },
};
