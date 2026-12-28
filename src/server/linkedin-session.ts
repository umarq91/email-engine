import "server-only";
import { and, eq, ne } from "drizzle-orm";
import { CookieParseError, parseCookieJson, type StoredCookie } from "@/lib/linkedin-cookies";
import { LinkedInError } from "@/lib/linkedin";
import { audit } from "./audit";
import { decryptSecret, encryptSecret } from "./crypto";
import { db } from "./db";
import { linkedinSessions } from "./db/schema";
import { diagnose, LinkedInClientError, listThreads, whoAmI } from "./linkedin-client";

export type AccessLevel = "private" | "full";
export type SessionStatus = {
  status: "active" | "expired" | "revoked" | "cooling_down";
  accessLevel: AccessLevel;
  verified: boolean;
  memberName: string | null;
  profileUrl: string | null;
  cookieNames: string[];
  expiresAt: string | null;
  connectedAt: string;
  lastError: string | null;
  coolingDownUntil: string | null;
};

/** Metadata only. Cookie values never leave the server. */
export async function getLinkedInSession(userId: string): Promise<SessionStatus | null> {
  const [row] = await db.select().from(linkedinSessions).where(eq(linkedinSessions.userId, userId));
  if (!row) return null;
  const expired = row.expiresAt && row.expiresAt.getTime() <= Date.now();
  const stillCooling = row.status === "cooling_down" && row.coolingDownUntil && row.coolingDownUntil.getTime() > Date.now();
  return {
    status: stillCooling ? "cooling_down" : row.status === "active" && expired ? "expired" : row.status === "cooling_down" ? "active" : row.status,
    accessLevel: row.accessLevel, verified: Boolean(row.memberId && row.verifiedAt),
    memberName: row.memberName,
    profileUrl: row.publicIdentifier ? `https://www.linkedin.com/in/${row.publicIdentifier}` : null,
    cookieNames: row.cookieNames,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    connectedAt: row.updatedAt.toISOString(),
    lastError: row.lastError,
    coolingDownUntil: stillCooling ? row.coolingDownUntil!.toISOString() : null,
  };
}

/** Asks LinkedIn who owns the cookies. Only a definite rejection is an error; anything else just leaves it unconfirmed. */
async function tryWhoAmI(cookies: StoredCookie[], userAgent: string | null, userId?: string) {
  try {
    return await whoAmI(cookies, userAgent ?? undefined);
  } catch (error) {
    if (userId) await recordFailure(userId, error);
    if (error instanceof LinkedInClientError && error.kind === "auth") throw new LinkedInError(error.message);
    if (error instanceof LinkedInClientError && error.kind === "blocked") throw new LinkedInError(coolingDownMessage(error));
    return null;
  }
}

export function coolingDownMessage(error: LinkedInClientError) {
  const mins = Math.max(1, Math.round((error.retryAfterMs ?? 60_000) / 60_000));
  return `LinkedIn is temporarily limiting this session. It will resume on its own in about ${mins} minute${mins === 1 ? "" : "s"}.`;
}

/** Records what LinkedIn actually said, and cools the session down on a block rather than marking it dead. */
async function recordFailure(userId: string, error: unknown) {
  const lastError = diagnose(error);
  if (error instanceof LinkedInClientError && error.kind === "blocked") {
    await db.update(linkedinSessions).set({
      status: "cooling_down", lastError, updatedAt: new Date(),
      coolingDownUntil: new Date(Date.now() + (error.retryAfterMs ?? 15 * 60_000)),
    }).where(eq(linkedinSessions.userId, userId));
    await audit({ userId, action: "linkedin.session_cooling_down", entityType: "linkedin_session", entityId: userId, metadata: { reason: lastError } });
  } else {
    await db.update(linkedinSessions).set({ lastError, updatedAt: new Date() }).where(eq(linkedinSessions.userId, userId));
  }
}

async function memberTakenByAnother(userId: string, memberId: string) {
  const [taken] = await db.select({ userId: linkedinSessions.userId }).from(linkedinSessions)
    .where(and(eq(linkedinSessions.memberId, memberId), ne(linkedinSessions.userId, userId)));
  return Boolean(taken);
}

