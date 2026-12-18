"use server";

import { eq, ilike, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { audit } from "@/server/audit";
import { requireUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { emailTemplates, leads } from "@/server/db/schema";
import { getSettings, unsubscribeLinks } from "@/server/settings";
import { templateInputSchema, validateTemplate, variableCoverage } from "@/server/templates";

export async function saveTemplate(id: string | null, input: unknown): Promise<ActionResult & { id?: string }> {
  const user = await requireUser();
  const parsed = templateInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const errors = validateTemplate(parsed.data);
  if (errors.length) return { ok: false, error: errors[0] };
  if (id) {
    const [row] = await db
      .update(emailTemplates)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(emailTemplates.id, z.string().uuid().parse(id)))
      .returning({ id: emailTemplates.id });
    if (!row) return { ok: false, error: "Template not found" };
    await audit({ userId: user.id, action: "template.updated", entityType: "template", entityId: id });
    revalidatePath("/templates");
    return { ok: true, message: "Template saved", id };
  }
  const [row] = await db.insert(emailTemplates).values({ ...parsed.data, createdBy: user.id }).returning({ id: emailTemplates.id });
  await audit({ userId: user.id, action: "template.created", entityType: "template", entityId: row.id });
  revalidatePath("/templates");
  return { ok: true, message: "Template created", id: row.id };
}

export async function duplicateTemplate(id: string) {
  const user = await requireUser();
  const [t] = await db.select().from(emailTemplates).where(eq(emailTemplates.id, z.string().uuid().parse(id)));
  if (!t) throw new Error("Template not found");
  const [row] = await db
    .insert(emailTemplates)
    .values({ name: `${t.name} (copy)`, subject: t.subject, body: t.body, createdBy: user.id })
    .returning({ id: emailTemplates.id });
  await audit({ userId: user.id, action: "template.created", entityType: "template", entityId: row.id, metadata: { duplicatedFrom: id } });
  redirect(`/templates/${row.id}`);
}

export async function deleteTemplate(id: string): Promise<ActionResult> {
  const user = await requireUser();
  // Archive rather than delete: campaigns keep their own snapshot, history keeps the reference.
  await db.update(emailTemplates).set({ archivedAt: new Date() }).where(eq(emailTemplates.id, z.string().uuid().parse(id)));
  await audit({ userId: user.id, action: "template.archived", entityType: "template", entityId: id });
  revalidatePath("/templates");
  redirect("/templates");
}

export async function searchPreviewLeads(q: string) {
  await requireUser();
  const term = `%${q.trim().slice(0, 100).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  return db
    .select({
      id: leads.id,
      email: leads.email,
      firstName: leads.firstName,
      lastName: leads.lastName,
      fullName: leads.fullName,
      company: leads.company,
      website: leads.website,
      jobTitle: leads.jobTitle,
      customFields: leads.customFields,
    })
    .from(leads)
    .where(q.trim() ? or(ilike(leads.email, term), ilike(leads.fullName, term), ilike(leads.company, term)) : sql`true`)
    .orderBy(sql`${leads.createdAt} desc`)
    .limit(8);
}

export async function checkCoverage(input: { subject: string; body: string }) {
  await requireUser();
  return variableCoverage({ subject: String(input.subject ?? "").slice(0, 300), body: String(input.body ?? "").slice(0, 20_000) });
}

/** Footer exactly as it will be appended to every email (sample link for previews). */
export async function previewFooter() {
  await requireUser();
  const s = await getSettings();
  return {
    unsubscribeUrl: unsubscribeLinks("00000000-0000-0000-0000-000000000000")?.page ?? null,
    unsubscribeText: s.unsubscribeText,
    companyName: s.companyName,
    postalAddress: s.postalAddress,
  };
}
