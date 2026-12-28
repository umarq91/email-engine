import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { env } from "@/server/env";
import { finishLinkedInLink } from "@/server/linkedin-identity";

export async function GET(request: Request) {
  const user = await requireUser();
  const linked = await finishLinkedInLink(user.id, new URL(request.url).searchParams).catch(() => false);
  const url = new URL("/linkedin", env().APP_URL);
  url.searchParams.set("connection", linked ? "success" : "error");
  return NextResponse.redirect(url, {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
