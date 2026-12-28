import { and, asc, count, desc, eq, gte, inArray, isNotNull, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { hhmmToMinute, isValidTimezone, scheduledInstant } from "@/lib/schedule";
import { personalize } from "@/lib/template";
import { audit } from "./audit";
import { db, type Tx } from "./db";
import {
  appSettings,
  campaignLeads,
  campaignSendingAccounts,
  campaigns,
  emailTemplates,
  generatedMessages,
  leadImportItems,
  leads,
  sendingAccounts,
  sendingJobs,
  suppressions,
  type Campaign,
  type CampaignStatus,
  type MessageStatus,
} from "./db/schema";
import { matchesSuppression, type SuppressionEntry } from "./suppression";
import { campaignSourcesFor, EDITABLE_CAMPAIGN_STATUSES, REVIEWABLE_CAMPAIGN_STATUSES } from "./sending/state";

export class CampaignError extends Error {}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const campaignSettingsSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    description: z.string().trim().max(2000).default(""),
    templateId: z.string().uuid().nullable(),
    sendingAccountIds: z.array(z.string().uuid()).max(20).default([]),
    timezone: z.string().refine(isValidTimezone, "Unknown timezone"),
    windowStart: z.string().refine((v) => hhmmToMinute(v) !== null, "Use HH:MM"),
    windowEnd: z.string().refine((v) => hhmmToMinute(v) !== null, "Use HH:MM"),
    sendDays: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Pick at least one sending day"),
    dailyLimit: z.coerce.number().int().min(1).max(2000),
    intervalSeconds: z.coerce.number().int().min(10, "Interval must be at least 10 seconds").max(86400),
    /** Local date-time in the campaign timezone ("2026-01-15T09:00"), or empty for "as soon as started". */
    scheduledAt: z.string().optional().default(""),
    delayMinutes: z.number().int().positive().max(5256000).optional(),
  })
  .refine((v) => !(v.scheduledAt && v.delayMinutes), { message: "Choose either a delay or a date." })
  .refine((v) => hhmmToMinute(v.windowStart)! < hhmmToMinute(v.windowEnd)!, { message: "The window must end after it starts", path: ["windowEnd"] });

export type CampaignSettingsInput = z.input<typeof campaignSettingsSchema>;

function toColumns(s: z.output<typeof campaignSettingsSchema>) {
  // Resolve once at save time. Approval and worker retries must never restart the delay.
  const scheduledAt = s.delayMinutes ? new Date(Date.now() + s.delayMinutes * 60_000) : scheduledInstant(s.scheduledAt ?? "", s.timezone);
  if (s.scheduledAt && !scheduledAt) throw new CampaignError("Choose a valid date and time in the campaign time zone.");
  return {
    name: s.name,
    description: s.description,
    templateId: s.templateId,
    timezone: s.timezone,
    windowStartMinute: hhmmToMinute(s.windowStart)!,
    windowEndMinute: hhmmToMinute(s.windowEnd)!,
    sendDays: [...new Set(s.sendDays)].sort(),
    dailyLimit: s.dailyLimit,
    intervalSeconds: s.intervalSeconds,
    scheduledAt,
  };
}

async function setAccounts(tx: Tx, campaignId: string, accountIds: string[]) {
  await tx.delete(campaignSendingAccounts).where(eq(campaignSendingAccounts.campaignId, campaignId));
  if (accountIds.length) {
    const valid = await tx.select({ id: sendingAccounts.id }).from(sendingAccounts).where(inArray(sendingAccounts.id, accountIds));
    if (valid.length) await tx.insert(campaignSendingAccounts).values(valid.map((a) => ({ campaignId, sendingAccountId: a.id })));
  }
}

export type LeadSource = { kind: "none" } | { kind: "import"; importId: string } | { kind: "all_ready" } | { kind: "ids"; ids: string[] };

type EnrollmentSource = LeadSource | { kind: "filter"; where: SQL | undefined };

async function addLeadsFromSource(tx: Tx, campaignId: string, source: EnrollmentSource): Promise<number> {
  if (source.kind === "none") return 0;
  let scope: SQL | undefined;
  if (source.kind === "ids") scope = inArray(leads.id, source.ids);
  if (source.kind === "filter") scope = source.where;
  if (source.kind === "import") {
    scope = inArray(leads.id, tx.select({ id: leadImportItems.leadId }).from(leadImportItems)
      .where(eq(leadImportItems.importId, source.importId)));
  }
  const eligible = and(scope, eq(leads.excluded, false), eq(leads.emailValid, true));
  // Keep large audiences in Postgres. The command count excludes conflicts.
  const result = await tx.execute(sql`
    insert into ${campaignLeads} (campaign_id, lead_id)
    select ${campaignId}::uuid, ${leads.id} from ${leads}
    where ${eligible}
    on conflict do nothing
  `);
  return result.count;
}

