import "server-only";
import { NextResponse } from "next/server";
import { getCurrentUser, type SessionUser } from "./auth/session";
import { env } from "./env";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Reject cross-site state-changing requests (defence in depth on top of SameSite cookies). */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const allowed = new Set([new URL(env().APP_URL).origin, new URL(req.url).origin]);
  if (!allowed.has(origin)) throw new HttpError(403, "Cross-origin request blocked");
}

export async function requireApiUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401, "Unauthorized");
  return user;
}

export function apiError(err: unknown) {
  if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error(JSON.stringify({ level: "error", msg: "api error", error: err instanceof Error ? err.message : String(err) }));
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}