/**
 * Stores the pasted cookies encrypted. A cookie LinkedIn flatly rejects is refused. When LinkedIn confirms who
 * owns it, the identity is saved; a LinkedIn member already attached to another platform user is refused. The
 * user agent is captured once here and reused for every later call, so the request shape never shifts mid-session.
 */
export async function connectLinkedInSession(userId: string, json: string, userAgent?: string): Promise<{ verified: boolean }> {
  let parsed;
  try {
    parsed = parseCookieJson(json);
  } catch (error) {
    if (error instanceof CookieParseError) throw new LinkedInError(error.message);
    throw error;
  }
  const ua = userAgent?.trim().slice(0, 300) || null;
  const member = await tryWhoAmI(parsed.cookies, ua, userId);
  if (member && (await memberTakenByAnother(userId, member.memberId)))
    throw new LinkedInError("This LinkedIn account is already connected to another user of this platform.");

  const [existing] = await db.select({ memberId: linkedinSessions.memberId }).from(linkedinSessions).where(eq(linkedinSessions.userId, userId));
  const values = {
    cookiesEncrypted: encryptSecret(JSON.stringify(parsed.cookies)), cookieNames: parsed.cookies.map((c) => c.name),
    expiresAt: parsed.expiresAt, status: "active" as const, lastError: null, coolingDownUntil: null, userAgent: ua,
    memberId: member?.memberId ?? null, publicIdentifier: member?.publicIdentifier ?? null, memberName: member?.name ?? null,
    verifiedAt: member ? new Date() : null, updatedAt: new Date(),
    // A different LinkedIn account starts private again.
    ...(existing?.memberId && existing.memberId !== member?.memberId ? { accessLevel: "private" as const } : {}),
  };
  await db.insert(linkedinSessions).values({ userId, ...values })
    .onConflictDoUpdate({ target: linkedinSessions.userId, set: values });
  // Never log or audit cookie values.
  await audit({ userId, action: "linkedin.session_connected", entityType: "linkedin_session", entityId: userId,
    metadata: { member: member?.publicIdentifier ?? null, cookies: values.cookieNames, expiresAt: parsed.expiresAt?.toISOString() ?? null } });
  return { verified: Boolean(member) };
}

export async function disconnectLinkedInSession(userId: string): Promise<void> {
  const deleted = await db.delete(linkedinSessions).where(eq(linkedinSessions.userId, userId)).returning({ id: linkedinSessions.id });
  if (deleted.length) await audit({ userId, action: "linkedin.session_disconnected", entityType: "linkedin_session", entityId: userId });
}

/**
 * The only way to get usable cookies. Re-asks LinkedIn who owns them and refuses unless it is the member this
 * user verified, so a swapped or hijacked session can never act as someone else. Requires full access.
 */
export async function authorizedFullSession(userId: string) {
  return openVerifiedSession(userId, true);
}

// LinkedIn's own anti-automation defenses treat two live checks seconds apart as suspicious. A recent,
// successful check is trusted instead of repeating it — this doubles as the "warmup" the first call of a
// burst needs, since by the time a second action follows, identity is already confirmed and cached.
const RECHECK_COOLDOWN_MS = 10 * 60_000;

