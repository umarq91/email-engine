import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/server/audit";
import { apiError, assertSameOrigin, HttpError, requireApiUser } from "@/server/api";
import { db } from "@/server/db";
import { leadImports } from "@/server/db/schema";

const body = z.object({ failed: z.boolean().default(false) });

export async function POST(req: Request, ctx: RouteContext<"/api/imports/[id]/complete">) {
  try {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { id } = await ctx.params;
    const { failed } = body.parse(await req.json().catch(() => ({})));
    const [row] = await db
      .update(leadImports)
      .set({ status: failed ? "failed" : "completed", completedAt: new Date() })
      .where(and(eq(leadImports.id, id), eq(leadImports.status, "processing")))
      .returning();
    if (!row) throw new HttpError(404, "Import not found or already finished");
    await audit({
      userId: user.id,
      action: failed ? "import.failed" : "import.completed",
      entityType: "lead_import",
      entityId: id,
      metadata: { created: row.createdCount, updated: row.updatedCount, unchanged: row.unchangedCount, rejected: row.rejectedCount },
    });
    return NextResponse.json(row);
  } catch (err) {
    return apiError(err);
  }
}
