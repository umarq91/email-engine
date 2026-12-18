import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { isRoleAccount, isValidEmail, normalizeEmail } from "@/lib/email";
import { customFieldKey, IMPORT_LIMITS, LEAD_FIELDS, type LeadFlag } from "@/lib/leads";
import { db, type Tx } from "./db";
import { leadImportItems, leadImports, leads } from "./db/schema";
import { suppressedSql } from "./suppression";

// ---------------------------------------------------------------------------
// Filtering (shared by the table, bulk actions and export)
// ---------------------------------------------------------------------------

export const LEAD_STATUS_FILTERS = ["all", "ready", "issues", "invalid", "excluded", "suppressed"] as const;
export type LeadStatusFilter = (typeof LEAD_STATUS_FILTERS)[number];

export const LEAD_SORTS = ["created", "email", "name", "company"] as const;

export type LeadQuery = {
  q?: string;
  status?: LeadStatusFilter;
  importId?: string;
  sort?: (typeof LEAD_SORTS)[number];
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export function parseLeadQuery(sp: Record<string, string | string[] | undefined>): LeadQuery {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const status = one("status") as LeadStatusFilter | undefined;
  const sort = one("sort") as LeadQuery["sort"];
  const importId = one("import");
  return {
    q: one("q")?.slice(0, 200),
    status: status && LEAD_STATUS_FILTERS.includes(status) ? status : "all",
    importId: importId && z.string().uuid().safeParse(importId).success ? importId : undefined,
    sort: sort && LEAD_SORTS.includes(sort) ? sort : "created",
    dir: one("dir") === "asc" ? "asc" : "desc",
    page: Math.max(1, Number(one("page")) || 1),
    pageSize: [25, 50, 100].includes(Number(one("size"))) ? Number(one("size")) : 50,
  };
}

const ISSUE_FLAGS: LeadFlag[] = ["missing_first_name", "missing_company", "role_account", "invalid_email"];

export function leadWhere(q: LeadQuery): SQL | undefined {
  const parts: (SQL | undefined)[] = [];
  if (q.q?.trim()) {
    const term = `%${q.q.trim().toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    parts.push(
      sql`lower(coalesce(${leads.email}, '') || ' ' || coalesce(${leads.firstName}, '') || ' ' || coalesce(${leads.lastName}, '') || ' ' ||
        coalesce(${leads.fullName}, '') || ' ' || coalesce(${leads.company}, '') || ' ' || coalesce(${leads.jobTitle}, '')) like ${term}`,
    );
  }
  switch (q.status) {
    case "ready":
      parts.push(and(eq(leads.emailValid, true), eq(leads.excluded, false), sql`not ${suppressedSql(sql`${leads.email}`)}`));
      break;
    case "issues":
      parts.push(sql`${leads.flags} && ${sql.raw(`ARRAY[${ISSUE_FLAGS.map((f) => `'${f}'`).join(",")}]::text[]`)}`);
      break;
    case "invalid":
      parts.push(eq(leads.emailValid, false));
      break;
    case "excluded":
      parts.push(eq(leads.excluded, true));
      break;
    case "suppressed":
      parts.push(suppressedSql(sql`${leads.email}`));
      break;
  }
  if (q.importId) {
    parts.push(sql`exists (select 1 from ${leadImportItems} i where i.lead_id = ${leads.id} and i.import_id = ${q.importId})`);
  }
  const defined = parts.filter(Boolean) as SQL[];
  return defined.length ? and(...defined) : undefined;
}

function leadOrder(q: LeadQuery) {
  const dir = q.dir === "asc" ? asc : desc;
  switch (q.sort) {
    case "email":
      return [dir(leads.email)];
    case "name":
      return [dir(sql`lower(coalesce(${leads.fullName}, ${leads.firstName}, ''))`), asc(leads.email)];
    case "company":
      return [dir(sql`lower(coalesce(${leads.company}, ''))`), asc(leads.email)];
    default:
      return [dir(leads.createdAt), asc(leads.id)];
  }
}

export async function listLeads(q: LeadQuery) {
  const where = leadWhere(q);
  const pageSize = q.pageSize ?? 50;
  const page = q.page ?? 1;
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        lead: leads,
        suppressed: sql<boolean>`${suppressedSql(sql`${leads.email}`)}`,
        campaignCount: sql<number>`(select count(*)::int from campaign_leads cl where cl.lead_id = ${leads.id})`,
      })
      .from(leads)
      .where(where)
      .orderBy(...leadOrder(q))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(leads).where(where),
  ]);
  return { rows, total, page, pageSize };
}

export async function leadIdsMatching(q: LeadQuery, limit = 100_000): Promise<string[]> {
  const rows = await db.select({ id: leads.id }).from(leads).where(leadWhere(q)).limit(limit);
  return rows.map((r) => r.id);
}

export async function leadCounts() {
  const [row] = await db
    .select({
      total: count(),
      invalid: sql<number>`count(*) filter (where not ${leads.emailValid})::int`,
      excluded: sql<number>`count(*) filter (where ${leads.excluded})::int`,
    })
    .from(leads);
  return row;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const str = (max = 500) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => (v && v.trim() ? v.trim() : null));

export const importRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  email: z.string().max(320),
  firstName: str(),
  lastName: str(),
  fullName: str(),
  company: str(),
  website: str(2000),
  jobTitle: str(),
  customFields: z
    .record(z.string().max(64).regex(/^[a-z0-9_]+$/), z.string().max(IMPORT_LIMITS.maxCellLength))
    .default({})
    .refine((v) => Object.keys(v).length <= IMPORT_LIMITS.maxColumns, "Too many custom fields"),
});

export const importChunkSchema = z.object({ rows: z.array(importRowSchema).min(1).max(IMPORT_LIMITS.chunkSize) });

export const createImportSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  fileType: z.enum(["csv", "xlsx", "xls", "tsv"]),
  columnMapping: z.record(z.string().max(255), z.string().max(64)),
  duplicateStrategy: z.enum(["skip", "update"]),
  totalRows: z.number().int().min(0).max(IMPORT_LIMITS.maxRows),
  excludedCount: z.number().int().min(0),
});

export type ImportRowInput = z.infer<typeof importRowSchema>;

/** Server-side flags: recomputed from the data, never trusted from the browser. */
function serverFlags(r: ImportRowInput, emailValid: boolean): string[] {
  const flags: string[] = [];
  if (!emailValid) flags.push("invalid_email");
  else if (isRoleAccount(r.email)) flags.push("role_account");
  if (!r.firstName) flags.push("missing_first_name");
  if (!r.company) flags.push("missing_company");
  return flags;
}

export type ChunkResult = { created: number; updated: number; unchanged: number; rejected: number };

/**
 * Insert one chunk of an import inside a transaction. Rows with invalid email syntax are rejected
 * here even if the browser accepted them.
 */
export async function importChunk(importId: string, strategy: "skip" | "update", rows: ImportRowInput[]): Promise<ChunkResult> {
  const result: ChunkResult = { created: 0, updated: 0, unchanged: 0, rejected: 0 };
  const byEmail = new Map<string, (typeof leads.$inferInsert) & { rowNumber: number }>();
  for (const r of rows) {
    const email = normalizeEmail(r.email);
    if (!isValidEmail(email)) {
      result.rejected++;
      continue;
    }
    if (byEmail.has(email)) {
      result.rejected++;
      continue;
    }
    byEmail.set(email, {
      rowNumber: r.rowNumber,
      email,
      emailValid: true,
      firstName: r.firstName,
      lastName: r.lastName,
      fullName: r.fullName ?? ([r.firstName, r.lastName].filter(Boolean).join(" ") || null),
      company: r.company,
      website: r.website,
      jobTitle: r.jobTitle,
      customFields: r.customFields,
      flags: serverFlags({ ...r, email }, true),
      sourceImportId: importId,
    });
  }
  const values = [...byEmail.values()];
  if (!values.length) {
    await bumpImportCounts(importId, result);
    return result;
  }

  await db.transaction(async (tx) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- drop rowNumber
    const insertValues = values.map(({ rowNumber, ...v }) => v);
    let touched: { id: string; email: string; inserted: boolean }[];
    if (strategy === "update") {
      touched = await tx
        .insert(leads)
        .values(insertValues)
        .onConflictDoUpdate({
          target: leads.email,
          set: {
            firstName: sql`coalesce(excluded.first_name, ${leads.firstName})`,
            lastName: sql`coalesce(excluded.last_name, ${leads.lastName})`,
            fullName: sql`coalesce(excluded.full_name, ${leads.fullName})`,
            company: sql`coalesce(excluded.company, ${leads.company})`,
            website: sql`coalesce(excluded.website, ${leads.website})`,
            jobTitle: sql`coalesce(excluded.job_title, ${leads.jobTitle})`,
            customFields: sql`${leads.customFields} || excluded.custom_fields`,
            flags: sql`excluded.flags`,
            updatedAt: new Date(),
          },
        })
        .returning({ id: leads.id, email: leads.email, inserted: sql<boolean>`(xmax = 0)` });
    } else {
      const inserted = await tx
        .insert(leads)
        .values(insertValues)
        .onConflictDoNothing({ target: leads.email })
        .returning({ id: leads.id, email: leads.email });
      const insertedEmails = new Set(inserted.map((i) => i.email));
      const existing = await tx
        .select({ id: leads.id, email: leads.email })
        .from(leads)
        .where(inArray(leads.email, values.map((v) => v.email).filter((e) => !insertedEmails.has(e))));
      touched = [...inserted.map((i) => ({ ...i, inserted: true })), ...existing.map((e) => ({ ...e, inserted: false }))];
    }

    for (const t of touched) {
      if (t.inserted) result.created++;
      else if (strategy === "update") result.updated++;
      else result.unchanged++;
    }
    if (touched.length) {
      await tx
        .insert(leadImportItems)
        .values(
          touched.map((t) => ({
            importId,
            leadId: t.id,
            outcome: t.inserted ? "created" : strategy === "update" ? "updated" : "unchanged",
            rowNumber: byEmail.get(t.email)?.rowNumber ?? null,
          })),
        )
        .onConflictDoNothing();
    }
    await bumpImportCounts(importId, result, tx);
  });
  return result;
}

async function bumpImportCounts(importId: string, r: ChunkResult, tx?: Tx) {
  await (tx ?? db)
    .update(leadImports)
    .set({
      createdCount: sql`${leadImports.createdCount} + ${r.created}`,
      updatedCount: sql`${leadImports.updatedCount} + ${r.updated}`,
      unchangedCount: sql`${leadImports.unchangedCount} + ${r.unchanged}`,
      rejectedCount: sql`${leadImports.rejectedCount} + ${r.rejected}`,
    })
    .where(eq(leadImports.id, importId));
}

/** Which of these addresses already exist or are suppressed (for the import preview). */
export async function checkEmails(emails: string[]) {
  // Only syntactically valid addresses (which cannot contain commas) are checked.
  const list = [...new Set(emails.map(normalizeEmail).filter(isValidEmail))].slice(0, 20_000);
  if (!list.length) return { existing: [] as string[], suppressed: [] as string[] };
  const [existing, suppressedRows] = await Promise.all([
    db.select({ email: leads.email }).from(leads).where(inArray(leads.email, list)),
    db
      .select({ email: sql<string>`e.email` })
      .from(sql`unnest(string_to_array(${list.join(",")}, ',')) as e(email)`)
      .where(suppressedSql(sql`e.email`)),
  ]);
  return { existing: existing.map((e) => e.email), suppressed: suppressedRows.map((s) => s.email) };
}

export async function listImports(limit = 50) {
  return db.select().from(leadImports).orderBy(desc(leadImports.createdAt)).limit(limit);
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

export const leadUpdateSchema = z.object({
  firstName: str(),
  lastName: str(),
  fullName: str(),
  company: str(),
  website: str(2000),
  jobTitle: str(),
  customFields: z.record(z.string().max(64).regex(/^[a-z0-9_]+$/), z.string().max(IMPORT_LIMITS.maxCellLength)).default({}),
});

export function recomputeFlags(lead: { email: string; emailValid: boolean; firstName: string | null; company: string | null }): string[] {
  return serverFlags(
    { rowNumber: 1, email: lead.email, firstName: lead.firstName, company: lead.company, lastName: null, fullName: null, website: null, jobTitle: null, customFields: {} },
    lead.emailValid,
  );
}


// ---------------------------------------------------------------------------
// Manual entry
// ---------------------------------------------------------------------------

export const leadCreateSchema = z.object({
  email: z.string().max(320),
  firstName: str(),
  lastName: str(),
  company: str(),
  website: str(2000),
  jobTitle: str(),
  /** Extra personalisation fields, e.g. { "Their post": "..." } becomes {{their_post}}. */
  customFields: z
    .array(z.object({ name: z.string().max(64), value: z.string().max(IMPORT_LIMITS.maxCellLength) }))
    .max(IMPORT_LIMITS.maxColumns)
    .default([]),
});

export type LeadCreateResult =
  | { ok: true; id: string; email: string; suppressed: boolean }
  | { ok: false; error: string };

/**
 * Add one lead by hand. The same rules as an import apply: the address must be valid and is stored
 * lower-case, an address already in the workspace is never overwritten, and a suppressed address is
 * saved but will never be sent to.
 */
export async function createLead(input: unknown): Promise<LeadCreateResult> {
  const parsed = leadCreateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
  const d = parsed.data;

  const email = normalizeEmail(d.email);
  if (!email) return { ok: false, error: "Enter an email address." };
  if (!isValidEmail(email)) return { ok: false, error: `“${d.email.trim()}” is not a valid email address.` };

  const custom: Record<string, string> = {};
  const standard = new Set<string>(LEAD_FIELDS.map((f) => f.key));
  for (const { name, value } of d.customFields) {
    const v = value.trim();
    if (!name.trim() && !v) continue;
    if (!name.trim()) return { ok: false, error: "Give each extra field a name, or remove it." };
    const key = customFieldKey(name);
    if (!key) return { ok: false, error: `“${name.trim()}” is not a usable field name.` };
    if (standard.has(key)) return { ok: false, error: `“${name.trim()}” is already a standard field. Use the matching box above instead.` };
    if (key in custom) return { ok: false, error: `The field “${name.trim()}” appears twice.` };
    if (v) custom[key] = v;
  }

  const { existing, suppressed } = await checkEmails([email]);
  if (existing.length) return { ok: false, error: `${email} is already in your leads. Edit it from the Leads table instead.` };

  const fullName = [d.firstName, d.lastName].filter(Boolean).join(" ") || null;
  const [row] = await db
    .insert(leads)
    .values({
      email,
      emailValid: true,
      firstName: d.firstName,
      lastName: d.lastName,
      fullName,
      company: d.company,
      website: d.website,
      jobTitle: d.jobTitle,
      customFields: custom,
      flags: recomputeFlags({ email, emailValid: true, firstName: d.firstName, company: d.company }),
    })
    .onConflictDoNothing({ target: leads.email })
    .returning({ id: leads.id });
  // Two people adding the same address at the same moment: the second one loses cleanly.
  if (!row) return { ok: false, error: `${email} is already in your leads.` };
  return { ok: true, id: row.id, email, suppressed: suppressed.length > 0 };
}
