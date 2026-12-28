import "server-only";
import { eq } from "drizzle-orm";
import IORedis from "ioredis";
import { cookies } from "next/headers";
import { z } from "zod";
import { audit } from "./audit";
import { SESSION_COOKIE } from "./auth/session";
import { randomToken, sha256 } from "./crypto";
import { db } from "./db";
import { linkedinIdentities } from "./db/schema";
import { env } from "./env";

export function linkedinConfigured(): boolean {
  const { APP_URL, LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET } = env();
  return Boolean(LINKEDIN_CLIENT_ID && LINKEDIN_CLIENT_SECRET && new URL(APP_URL).protocol === "https:");
}

function callbackUrl() {
  return new URL("/api/linkedin/callback", env().APP_URL).href;
}

// Bind the random state to both the user and this login. Redis GETDEL consumes
// it atomically across web instances, even if two callbacks arrive together.
async function oauthState(userId: string, state: string, action: "issue" | "consume") {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session || !/^[A-Za-z0-9_-]{43}$/.test(state)) return false;
  const key = "linkedin:state:" + sha256(`${userId}:${session}:${state}`);
  const client = new IORedis(env().REDIS_URL, {
    lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 3000, commandTimeout: 3000,
    retryStrategy: () => null, enableOfflineQueue: false,
  });
  client.on("error", () => {}); // Connection and command failures reject below.
  try {
    await client.connect();
    if (action === "consume") return (await client.getdel(key)) === "1";
    return (await client.set(key, "1", "EX", 600, "NX")) === "OK";
  } finally {
    client.disconnect();
  }
}

export async function startLinkedInLink(userId: string): Promise<URL> {
  const state = randomToken(32);
  if (!linkedinConfigured() || !(await oauthState(userId, state, "issue"))) {
    throw new Error("Cannot start LinkedIn connection.");
  }
  const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
  url.search = new URLSearchParams({
    response_type: "code", client_id: env().LINKEDIN_CLIENT_ID,
    redirect_uri: callbackUrl(), scope: "openid profile email", state,
  }).toString();
  return url;
}

const userInfo = z.object({
  sub: z.string().trim().min(1).max(255),
  name: z.string().trim().min(1).max(512),
  email: z.email().optional(),
  email_verified: z.boolean().optional(),
});

// Only trust the server-to-server UserInfo response. No client-supplied
// profile data, token claims or LinkedIn credentials are used for linking.
async function fetchProfile(code: string) {
  const { LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET } = env();
  const token = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: callbackUrl(),
      client_id: LINKEDIN_CLIENT_ID, client_secret: LINKEDIN_CLIENT_SECRET,
    }),
  });
  if (!token.ok) throw new Error("LinkedIn authorization failed.");
  const { access_token } = z.object({ access_token: z.string().min(1) }).parse(await token.json());
  const profile = await fetch("https://api.linkedin.com/v2/userinfo", {
    headers: { Authorization: `Bearer ${access_token}` },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!profile.ok) throw new Error("LinkedIn profile unavailable.");
  const info = userInfo.parse(await profile.json());
  return { subject: info.sub, name: info.name, email: info.email_verified ? info.email ?? "" : "" };
}

export async function finishLinkedInLink(userId: string, params: URLSearchParams): Promise<boolean> {
  if (!linkedinConfigured() || !(await oauthState(userId, params.get("state") ?? "", "consume"))) return false;
  const code = params.get("code");
  if (!code || params.has("error") || params.getAll("code").length !== 1 || params.getAll("state").length !== 1) return false;
  const profile = await fetchProfile(code);
  await db.insert(linkedinIdentities)
    .values({ userId, ...profile })
    .onConflictDoUpdate({ target: linkedinIdentities.userId, set: { ...profile, updatedAt: new Date() } });
  await audit({ userId, action: "linkedin.connected", entityType: "linkedin_identity", entityId: userId });
  return true;
}

export async function unlinkIdentity(userId: string): Promise<void> {
  await db.delete(linkedinIdentities).where(eq(linkedinIdentities.userId, userId));
  await audit({ userId, action: "linkedin.disconnected", entityType: "linkedin_identity", entityId: userId });
}
