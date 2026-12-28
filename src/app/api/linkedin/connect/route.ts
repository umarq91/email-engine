import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { env } from "@/server/env";
import { startLinkedInLink } from "@/server/linkedin-identity";

export async function GET() {
  const user = await requireUser();
  const destination = await startLinkedInLink(user.id).catch(() => new URL("/linkedin?connection=error", env().APP_URL));
  return NextResponse.redirect(destination, { headers: { "Cache-Control": "no-store" } });
}
