"use server";

import { and, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { pluralize } from "@/lib/format";
import { audit } from "@/server/audit";
import { requireUser } from "@/server/auth/session";
import { addLeadsToCampaign as enroll, CampaignError } from "@/server/campaigns";
import { db } from "@/server/db";
import { campaignLeads, campaigns, leads, suppressions } from "@/server/db/schema";
import { checkEmails, createLead, leadIdsMatching, leadWhere, leadUpdateSchema, parseLeadQuery, recomputeFlags } from "@/server/leads";
import { skipSuppressedMessages } from "@/server/suppression";
import { EDITABLE_CAMPAIGN_STATUSES } from "@/server/sending/state";

export async function checkImportEmails(emails: string[]) {
  await requireUser();
  return checkEmails(z.array(z.string().max(320)).max(20_000).parse(emails));
}

/** Selection is either explicit ids (current page) or "everything matching these filters". */
const selectionSchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }),
  z.object({ filter: z.record(z.string(), z.string()) }),
]);
export type LeadSelection = z.infer<typeof selectionSchema>;

async function resolveSelection(sel: LeadSelection): Promise<string[]> {
  const parsed = selectionSchema.parse(sel);
  return "ids" in parsed ? parsed.ids : leadIdsMatching(parseLeadQuery(parsed.filter));
}

const fail = (error: string): ActionResult => ({ ok: false, error });

export async function setLeadsExcluded(sel: LeadSelection, excluded: boolean): Promise<ActionResult> {
  const user = await requireUser();
  const ids = await resolveSelection(sel);
  if (!ids.length) return fail("No leads selected.");
  for (let i = 0; i < ids.length; i += 5000) {
    await db.update(leads).set({ excluded, updatedAt: new Date() }).where(inArray(leads.id, ids.slice(i, i + 5000)));
  }
  await audit({ userId: user.id, action: excluded ? "leads.excluded" : "leads.included", entityType: "lead", metadata: { count: ids.length } });
  revalidatePath("/leads");
  return { ok: true, message: `${pluralize(ids.length, "lead")} ${excluded ? "excluded" : "included"}` };
}

export async function deleteLeads(sel: LeadSelection): Promise<ActionResult> {
  const user = await requireUser();
  const ids = await resolveSelection(sel);
  if (!ids.length) return fail("No leads selected.");
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await db
      .delete(leads)
      .where(
        and(
          inArray(leads.id, ids.slice(i, i + 5000)),
          notExists(db.select({ x: sql`1` }).from(campaignLeads).where(eq(campaignLeads.leadId, leads.id))),
        ),
      )
      .returning({ id: leads.id });
    deleted += rows.length;
  }
  await audit({ userId: user.id, action: "leads.deleted", entityType: "lead", metadata: { count: deleted } });
  revalidatePath("/leads");
  const kept = ids.length - deleted;
  return {
    ok: true,
    message: kept
      ? `${pluralize(deleted, "lead")} deleted. ${pluralize(kept, "lead")} kept because they belong to a campaign — exclude them instead.`
      : `${pluralize(deleted, "lead")} deleted`,
  };
}

export async function suppressLeads(sel: LeadSelection): Promise<ActionResult> {
  const user = await requireUser();
  const ids = await resolveSelection(sel);
  if (!ids.length) return fail("No leads selected.");
  let added = 0;
  for (let i = 0; i < ids.length; i += 5000) {
    const emails = await db.select({ email: leads.email }).from(leads).where(inArray(leads.id, ids.slice(i, i + 5000)));
    if (!emails.length) continue;
    const rows = await db
      .insert(suppressions)
      .values(emails.map((e) => ({ kind: "email" as const, value: e.email, reason: "manual" as const, createdBy: user.id, note: "Suppressed from leads table" })))
      .onConflictDoNothing()
      .returning({ id: suppressions.id });
    added += rows.length;
  }
  const skipped = await skipSuppressedMessages();
  await audit({ userId: user.id, action: "suppression.added", entityType: "suppression", metadata: { count: added, source: "leads", messagesSkipped: skipped } });
  revalidatePath("/leads");
  return { ok: true, message: `${pluralize(added, "address", "addresses")} added to the do-not-email list` };
}

export async function addLeadsToCampaign(sel: LeadSelection, campaignId: string): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = selectionSchema.parse(sel);
  const id = z.string().uuid().parse(campaignId);
  try {
    const added = await enroll(id, "ids" in parsed
      ? { kind: "ids", ids: parsed.ids }
      : { kind: "filter", where: leadWhere(parseLeadQuery(parsed.filter)) }, user.id);
    revalidatePath(`/campaigns/${id}`);
    revalidatePath("/campaigns");
    revalidatePath("/leads");
    return { ok: true, message: added ? `${pluralize(added, "lead")} added` : "No new eligible leads to add" };
  } catch (error) {
    if (error instanceof CampaignError) return fail(error.message);
    throw error;
  }
}

export type CreateLeadActionResult = { ok: true; message: string; id: string; email: string } | { ok: false; error: string };

export async function createLeadAction(input: unknown): Promise<CreateLeadActionResult> {
  const user = await requireUser();
  const res = await createLead(input);
  if (!res.ok) return { ok: false, error: res.error };
  await audit({ userId: user.id, action: "lead.created", entityType: "lead", entityId: res.id, metadata: { source: "manual" } });
  revalidatePath("/leads");
  return {
    ok: true,
    id: res.id,
    email: res.email,
    message: res.suppressed ? `${res.email} was added, but it is on the do-not-email list, so it will never be emailed.` : `${res.email} added`,
  };
}

export async function updateLead(id: string, input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = leadUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const [current] = await db.select().from(leads).where(eq(leads.id, z.string().uuid().parse(id)));
  if (!current) return fail("Lead not found.");
  const d = parsed.data;
  const fullName = d.fullName ?? ([d.firstName, d.lastName].filter(Boolean).join(" ") || null);
  await db
    .update(leads)
    .set({ ...d, fullName, flags: recomputeFlags({ email: current.email, emailValid: current.emailValid, firstName: d.firstName, company: d.company }), updatedAt: new Date() })
    .where(eq(leads.id, current.id));
  await audit({ userId: user.id, action: "lead.updated", entityType: "lead", entityId: current.id });
  revalidatePath("/leads");
  return { ok: true, message: "Lead updated" };
}

export async function listDraftCampaigns() {
  await requireUser();
  return db
    .select({ id: campaigns.id, name: campaigns.name, status: campaigns.status })
    .from(campaigns)
    .where(inArray(campaigns.status, EDITABLE_CAMPAIGN_STATUSES))
    .orderBy(desc(campaigns.createdAt));
}