async function openVerifiedSession(userId: string, requireFull: boolean): Promise<{ cookies: StoredCookie[]; memberId: string; userAgent: string | null }> {
  const [row] = await db.select().from(linkedinSessions).where(eq(linkedinSessions.userId, userId));
  if (!row) throw new LinkedInError("Connect your LinkedIn session first.");
  if (requireFull && row.accessLevel !== "full") throw new LinkedInError("Your session is private. Switch to full access to use your LinkedIn inbox.");
  // While cooling down, make no network call at all — repeating it is what gets accounts noticed further.
  if (row.status === "cooling_down" && row.coolingDownUntil && row.coolingDownUntil.getTime() > Date.now()) {
    const mins = Math.max(1, Math.round((row.coolingDownUntil.getTime() - Date.now()) / 60_000));
    throw new LinkedInError(`LinkedIn is temporarily limiting this session. Try again in about ${mins} minute${mins === 1 ? "" : "s"}.`);
  }
  if (row.status === "revoked") throw new LinkedInError("This session no longer belongs to the account you connected. Paste your cookies again.");
  if (row.status !== "active" && row.status !== "cooling_down") throw new LinkedInError("This LinkedIn session has expired. Paste a fresh export.");
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) throw new LinkedInError("This LinkedIn session has expired. Paste a fresh export.");
  const cookies = JSON.parse(decryptSecret(row.cookiesEncrypted)) as StoredCookie[];
  if (row.memberId && row.verifiedAt && Date.now() - row.verifiedAt.getTime() < RECHECK_COOLDOWN_MS)
    return { cookies, memberId: row.memberId, userAgent: row.userAgent };
  let member;
  try {
    member = await whoAmI(cookies, row.userAgent ?? undefined);
  } catch (error) {
    await recordFailure(userId, error);
    if (error instanceof LinkedInClientError && error.kind === "auth") {
      await db.update(linkedinSessions).set({ status: "expired" }).where(eq(linkedinSessions.userId, userId));
    }
    if (error instanceof LinkedInClientError && error.kind === "blocked") throw new LinkedInError(coolingDownMessage(error));
    if (error instanceof LinkedInClientError) throw new LinkedInError(error.message);
    throw error;
  }
  await db.update(linkedinSessions).set({ verifiedAt: new Date(), status: "active", coolingDownUntil: null }).where(eq(linkedinSessions.userId, userId));
  if (row.memberId && member.memberId !== row.memberId) {
    await db.update(linkedinSessions).set({ status: "revoked", lastError: "Session belongs to a different LinkedIn account", updatedAt: new Date() }).where(eq(linkedinSessions.userId, userId));
    await audit({ userId, action: "linkedin.session_mismatch", entityType: "linkedin_session", entityId: userId });
    throw new LinkedInError("This session no longer belongs to the account you connected. It has been disabled.");
  }
  if (!row.memberId) {
    if (await memberTakenByAnother(userId, member.memberId)) throw new LinkedInError("This LinkedIn account is already connected to another user of this platform.");
    await db.update(linkedinSessions).set({ memberId: member.memberId, publicIdentifier: member.publicIdentifier, memberName: member.name })
      .where(eq(linkedinSessions.userId, userId));
  }
  return { cookies, memberId: row.memberId ?? member.memberId, userAgent: row.userAgent };
}

/**
 * Full access means reading the messaging endpoint, not just identity — and identity (`/me`) is the wrong thing
 * to trust for that. `/me` is a near-universal, lightly-guarded endpoint: it very rarely refuses a live cookie,
 * so its success says nothing about whether LinkedIn will actually serve this session's inbox. Switching to full
 * access makes one real messaging call up front so a refusal (a 403, a block, a changed response shape) is
 * reported right here, against the setting that caused it, instead of surfacing later and unexplained on sync.
 */
async function verifyMessagingAccess(userId: string): Promise<void> {
  const { cookies, memberId, userAgent } = await openVerifiedSession(userId, false);
  try {
    await listThreads(cookies, memberId, userAgent ?? undefined);
  } catch (error) {
    await recordFailure(userId, error);
    if (error instanceof LinkedInClientError && error.kind === "blocked") throw new LinkedInError(coolingDownMessage(error));
    if (error instanceof LinkedInClientError)
      throw new LinkedInError(`Full access needs your LinkedIn inbox, and LinkedIn refused that request: ${error.message}`);
    throw error;
  }
}

/** Changing to full access is allowed only for a session LinkedIn has just confirmed belongs to the connected member,
 * and only once a real messaging call to that session has actually succeeded. */
export async function setAccessLevel(userId: string, level: AccessLevel): Promise<void> {
  if (level === "full") await verifyMessagingAccess(userId);
  const updated = await db.update(linkedinSessions).set({ accessLevel: level, updatedAt: new Date() })
    .where(eq(linkedinSessions.userId, userId)).returning({ id: linkedinSessions.id });
  if (!updated.length) throw new LinkedInError("Connect your LinkedIn session first.");
  await audit({ userId, action: "linkedin.access_level", entityType: "linkedin_session", entityId: userId, metadata: { level } });
}
