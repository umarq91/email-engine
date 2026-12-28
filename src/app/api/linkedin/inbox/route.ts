import { NextResponse } from "next/server";
import { apiError, requireApiUser } from "@/server/api";
import { getInbox } from "@/server/linkedin-inbox";

/** What is stored so far. The inbox polls this while a sync runs; it never contacts LinkedIn itself. */
export async function GET() {
  try {
    const user = await requireApiUser();
    return NextResponse.json(await getInbox(user.id), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiError(err);
  }
}
