import "server-only";
import { and, count, eq, gt, sql } from "drizzle-orm";
import { io } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { audit } from "../audit";
import { hashPassword, randomToken, sha256, verifyPassword } from "../crypto";
import { db } from "../db";
import { auditLogs, sessions, users, type User } from "../db/schema";

export const SESSION_COOKIE = "ee_session";
const SESSION_TTL_MS = 30 * 24 * 3600_000;
const MAX_FAILED_LOGINS = 10;
const FAILED_LOGIN_WINDOW_MS = 15 * 60_000;

export type SessionUser = Pick<User, "id" | "email" | "name" | "role">;

export async function requestMeta() {
  const h = await headers();
  return {
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
  };
}

async function setSessionCookie(token: string, expires: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

export async function createSession(userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const meta = await requestMeta();
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt, ip: meta.ip, userAgent: meta.userAgent });
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
  await setSessionCookie(token, expiresAt);
}

/** Current user for this request, or null. Memoised per request. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  // Everything after this point (including the caller's page code) runs per request, never in a
  // prerender, so reading the clock below is safe.
  await io();
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, disabledAt: users.disabledAt, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
  if (!row || row.disabledAt) return null;
  // Sliding expiry, refreshed at most once a day.
  if (row.expiresAt.getTime() - Date.now() < SESSION_TTL_MS - 24 * 3600_000) {
    await db.update(sessions).set({ expiresAt: new Date(Date.now() + SESSION_TTL_MS) }).where(eq(sessions.tokenHash, sha256(token)));
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role };
});

/** Use in every page, server action and route handler that needs a signed-in user. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireOwner(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "owner") throw new Error("Only the workspace owner can do this.");
  return user;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  jar.delete(SESSION_COOKIE);
}

export async function hasAnyUser(): Promise<boolean> {
  const [{ n }] = await db.select({ n: count() }).from(users);
  return n > 0;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

export async function login(email: string, password: string): Promise<LoginResult> {
  const normalized = email.trim().toLowerCase();
  const meta = await requestMeta();
  const [{ n: recentFailures }] = await db
    .select({ n: count() })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, "auth.login_failed"),
        eq(auditLogs.entityId, normalized),
        gt(auditLogs.createdAt, new Date(Date.now() - FAILED_LOGIN_WINDOW_MS)),
      ),
    );
  if (recentFailures >= MAX_FAILED_LOGINS) {
    return { ok: false, error: "Too many failed attempts. Try again in 15 minutes." };
  }
  const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${normalized}`);
  const valid = user && !user.disabledAt && (await verifyPassword(password, user.passwordHash));
  if (!valid) {
    await audit({ action: "auth.login_failed", entityType: "user", entityId: normalized, ip: meta.ip });
    return { ok: false, error: "Incorrect email or password." };
  }
  await createSession(user.id);
  await audit({ userId: user.id, action: "auth.login", entityType: "user", entityId: user.id, ip: meta.ip });
  return { ok: true };
}

export async function createUser(input: { email: string; name: string; password: string; role: "owner" | "member" }) {
  const [user] = await db
    .insert(users)
    .values({ email: input.email.trim().toLowerCase(), name: input.name.trim(), passwordHash: await hashPassword(input.password), role: input.role })
    .returning();
  return user;
}