export async function createCampaign(input: unknown, source: LeadSource, userId: string, forReview = false) {
  const s = campaignSettingsSchema.parse(input);
  return db.transaction(async (tx) => {
    if (forReview && !s.templateId) throw new CampaignError("Choose a template or save the sample email in the Email step.");
    if (s.templateId && forReview) {
      const [template] = await tx.select({ archived: emailTemplates.archivedAt }).from(emailTemplates)
        .where(eq(emailTemplates.id, s.templateId)).for("share");
      if (!template || template.archived) throw new CampaignError("This template is no longer available. Choose another in the Email step.");
    }
    const [c] = await tx.insert(campaigns).values({ ...toColumns(s), createdBy: userId }).returning();
    await setAccounts(tx, c.id, s.sendingAccountIds);
    const added = await addLeadsFromSource(tx, c.id, source);
    await audit({ userId, action: "campaign.created", entityType: "campaign", entityId: c.id, metadata: { leads: added, source: source.kind } }, tx);
    if (forReview) {
      const error = "Add at least one eligible lead in Audience. Invalid, excluded and suppressed leads cannot receive messages.";
      if (!added) throw new CampaignError(error);
      const result = await generateInTransaction(tx, c.id, userId);
      if (result.generated <= result.skipped) throw new CampaignError(error);
      const [ready] = await tx.select().from(campaigns).where(eq(campaigns.id, c.id));
      return ready;
    }
    return c;
  });
}

export async function updateCampaignSettings(id: string, input: unknown, userId: string) {
  const s = campaignSettingsSchema.parse(input);
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
    if (!c) throw new CampaignError("Campaign not found");
    if (c.status === "cancelled" || c.status === "completed") throw new CampaignError("Finished campaigns can’t be changed.");
    const cols = toColumns(s);
    if (!EDITABLE_CAMPAIGN_STATUSES.includes(c.status) && cols.templateId !== c.templateId) {
      throw new CampaignError("The template can’t change after sending has started.");
    }
    await tx.update(campaigns).set({ ...cols, updatedAt: new Date() }).where(eq(campaigns.id, id));
    await setAccounts(tx, id, s.sendingAccountIds);
    await audit({ userId, action: "campaign.settings_updated", entityType: "campaign", entityId: id }, tx);
  });
}

export async function addLeadsToCampaign(id: string, source: EnrollmentSource, userId: string) {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
    if (!c) throw new CampaignError("Campaign not found");
    if (!EDITABLE_CAMPAIGN_STATUSES.includes(c.status)) throw new CampaignError("Leads can only be added before sending starts.");
    const added = await addLeadsFromSource(tx, id, source);
    await audit({ userId, action: "campaign.leads_added", entityType: "campaign", entityId: id, metadata: { count: added } }, tx);
    return added;
  });
}

export async function removeLeadsFromCampaign(id: string, leadIds: string[], userId: string) {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
    if (!c || !EDITABLE_CAMPAIGN_STATUSES.includes(c.status)) throw new CampaignError("Leads can only be removed before sending starts.");
    await tx
      .delete(generatedMessages)
      .where(and(eq(generatedMessages.campaignId, id), inArray(generatedMessages.leadId, leadIds), inArray(generatedMessages.status, ["pending", "approved", "rejected", "skipped"])));
    const r = await tx.delete(campaignLeads).where(and(eq(campaignLeads.campaignId, id), inArray(campaignLeads.leadId, leadIds))).returning();
    await audit({ userId, action: "campaign.leads_removed", entityType: "campaign", entityId: id, metadata: { count: r.length } }, tx);
    return r.length;
  });
}

// ---------------------------------------------------------------------------
// Generation (deterministic personalisation)
// ---------------------------------------------------------------------------

export type GenerateResult = { generated: number; updated: number; skipped: number; missingData: number; removed: number };

/**
 * Render one message per campaign lead from the template. Re-running is safe: edited messages,
 * decisions (approved/rejected) and anything already queued or sent are never touched.
 */
export async function generateMessages(campaignId: string, userId: string): Promise<GenerateResult> {
  return db.transaction((tx) => generateInTransaction(tx, campaignId, userId));
}

