import { cookies } from "next/headers";
import { connection, NextResponse } from "next/server";
import { randomToken, signValue } from "@/server/crypto";
import { apiError, requireApiUser } from "@/server/api";
import { env, googleConfigured } from "@/server/env";
import { buildGoogleAuthUrl } from "@/server/sending/providers/gmail";

import { OAUTH_STATE_COOKIE } from "@/server/sending/providers/gmail";

/** Starts the Google OAuth flow. The state nonce is bound to an httpOnly cookie (CSRF protection). */
export async function GET(req: Request) {
  await connection(); // always per-request, never prerendered
  try {
    const user = await requireApiUser();
    if (!googleConfigured()) {
      return NextResponse.redirect(new URL("/accounts?error=google_not_configured", env().APP_URL));
    }
    const nonce = randomToken(24);
    (await cookies()).set(OAUTH_STATE_COOKIE, signValue("oauth", `${nonce}:${user.id}`), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/google",
      maxAge: 600,
    });
    const hint = new URL(req.url).searchParams.get("hint") ?? undefined;
    return NextResponse.redirect(buildGoogleAuthUrl(nonce, hint && /^[^@\s]+@[^@\s]+$/.test(hint) ? hint : undefined));
  } catch (err) {
    return apiError(err);
  }
}
