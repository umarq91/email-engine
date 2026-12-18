import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, HttpError, requireApiUser } from "@/server/api";
import { db } from "@/server/db";
import { leadImports } from "@/server/db/schema";
import { importChunk, importChunkSchema } from "@/server/leads";

export async function POST(req: Request, ctx: RouteContext<"/api/imports/[id]/rows">) {
  try {
    assertSameOrigin(req);
    await requireApiUser();
    const { id } = await ctx.params;
    const [imp] = await db.select().from(leadImports).where(eq(leadImports.id, id));
    if (!imp) throw new HttpError(404, "Import not found");
    if (imp.status !== "processing") throw new HttpError(409, "This import is already finished");
    const parsed = importChunkSchema.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, `Invalid rows: ${parsed.error.issues[0].path.join(".")} ${parsed.error.issues[0].message}`);
    const result = await importChunk(id, imp.duplicateStrategy === "update" ? "update" : "skip", parsed.data.rows);
    return NextResponse.json(result);
  } catch (err) {
    return apiError(err);
  }
}
