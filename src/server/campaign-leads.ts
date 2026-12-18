import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { MAX_LEADS_AT_CREATE, type LeadChip, type LeadChipStatus } from "@/lib/campaign-leads";
import { FLAG_LABELS } from "@/lib/leads";
import { db } from "./db";
import { leadImportItems, leads } from "./db/schema";
import { leadWhere, parseLeadQuery } from "./leads";
import { suppressedSql } from "./suppression";

export { MAX_LEADS_AT_CREATE };
export type { LeadChip };

const ISSUE = ["missing_first_name", "missing_company", "role_account"] as const;

const chipColumns = {
  id: leads.id,
  email: leads.email,
  firstName: leads.firstName,
  lastName: leads.lastName,
  fullName: leads.fullName,
  company: leads.company,
  emailValid: leads.emailValid,
  excluded: leads.excluded,
  flags: leads.flags,
  suppressed: sql<boolean>`${suppressedSql(sql`${leads.email}`)}`,
};

type ChipRow = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  company: string | null;
  emailValid: boolean;
  excluded: boolean;
  flags: string[];
  suppressed: boolean;
};

function toChip(r: ChipRow): LeadChip {
  const name = r.fullName || [r.firstName, r.lastName].filter(Boolean).join(" ") || null;
  const issues = ISSUE.filter((f) => r.flags.includes(f)).map((f) => FLAG_LABELS[f]);
  let status: LeadChipStatus = "ready";
  let note: string | null = null;
  if (!r.emailValid) {
    status = "invalid";
    note = "Invalid email: left out";
  } else if (r.excluded) {
    status = "excluded";
    note = "Excluded: left out";
  } else if (r.suppressed) {
    status = "suppressed";
    note = "Suppressed: never emailed";
  } else if (issues.length) {
    status = "missing_data";
    note = issues.join(" · ");
  }
  return { id: r.id, email: r.email, name, company: r.company, status, note };
}

/** Summaries for specific leads, in the order given. Unknown ids are dropped. */
export async function chipsForIds(ids: string[]): Promise<LeadChip[]> {
  const unique = [...new Set(ids)].slice(0, MAX_LEADS_AT_CREATE);
  if (!unique.length) return [];
  const rows = await db.select(chipColumns).from(leads).where(inArray(leads.id, unique));
  const byId = new Map(rows.map((r) => [r.id, toChip(r)]));
  return unique.map((id) => byId.get(id)).filter((c): c is LeadChip => !!c);
}

export type SourcePreview = { chips: LeadChip[]; total: number; truncated: boolean };

/**
 * The leads a bulk source would add: everything valid and not excluded, from one import or from the whole workspace.
 * Suppressed leads are listed (and flagged) so the person can see why they will not be emailed.
 */
export async function previewSource(source: { kind: "import"; importId: string } | { kind: "all_ready" } | { kind: "matching"; params: Parameters<typeof parseLeadQuery>[0] }): Promise<SourcePreview> {
  const base =
    source.kind === "import"
      ? and(
          eq(leads.emailValid, true),
          eq(leads.excluded, false),
          sql`exists (select 1 from ${leadImportItems} i where i.lead_id = ${leads.id} and i.import_id = ${source.importId})`,
        )
      : and(eq(leads.emailValid, true), eq(leads.excluded, false),
          source.kind === "matching" ? leadWhere(parseLeadQuery(source.params)) : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db.select(chipColumns).from(leads).where(base).orderBy(desc(leads.createdAt), asc(leads.id)).limit(MAX_LEADS_AT_CREATE),
    db.select({ total: sql<number>`count(*)::int` }).from(leads).where(base),
  ]);
  return { chips: rows.map(toChip), total, truncated: total > rows.length };
}

/** Leads that can be added to a campaign, for the "choose from my leads" list. */
export async function pickerLeads(input: { q?: string; page: number; pageSize: number }) {
  const where = leadWhere({ q: input.q, status: "ready" });
  const [rows, [{ total }]] = await Promise.all([
    db
      .select(chipColumns)
      .from(leads)
      .where(where)
      .orderBy(desc(leads.createdAt), asc(leads.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(leads).where(where),
  ]);
  return { rows: rows.map(toChip), total };
}
