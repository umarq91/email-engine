import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { normalizeVariableName, parseTemplate, requiredVariables, STANDARD_VARIABLES } from "@/lib/template";
import { db } from "./db";
import { campaigns, emailTemplates, leads } from "./db/schema";

export const templateInputSchema = z.object({
  name: z.string().trim().min(1, "Give the template a name").max(120),
  subject: z.string().trim().min(1, "Subject is required").max(300),
  body: z.string().trim().min(1, "Body is required").max(20_000),
});

export function validateTemplate(input: { subject: string; body: string }): string[] {
  const errors: string[] = [];
  for (const [label, src] of [["Subject", input.subject], ["Body", input.body]] as const) {
    for (const e of parseTemplate(src).errors) errors.push(`${label}: ${e.message}`);
  }
  if (/[\r\n]/.test(input.subject)) errors.push("Subject: must be a single line");
  return errors;
}

export async function listTemplates() {
  return db
    .select({
      template: emailTemplates,
      campaignCount: sql<number>`(select count(*)::int from ${campaigns} c where c.template_id = ${emailTemplates.id})`,
    })
    .from(emailTemplates)
    .where(isNull(emailTemplates.archivedAt))
    .orderBy(desc(emailTemplates.updatedAt));
}

export async function getTemplate(id: string) {
  const [t] = await db.select().from(emailTemplates).where(and(eq(emailTemplates.id, id), isNull(emailTemplates.archivedAt)));
  return t ?? null;
}

/** Custom field keys present on any lead (for the variable picker). */
export async function knownCustomFields(): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(
    sql`select distinct jsonb_object_keys(${leads.customFields}) as key from ${leads} order by 1 limit 200`,
  );
  return rows.map((r) => normalizeVariableName(r.key)).filter((k) => !STANDARD_VARIABLES.includes(k as never));
}

const COLUMN: Record<string, string> = {
  first_name: "first_name",
  last_name: "last_name",
  company: "company",
  website: "website",
  job_title: "job_title",
};

/** For each required (no-fallback) variable: how many usable leads would be missing it. */
export async function variableCoverage(source: { subject: string; body: string }) {
  const vars = [...new Set([...requiredVariables(source.subject), ...requiredVariables(source.body)])];
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(leads).where(and(eq(leads.emailValid, true), eq(leads.excluded, false)));
  const result: { name: string; missing: number }[] = [];
  for (const v of vars) {
    let missingExpr;
    if (v === "email") continue;
    if (v === "full_name") missingExpr = sql`coalesce(nullif(trim(full_name), ''), nullif(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')) is null`;
    else if (COLUMN[v]) missingExpr = sql`nullif(trim(${sql.identifier(COLUMN[v])}), '') is null`;
    else missingExpr = sql`nullif(trim(custom_fields ->> ${v}), '') is null`;
    const [{ n }] = await db
      .select({ n: sql<number>`count(*) filter (where ${missingExpr})::int` })
      .from(leads)
      .where(and(eq(leads.emailValid, true), eq(leads.excluded, false)));
    result.push({ name: v, missing: n });
  }
  return { total, vars: result };
}
