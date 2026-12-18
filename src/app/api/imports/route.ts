import { NextResponse } from "next/server";
import { audit } from "@/server/audit";
import { apiError, assertSameOrigin, HttpError, requireApiUser } from "@/server/api";
import { db } from "@/server/db";
import { leadImports } from "@/server/db/schema";
import { createImportSchema } from "@/server/leads";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createImportSchema.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0].message);
    const [row] = await db
      .insert(leadImports)
      .values({ ...parsed.data, createdBy: user.id })
      .returning({ id: leadImports.id });
    await audit({ userId: user.id, action: "import.started", entityType: "lead_import", entityId: row.id, metadata: { fileName: parsed.data.fileName, rows: parsed.data.totalRows } });
    return NextResponse.json({ id: row.id });
  } catch (err) {
    return apiError(err);
  }
}
