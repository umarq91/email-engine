import { connection } from "next/server";
import { asc, inArray } from "drizzle-orm";
import { toCsvRow } from "@/lib/csv";
import { audit } from "@/server/audit";
import { apiError, requireApiUser } from "@/server/api";
import { db } from "@/server/db";
import { leads } from "@/server/db/schema";
import { leadIdsMatching, parseLeadQuery } from "@/server/leads";

const STANDARD = ["email", "first_name", "last_name", "full_name", "company", "website", "job_title", "email_valid", "excluded", "flags", "created_at"];

/** Streams the filtered leads as CSV. Every cell is neutralised against formula injection. */
export async function GET(req: Request) {
  await connection(); // always per-request, never prerendered
  try {
    const user = await requireApiUser();
    const sp = Object.fromEntries(new URL(req.url).searchParams);
    const query = parseLeadQuery(sp);
    const ids = sp.ids ? sp.ids.split(",").filter((s) => /^[0-9a-f-]{36}$/i.test(s)) : await leadIdsMatching(query);
    await audit({ userId: user.id, action: "leads.exported", entityType: "lead", metadata: { count: ids.length, filter: query } });

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // Collect custom field keys across the export so columns are stable.
        const keys = new Set<string>();
        for (let i = 0; i < ids.length; i += 2000) {
          const rows = await db.select({ c: leads.customFields }).from(leads).where(inArray(leads.id, ids.slice(i, i + 2000)));
          rows.forEach((r) => Object.keys(r.c ?? {}).forEach((k) => keys.add(k)));
        }
        const custom = [...keys].sort();
        controller.enqueue(encoder.encode("﻿" + toCsvRow([...STANDARD, ...custom]) + "\r\n"));
        for (let i = 0; i < ids.length; i += 2000) {
          const rows = await db.select().from(leads).where(inArray(leads.id, ids.slice(i, i + 2000))).orderBy(asc(leads.email));
          const lines = rows.map((l) =>
            toCsvRow([
              l.email, l.firstName, l.lastName, l.fullName, l.company, l.website, l.jobTitle,
              l.emailValid ? "yes" : "no", l.excluded ? "yes" : "no", l.flags.join(" "), l.createdAt.toISOString(),
              ...custom.map((k) => l.customFields?.[k] ?? ""),
            ]),
          );
          controller.enqueue(encoder.encode(lines.join("\r\n") + (lines.length ? "\r\n" : "")));
        }
        controller.close();
      },
    });
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(stream, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="leads-${stamp}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return apiError(err);
  }
}
