import { sql } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/server/db";
import { getWorkerStatus } from "@/server/worker-status";

export async function GET() {
  await connection(); // always per-request, never prerendered
  try {
    await db.execute(sql`select 1`);
    const worker = await getWorkerStatus();
    return NextResponse.json({ ok: true, database: "ok", worker: worker.online ? "online" : "offline" });
  } catch {
    return NextResponse.json({ ok: false, database: "unreachable" }, { status: 503 });
  }
}
