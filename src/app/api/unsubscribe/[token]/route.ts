import { NextResponse } from "next/server";
import { env } from "@/server/env";
import { unsubscribe } from "@/server/unsubscribe";

/** RFC 8058 one-click unsubscribe: mail clients POST "List-Unsubscribe=One-Click" here. */
export async function POST(req: Request, ctx: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await ctx.params;
  const res = await unsubscribe(token, "one_click", {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent"),
  });
  if (!res) return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  return new NextResponse(null, { status: 204 });
}

/** A GET must never unsubscribe (link scanners prefetch URLs); send people to the confirm page. */
export async function GET(_req: Request, ctx: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await ctx.params;
  return NextResponse.redirect(new URL(`/u/${encodeURIComponent(token)}`, env().APP_URL));
}