async function generateInTransaction(tx: Tx, campaignId: string, userId: string): Promise<GenerateResult> {
  const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for("update");
  if (!c) throw new CampaignError("Campaign not found");
  if (!EDITABLE_CAMPAIGN_STATUSES.includes(c.status)) throw new CampaignError("Emails can only be prepared before sending starts.");
  if (!c.templateId) throw new CampaignError("Choose a template first.");
  const [t] = await tx.select().from(emailTemplates).where(eq(emailTemplates.id, c.templateId));
  if (!t) throw new CampaignError("The selected template no longer exists.");

  const supp: SuppressionEntry[] = await tx.select({ kind: suppressions.kind, value: suppressions.value }).from(suppressions);
  const result: GenerateResult = { generated: 0, updated: 0, skipped: 0, missingData: 0, removed: 0 };
  const now = new Date();

  // Drop unsent messages for leads no longer in the campaign.
  const removed = await tx
    .delete(generatedMessages)
    .where(
      and(
        eq(generatedMessages.campaignId, campaignId),
        inArray(generatedMessages.status, ["pending", "approved", "rejected", "skipped"]),
        sql`not exists (select 1 from ${campaignLeads} cl where cl.campaign_id = ${campaignId} and cl.lead_id = ${generatedMessages.leadId})`,
      ),
    )
    .returning({ id: generatedMessages.id });
  result.removed = removed.length;

  const PAGE = 2000;
  for (let offset = 0; ; offset += PAGE) {
    const batch = await tx
      .select({ lead: leads })
      .from(campaignLeads)
      .innerJoin(leads, eq(leads.id, campaignLeads.leadId))
      .where(eq(campaignLeads.campaignId, campaignId))
      .orderBy(asc(campaignLeads.leadId))
      .limit(PAGE)
      .offset(offset);
    if (!batch.length) break;

    const values = batch.map(({ lead }) => {
      const r = personalize({ subject: t.subject, body: t.body }, lead);
      let status: MessageStatus = "pending";
      let statusReason: string | null = null;
      if (!lead.emailValid) [status, statusReason] = ["skipped", "invalid_email"];
      else if (lead.excluded) [status, statusReason] = ["skipped", "excluded"];
      else if (matchesSuppression(lead.email, supp)) [status, statusReason] = ["skipped", "suppressed"];
      if (status === "skipped") result.skipped++;
      else if (r.missing.length) result.missingData++;
      return {
        campaignId,
        leadId: lead.id,
        toEmail: lead.email,
        subject: r.subject,
        body: r.body,
        missingVariables: r.missing,
        status,
        statusReason,
      };
    });

    for (let i = 0; i < values.length; i += 500) {
      const rows = await tx
        .insert(generatedMessages)
        .values(values.slice(i, i + 500))
        .onConflictDoUpdate({
          target: [generatedMessages.campaignId, generatedMessages.leadId],
          set: {
            toEmail: sql`excluded.to_email`,
            subject: sql`excluded.subject`,
            body: sql`excluded.body`,
            missingVariables: sql`excluded.missing_variables`,
            status: sql`excluded.status`,
            statusReason: sql`excluded.status_reason`,
            updatedAt: now,
          },
          setWhere: sql`(${generatedMessages.status} = 'pending' and not ${generatedMessages.isEdited}) or ${generatedMessages.status} = 'skipped'`,
        })
        .returning({ inserted: sql<boolean>`(xmax = 0)` });
      for (const r of rows) {
        if (r.inserted) result.generated++;
        else result.updated++;
      }
    }
  }

  await tx
    .update(campaigns)
    .set({
      subjectTemplate: t.subject,
      bodyTemplate: t.body,
      generatedAt: now,
      status: c.status === "draft" ? "ready_for_review" : c.status,
      updatedAt: now,
    })
    .where(eq(campaigns.id, campaignId));
  await audit({ userId, action: "campaign.messages_generated", entityType: "campaign", entityId: campaignId, metadata: result }, tx);
  return result;
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

export const REVIEW_FILTERS = ["all", "pending", "approved", "rejected", "missing", "queued", "sent", "failed", "skipped"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export function reviewWhere(campaignId: string, filter: ReviewFilter, q?: string): SQL {
  const parts: SQL[] = [eq(generatedMessages.campaignId, campaignId)];
  if (filter === "missing") parts.push(sql`cardinality(${generatedMessages.missingVariables}) > 0`, inArray(generatedMessages.status, ["pending", "rejected"]));
  else if (filter === "queued") parts.push(inArray(generatedMessages.status, ["queued", "sending"]));
  else if (filter !== "all") parts.push(eq(generatedMessages.status, filter));
  if (q?.trim()) {
    const term = `%${q.trim().toLowerCase().replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
    parts.push(sql`(lower(${generatedMessages.toEmail}) like ${term} or lower(${generatedMessages.subject}) like ${term} or lower(coalesce(${leads.fullName}, '')) like ${term} or lower(coalesce(${leads.company}, '')) like ${term})`);
  }
  return and(...parts)!;
}

export async function listReviewMessages(campaignId: string, filter: ReviewFilter, q: string | undefined, page: number, pageSize: number) {
  const where = reviewWhere(campaignId, filter, q);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        message: generatedMessages,
        lead: { fullName: leads.fullName, firstName: leads.firstName, company: leads.company, jobTitle: leads.jobTitle },
      })
      .from(generatedMessages)
      .innerJoin(leads, eq(leads.id, generatedMessages.leadId))
      .where(where)
      .orderBy(asc(leads.email))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(generatedMessages).innerJoin(leads, eq(leads.id, generatedMessages.leadId)).where(where),
  ]);
  return { rows, total };
}

export type MessageSelection = { ids: string[] } | { filter: ReviewFilter; q?: string };

async function lockReviewable(tx: Tx, campaignId: string): Promise<Campaign> {
  const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for("update");
  if (!c) throw new CampaignError("Campaign not found");
  if (!REVIEWABLE_CAMPAIGN_STATUSES.includes(c.status)) throw new CampaignError("Prepare the emails before reviewing them.");
  return c;
}

function selectionWhere(campaignId: string, sel: MessageSelection): SQL {
  if ("ids" in sel) return and(eq(generatedMessages.campaignId, campaignId), inArray(generatedMessages.id, sel.ids.length ? sel.ids : ["00000000-0000-0000-0000-000000000000"]))!;
  return reviewWhere(campaignId, sel.filter, sel.q);
}

/** Matching message ids (joins leads so text search works for "everything matching"). */
async function selectedIds(tx: Tx, campaignId: string, sel: MessageSelection): Promise<string[]> {
  const rows = await tx
    .select({ id: generatedMessages.id })
    .from(generatedMessages)
    .innerJoin(leads, eq(leads.id, generatedMessages.leadId))
    .where(selectionWhere(campaignId, sel));
  return rows.map((r) => r.id);
}

/**
 * Explicit approval. Messages with unresolved variables are never approved in bulk — they must be
 * edited (or the lead fixed and the message reset) first.
 */
export async function approveMessages(campaignId: string, sel: MessageSelection, userId: string) {
  return db.transaction(async (tx) => {
    await lockReviewable(tx, campaignId);
    const ids = await selectedIds(tx, campaignId, sel);
    if (!ids.length) return { approved: 0, blocked: 0 };
    const now = new Date();
    let approved = 0;
    for (let i = 0; i < ids.length; i += 5000) {
      const r = await tx
        .update(generatedMessages)
        .set({ status: "approved", approvedAt: now, approvedBy: userId, statusReason: null, updatedAt: now })
        .where(
          and(
            inArray(generatedMessages.id, ids.slice(i, i + 5000)),
            inArray(generatedMessages.status, ["pending", "rejected"]),
            sql`cardinality(${generatedMessages.missingVariables}) = 0`,
          ),
        )
        .returning({ id: generatedMessages.id });
      approved += r.length;
    }
    const [{ blocked }] = await tx
      .select({ blocked: count() })
      .from(generatedMessages)
      .where(and(inArray(generatedMessages.id, ids.slice(0, 20_000)), inArray(generatedMessages.status, ["pending", "rejected"]), sql`cardinality(${generatedMessages.missingVariables}) > 0`));
    await audit({ userId, action: "messages.approved", entityType: "campaign", entityId: campaignId, metadata: { count: approved, blocked } }, tx);
    return { approved, blocked };
  });
}

export async function rejectMessages(campaignId: string, sel: MessageSelection, userId: string) {
  return db.transaction(async (tx) => {
    await lockReviewable(tx, campaignId);
    const ids = await selectedIds(tx, campaignId, sel);
    let rejected = 0;
    for (let i = 0; i < ids.length; i += 5000) {
      const r = await tx
        .update(generatedMessages)
        .set({ status: "rejected", approvedAt: null, approvedBy: null, updatedAt: new Date() })
        .where(and(inArray(generatedMessages.id, ids.slice(i, i + 5000)), inArray(generatedMessages.status, ["pending", "approved"])))
        .returning({ id: generatedMessages.id });
      rejected += r.length;
    }
    await audit({ userId, action: "messages.rejected", entityType: "campaign", entityId: campaignId, metadata: { count: rejected } }, tx);
    return { rejected };
  });
}

/** Back to pending (undo approve/reject). */
export async function unreviewMessages(campaignId: string, sel: MessageSelection, userId: string) {
  return db.transaction(async (tx) => {
    await lockReviewable(tx, campaignId);
    const ids = await selectedIds(tx, campaignId, sel);
    const r = ids.length
      ? await tx
          .update(generatedMessages)
          .set({ status: "pending", approvedAt: null, approvedBy: null, updatedAt: new Date() })
          .where(and(inArray(generatedMessages.id, ids), inArray(generatedMessages.status, ["approved", "rejected"])))
          .returning({ id: generatedMessages.id })
      : [];
    await audit({ userId, action: "messages.unreviewed", entityType: "campaign", entityId: campaignId, metadata: { count: r.length } }, tx);
    return { count: r.length };
  });
}

export const messageEditSchema = z.object({
  subject: z.string().trim().min(1, "Subject is required").max(300).refine((s) => !/[\r\n]/.test(s), "Subject must be one line"),
  body: z.string().trim().min(1, "Body is required").max(20_000),
});

/** Per-email edit. Never touches the template. Any edit requires a fresh approval. */
export async function editMessage(messageId: string, input: unknown, userId: string) {
  const data = messageEditSchema.parse(input);
  if (/\{\{[^}]*\}\}/.test(data.subject + data.body)) {
    throw new CampaignError("The edited text still contains a {{variable}}. Replace it with the actual text.");
  }
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(generatedMessages).where(eq(generatedMessages.id, messageId)).for("update");
    if (!m) throw new CampaignError("Message not found");
    await lockReviewable(tx, m.campaignId);
    if (!["pending", "approved", "rejected"].includes(m.status)) throw new CampaignError("This message can no longer be edited.");
    const [row] = await tx
      .update(generatedMessages)
      .set({ ...data, isEdited: true, missingVariables: [], status: "pending", approvedAt: null, approvedBy: null, updatedAt: new Date() })
      .where(eq(generatedMessages.id, messageId))
      .returning();
    await audit({ userId, action: "message.edited", entityType: "message", entityId: messageId, metadata: { campaignId: m.campaignId, wasApproved: m.status === "approved" } }, tx);
    return row;
  });
}

/** Re-render from the campaign's template snapshot and the lead's current data. */
export async function resetMessageToTemplate(messageId: string, userId: string) {
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(generatedMessages).where(eq(generatedMessages.id, messageId)).for("update");
    if (!m) throw new CampaignError("Message not found");
    const c = await lockReviewable(tx, m.campaignId);
    if (!["pending", "approved", "rejected"].includes(m.status)) throw new CampaignError("This message can no longer be changed.");
    if (!c.subjectTemplate || !c.bodyTemplate) throw new CampaignError("This campaign no longer has a template to go back to.");
    const [lead] = await tx.select().from(leads).where(eq(leads.id, m.leadId));
    const r = personalize({ subject: c.subjectTemplate, body: c.bodyTemplate }, lead);
    const [row] = await tx
      .update(generatedMessages)
      .set({ subject: r.subject, body: r.body, missingVariables: r.missing, isEdited: false, status: "pending", approvedAt: null, approvedBy: null, updatedAt: new Date() })
      .where(eq(generatedMessages.id, messageId))
      .returning();
    await audit({ userId, action: "message.reset", entityType: "message", entityId: messageId, metadata: { campaignId: m.campaignId } }, tx);
    return row;
  });
}

/** A person checked a failed message (e.g. "outcome unknown") and wants it sent again. */
export async function retryFailedMessage(messageId: string, userId: string) {
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(generatedMessages).where(eq(generatedMessages.id, messageId)).for("update");
    if (!m || m.status !== "failed") throw new CampaignError("Only failed messages can be retried.");
    await tx
      .update(generatedMessages)
      .set({ status: "approved", approvedAt: new Date(), approvedBy: userId, sendingAccountId: null, attemptCount: 0, updatedAt: new Date() })
      .where(eq(generatedMessages.id, messageId));
    await audit({ userId, action: "message.retry_approved", entityType: "message", entityId: messageId, metadata: { previousError: m.lastErrorCode } }, tx);
  });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

async function transition(tx: Tx, c: Campaign, to: CampaignStatus, extra: Partial<typeof campaigns.$inferInsert> = {}) {
  const [row] = await tx
    .update(campaigns)
    .set({ status: to, updatedAt: new Date(), ...extra })
    .where(and(eq(campaigns.id, c.id), inArray(campaigns.status, campaignSourcesFor(to))))
    .returning();
  if (!row) throw new CampaignError(`A ${c.status.replace(/_/g, " ")} campaign can’t move to ${to.replace(/_/g, " ")}.`);
  return row;
}

async function lock(tx: Tx, id: string) {
  const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
  if (!c) throw new CampaignError("Campaign not found");
  return c;
}

async function countByStatus(tx: Tx, campaignId: string) {
  const rows = await tx
    .select({ status: generatedMessages.status, n: count() })
    .from(generatedMessages)
    .where(eq(generatedMessages.campaignId, campaignId))
    .groupBy(generatedMessages.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<MessageStatus, number>>;
}

async function activeAccountCount(tx: Tx, campaignId: string) {
  const [{ n }] = await tx
    .select({ n: count() })
    .from(campaignSendingAccounts)
    .innerJoin(sendingAccounts, eq(sendingAccounts.id, campaignSendingAccounts.sendingAccountId))
    .where(and(eq(campaignSendingAccounts.campaignId, campaignId), notInArray(sendingAccounts.status, ["disconnected"])));
  return n;
}

/**
 * Commercial email must identify the sender with a valid postal address (CAN-SPAM, PECR, CASL).
 * Real sending (any mailbox but a local test account) is refused until Settings has a company name and postal address; local
 * test accounts never deliver anything, so they are allowed without it.
 */
async function assertSenderIdentity(tx: Tx, campaignId: string) {
  const [{ n }] = await tx
    .select({ n: count() })
    .from(campaignSendingAccounts)
    .innerJoin(sendingAccounts, eq(sendingAccounts.id, campaignSendingAccounts.sendingAccountId))
    .where(and(eq(campaignSendingAccounts.campaignId, campaignId), ne(sendingAccounts.provider, "test"), notInArray(sendingAccounts.status, ["disconnected"])));
  if (!n) return;
  const [settings] = await tx.select().from(appSettings).where(eq(appSettings.id, 1));
  if (!settings?.companyName.trim() || !settings.postalAddress.trim()) {
    throw new CampaignError("Add your company name and postal address in Settings first. Every email footer must include them.");
  }
}

export async function markCampaignApproved(id: string, userId: string) {
  return db.transaction(async (tx) => {
    const c = await lock(tx, id);
    const counts = await countByStatus(tx, id);
    if (!counts.approved) throw new CampaignError("Approve at least one message first.");
    const row = await transition(tx, c, "approved");
    await audit({ userId, action: "campaign.approved", entityType: "campaign", entityId: id, metadata: { approvedMessages: counts.approved } }, tx);
    return row;
  });
}

/** Approved/paused/completed → sending (or scheduled, if the start time is in the future). */
export async function startCampaign(id: string, userId: string) {
  return db.transaction(async (tx) => {
    const c = await lock(tx, id);
    const counts = await countByStatus(tx, id);
    if (!counts.approved && !counts.queued) throw new CampaignError("There are no approved emails to send yet.");
    if (!(await activeAccountCount(tx, id))) throw new CampaignError("Add a connected sending account first.");
    await assertSenderIdentity(tx, id);
    if (c.status === "ready_for_review") throw new CampaignError("Mark the campaign as approved before sending.");
    const future = c.scheduledAt && c.scheduledAt.getTime() > Date.now();
    const to: CampaignStatus = future && c.status !== "completed" ? "scheduled" : "sending";
    const row = await transition(tx, c, to, {
      startedAt: to === "sending" ? (c.startedAt ?? new Date()) : c.startedAt,
      pausedAt: null,
      completedAt: null,
    });
    await audit({ userId, action: to === "scheduled" ? "campaign.scheduled" : "campaign.started", entityType: "campaign", entityId: id, metadata: { approved: counts.approved } }, tx);
    return row;
  });
}

/**
 * "Approve and start" in one step, for a campaign whose messages have already been reviewed. It does exactly what the two
 * separate buttons do, in order, so every check still applies; only messages the person approved are ever sent.
 */
export async function approveAndStartCampaign(id: string, userId: string) {
  const [current] = await db.select({ status: campaigns.status }).from(campaigns).where(eq(campaigns.id, id));
  if (!current) throw new CampaignError("Campaign not found");
  if (current.status === "ready_for_review") await markCampaignApproved(id, userId);
  try {
    return await startCampaign(id, userId);
  } catch (err) {
    if (err instanceof CampaignError && current.status === "ready_for_review") {
      throw new CampaignError(`The campaign was approved but could not start yet: ${err.message}`);
    }
    throw err;
  }
}

/** Release queued work back to approved so pausing/cancelling takes effect immediately. */
async function releaseQueued(tx: Tx, campaignId: string, to: "approved" | "skipped") {
  const released = await tx
    .update(generatedMessages)
    .set({ status: to, statusReason: to === "skipped" ? "campaign_cancelled" : null, sendingAccountId: to === "approved" ? null : undefined, updatedAt: new Date() })
    .where(and(eq(generatedMessages.campaignId, campaignId), eq(generatedMessages.status, "queued")))
    .returning({ id: generatedMessages.id });
  if (released.length) {
    await tx
      .update(sendingJobs)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(inArray(sendingJobs.messageId, released.map((r) => r.id)), inArray(sendingJobs.status, ["queued"])));
  }
  return released.length;
}

export async function pauseCampaign(id: string, userId: string) {
  return db.transaction(async (tx) => {
    const c = await lock(tx, id);
    const row = await transition(tx, c, "paused", { pausedAt: new Date() });
    const released = await releaseQueued(tx, id, "approved");
    await audit({ userId, action: "campaign.paused", entityType: "campaign", entityId: id, metadata: { released } }, tx);
    return row;
  });
}

export async function resumeCampaign(id: string, userId: string) {
  return db.transaction(async (tx) => {
    const c = await lock(tx, id);
    if (c.status !== "paused") throw new CampaignError("Only paused campaigns can be resumed.");
    if (!(await activeAccountCount(tx, id))) throw new CampaignError("Add a connected sending account first.");
    await assertSenderIdentity(tx, id);
    const future = c.scheduledAt && c.scheduledAt.getTime() > Date.now() && !c.startedAt;
    const row = await transition(tx, c, future ? "scheduled" : "sending", { pausedAt: null, startedAt: c.startedAt ?? (future ? null : new Date()) });
    await audit({ userId, action: "campaign.resumed", entityType: "campaign", entityId: id }, tx);
    return row;
  });
}

export async function cancelCampaign(id: string, userId: string) {
  return db.transaction(async (tx) => {
    const c = await lock(tx, id);
    const row = await transition(tx, c, "cancelled", { cancelledAt: new Date() });
    await releaseQueued(tx, id, "skipped");
    const skipped = await tx
      .update(generatedMessages)
      .set({ status: "skipped", statusReason: "campaign_cancelled", updatedAt: new Date() })
      .where(and(eq(generatedMessages.campaignId, id), inArray(generatedMessages.status, ["pending", "approved", "rejected"])))
      .returning({ id: generatedMessages.id });
    await audit({ userId, action: "campaign.cancelled", entityType: "campaign", entityId: id, metadata: { skipped: skipped.length } }, tx);
    return row;
  });
}

export async function deleteDraftCampaign(id: string, userId: string) {
  return db.transaction(async (tx) => {
    const c = await lock(tx, id);
    if (!["draft", "ready_for_review", "approved", "cancelled"].includes(c.status)) throw new CampaignError("Only campaigns that never sent can be deleted.");
    const [{ n }] = await tx
      .select({ n: count() })
      .from(generatedMessages)
      .where(and(eq(generatedMessages.campaignId, id), inArray(generatedMessages.status, ["queued", "sending", "sent", "failed"])));
    if (n) throw new CampaignError("This campaign has sending history; cancel it instead of deleting.");
    await tx.delete(campaigns).where(eq(campaigns.id, id));
    await audit({ userId, action: "campaign.deleted", entityType: "campaign", entityId: id, metadata: { name: c.name } }, tx);
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type CampaignStats = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  queued: number;
  sending: number;
  sent: number;
  simulated: number;
  failed: number;
  skipped: number;
  missingData: number;
};

export async function campaignStats(ids: string[]): Promise<Map<string, CampaignStats>> {
  const map = new Map<string, CampaignStats>();
  if (!ids.length) return map;
  const rows = await db
    .select({
      campaignId: generatedMessages.campaignId,
      total: count(),
      pending: sql<number>`count(*) filter (where status = 'pending')::int`,
      approved: sql<number>`count(*) filter (where status = 'approved')::int`,
      rejected: sql<number>`count(*) filter (where status = 'rejected')::int`,
      queued: sql<number>`count(*) filter (where status = 'queued')::int`,
      sending: sql<number>`count(*) filter (where status = 'sending')::int`,
      sent: sql<number>`count(*) filter (where status = 'sent' and not is_test)::int`,
      simulated: sql<number>`count(*) filter (where status = 'sent' and is_test)::int`,
      failed: sql<number>`count(*) filter (where status = 'failed')::int`,
      skipped: sql<number>`count(*) filter (where status = 'skipped')::int`,
      missingData: sql<number>`count(*) filter (where status in ('pending', 'rejected') and cardinality(missing_variables) > 0)::int`,
    })
    .from(generatedMessages)
    .where(inArray(generatedMessages.campaignId, ids))
    .groupBy(generatedMessages.campaignId);
  for (const id of ids) {
    const r = rows.find((x) => x.campaignId === id);
    map.set(id, {
      total: r?.total ?? 0,
      pending: r?.pending ?? 0,
      approved: r?.approved ?? 0,
      rejected: r?.rejected ?? 0,
      queued: r?.queued ?? 0,
      sending: r?.sending ?? 0,
      sent: r?.sent ?? 0,
      simulated: r?.simulated ?? 0,
      failed: r?.failed ?? 0,
      skipped: r?.skipped ?? 0,
      missingData: r?.missingData ?? 0,
    });
  }
  return map;
}

export async function listCampaigns(status?: CampaignStatus) {
  const rows = await db
    .select({
      campaign: campaigns,
      leadCount: sql<number>`(select count(*)::int from ${campaignLeads} cl where cl.campaign_id = ${campaigns.id})`,
      templateName: emailTemplates.name,
    })
    .from(campaigns)
    .leftJoin(emailTemplates, eq(emailTemplates.id, campaigns.templateId))
    .where(status ? eq(campaigns.status, status) : undefined)
    .orderBy(desc(campaigns.createdAt));
  const stats = await campaignStats(rows.map((r) => r.campaign.id));
  return rows.map((r) => ({ ...r, stats: stats.get(r.campaign.id)! }));
}

export async function getCampaignDetail(id: string) {
  const [row] = await db
    .select({ campaign: campaigns, templateName: emailTemplates.name, templateUpdatedAt: emailTemplates.updatedAt })
    .from(campaigns)
    .leftJoin(emailTemplates, eq(emailTemplates.id, campaigns.templateId))
    .where(eq(campaigns.id, id));
  if (!row) return null;
  const [accounts, [{ leadCount }], stats] = await Promise.all([
    db
      .select({ id: sendingAccounts.id, email: sendingAccounts.email, displayName: sendingAccounts.displayName, provider: sendingAccounts.provider, status: sendingAccounts.status, dailyLimit: sendingAccounts.dailyLimit, minIntervalSeconds: sendingAccounts.minIntervalSeconds, nextAvailableAt: sendingAccounts.nextAvailableAt, rateLimitedUntil: sendingAccounts.rateLimitedUntil })
      .from(campaignSendingAccounts)
      .innerJoin(sendingAccounts, eq(sendingAccounts.id, campaignSendingAccounts.sendingAccountId))
      .where(eq(campaignSendingAccounts.campaignId, id)),
    db.select({ leadCount: count() }).from(campaignLeads).where(eq(campaignLeads.campaignId, id)),
    campaignStats([id]),
  ]);
  return { ...row, accounts, leadCount, stats: stats.get(id)! };
}

/** Sends per day (local to the campaign) for the last `days` days. */
export async function sendsPerDay(campaignId: string | null, days: number, timezone = "UTC") {
  const since = new Date(Date.now() - days * 86400_000);
  const rows = await db
    .select({
      day: sql<string>`to_char(${generatedMessages.sentAt} at time zone ${timezone}, 'YYYY-MM-DD')`,
      sent: sql<number>`count(*) filter (where not ${generatedMessages.isTest})::int`,
      simulated: sql<number>`count(*) filter (where ${generatedMessages.isTest})::int`,
    })
    .from(generatedMessages)
    .where(and(eq(generatedMessages.status, "sent"), isNotNull(generatedMessages.sentAt), gte(generatedMessages.sentAt, since), campaignId ? eq(generatedMessages.campaignId, campaignId) : undefined))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const out: { day: string; sent: number; simulated: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000);
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const r = rows.find((x) => x.day === key);
    out.push({ day: key, sent: r?.sent ?? 0, simulated: r?.simulated ?? 0 });
  }
  return out;
}
