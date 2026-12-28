import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { audit } from "@/server/audit";
import { encryptSecret, verifySignedValue } from "@/server/crypto";
import { db } from "@/server/db";
import { sendingAccounts } from "@/server/db/schema";
import { getCurrentUser } from "@/server/auth/session";
import { env } from "@/server/env";
import { logger } from "@/server/logger";

import { exchangeAuthCode, OAUTH_STATE_COOKIE } from "@/server/sending/providers/gmail";

function back(params: Record<string, string>) {
  return NextResponse.redirect(new URL(`/accounts?${new URLSearchParams(params)}`, env().APP_URL));
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const jar = await cookies();
  const stored = jar.get(OAUTH_STATE_COOKIE)?.value;
  jar.delete({ name: OAUTH_STATE_COOKIE, path: "/api/google" });

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env().APP_URL));

  const oauthError = url.searchParams.get("error");
  if (oauthError) return back({ error: oauthError === "access_denied" ? "access_denied" : "oauth_error" });

  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const verified = stored ? verifySignedValue("oauth", stored) : null;
  const [nonce, userId] = verified?.split(":") ?? [];
  const sameNonce = nonce && state.length === nonce.length && timingSafeEqual(Buffer.from(state), Buffer.from(nonce));
  if (!code || !sameNonce || userId !== user.id) return back({ error: "invalid_state" });

  try {
    const result = await exchangeAuthCode(code);
    if (!result.refreshToken) return back({ error: "no_refresh_token" });
    const values = {
      displayName: result.name,
      status: "active" as const,
      authMethod: "oauth" as const,
      encryptedAppPassword: null,
      encryptedRefreshToken: encryptSecret(result.refreshToken),
      encryptedAccessToken: encryptSecret(result.accessToken),
      accessTokenExpiresAt: result.expiresAt,
      scopes: result.scopes,
      lastError: null,
      lastTestAt: null,
      lastTestError: null,
      rateLimitedUntil: null,
      connectedBy: user.id,
      updatedAt: new Date(),
    };
    const [account] = await db
      .insert(sendingAccounts)
      .values({ provider: "gmail", email: result.email, ...values })
      .onConflictDoUpdate({
        target: [sendingAccounts.provider, sendingAccounts.email],
        // Keep the user's chosen display name and limits when reconnecting.
        set: { ...values, displayName: undefined },
      })
      .returning({ id: sendingAccounts.id, email: sendingAccounts.email });
    await audit({ userId: user.id, action: "account.connected", entityType: "sending_account", entityId: account.id, metadata: { email: account.email, provider: "gmail" } });
    return back({ connected: account.email });
  } catch (err) {
    logger.error("google oauth callback failed", { err });
    return back({ error: "exchange_failed", detail: err instanceof Error ? err.message.slice(0, 200) : "unknown" });
  }
}
