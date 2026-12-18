"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z, ZodError } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { pluralize } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { MAX_LEADS_AT_CREATE } from "@/lib/campaign-leads";
import { chipsForIds, pickerLeads, previewSource } from "@/server/campaign-leads";
import {
  addLeadsToCampaign,
  approveAndStartCampaign,
  approveMessages,
  CampaignError,
  cancelCampaign,
  createCampaign,
  deleteDraftCampaign,
  editMessage,
  generateMessages,
  markCampaignApproved,
  pauseCampaign,
  rejectMessages,
  removeLeadsFromCampaign,
  resetMessageToTemplate,
  resumeCampaign,
  retryFailedMessage,
  startCampaign,
  unreviewMessages,
  updateCampaignSettings,
  REVIEW_FILTERS,
  type LeadSource,
  type MessageSelection,
} from "@/server/campaigns";

const uuid = z.string().uuid();

async function run(campaignId: string | null, fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const message = await fn();
    if (campaignId) revalidatePath(`/campaigns/${campaignId}`, "layout");
    revalidatePath("/campaigns");
    revalidatePath("/");
    return { ok: true, message: message ?? undefined };
  } catch (err) {
    if (err instanceof CampaignError) return { ok: false, error: err.message };
    if (err instanceof ZodError) return { ok: false, error: err.issues[0].message };
    throw err;
  }
}

const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("all_ready") }),
  z.object({ kind: z.literal("import"), importId: uuid }),
  z.object({ kind: z.literal("ids"), ids: z.array(uuid).max(MAX_LEADS_AT_CREATE) }),
]);

export async function createCampaignAction(settings: unknown, source: unknown, options?: { generate?: boolean }): Promise<ActionResult> {
  const user = await requireUser();
  let id = "";
  const generated = options?.generate === true;
  const res = await run(null, async () => {
    const c = await createCampaign(settings, sourceSchema.parse(source) as LeadSource, user.id, generated);
    id = c.id;
  });
  if (!res.ok) return res;
  redirect(generated ? `/campaigns/${id}/review` : `/campaigns/${id}`);
}

/** Summaries for the lead list on the new-campaign page. Read-only. */
export async function previewLeadsAction(source: unknown) {
  await requireUser();
  const parsed = z
    .discriminatedUnion("kind", [z.object({ kind: z.literal("all_ready") }), z.object({ kind: z.literal("import"), importId: uuid })])
    .parse(source);
  return previewSource(parsed);
}

export async function leadChipsAction(ids: string[]) {
  await requireUser();
  return chipsForIds(z.array(uuid).max(MAX_LEADS_AT_CREATE).parse(ids));
}

export async function searchLeadsAction(input: { q?: string; page?: number }) {
  await requireUser();
  const parsed = z.object({ q: z.string().max(200).optional(), page: z.number().int().min(1).max(10_000).default(1) }).parse(input);
  return pickerLeads({ q: parsed.q, page: parsed.page, pageSize: 25 });
}

export async function updateCampaignAction(id: string, settings: unknown) {
  const user = await requireUser();
  return run(id, async () => {
    await updateCampaignSettings(uuid.parse(id), settings, user.id);
    return "Campaign settings saved";
  });
}

export async function addImportToCampaignAction(id: string, source: unknown) {
  const user = await requireUser();
  return run(id, async () => {
    const n = await addLeadsToCampaign(uuid.parse(id), sourceSchema.parse(source) as LeadSource, user.id);
    return `${pluralize(n, "lead")} added`;
  });
}

export async function removeLeadsAction(id: string, leadIds: string[]) {
  const user = await requireUser();
  return run(id, async () => {
    const n = await removeLeadsFromCampaign(uuid.parse(id), z.array(uuid).max(1000).parse(leadIds), user.id);
    return `${pluralize(n, "lead")} removed`;
  });
}

export async function generateAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    const r = await generateMessages(uuid.parse(id), user.id);
    const parts = [`${pluralize(r.generated + r.updated, "message")} generated`];
    if (r.missingData) parts.push(`${r.missingData} missing data`);
    if (r.skipped) parts.push(`${r.skipped} skipped (invalid, excluded or suppressed)`);
    return parts.join(" · ");
  });
}

const selectionSchema = z.union([
  z.object({ ids: z.array(uuid).max(1000) }),
  z.object({ filter: z.enum(REVIEW_FILTERS), q: z.string().max(200).optional() }),
]);

export async function approveAction(id: string, sel: MessageSelection) {
  const user = await requireUser();
  return run(id, async () => {
    const r = await approveMessages(uuid.parse(id), selectionSchema.parse(sel), user.id);
    return r.blocked
      ? `${pluralize(r.approved, "message")} approved · ${r.blocked} with missing data need editing first`
      : `${pluralize(r.approved, "message")} approved`;
  });
}

export async function rejectAction(id: string, sel: MessageSelection) {
  const user = await requireUser();
  return run(id, async () => `${pluralize((await rejectMessages(uuid.parse(id), selectionSchema.parse(sel), user.id)).rejected, "message")} rejected`);
}

export async function unreviewAction(id: string, sel: MessageSelection) {
  const user = await requireUser();
  return run(id, async () => `${pluralize((await unreviewMessages(uuid.parse(id), selectionSchema.parse(sel), user.id)).count, "message")} moved back to pending`);
}

export async function editMessageAction(campaignId: string, messageId: string, input: unknown) {
  const user = await requireUser();
  return run(campaignId, async () => {
    await editMessage(uuid.parse(messageId), input, user.id);
    return "Saved. The message needs approval again.";
  });
}

export async function resetMessageAction(campaignId: string, messageId: string) {
  const user = await requireUser();
  return run(campaignId, async () => {
    await resetMessageToTemplate(uuid.parse(messageId), user.id);
    return "Reset to the template";
  });
}

export async function retryMessageAction(campaignId: string, messageId: string) {
  const user = await requireUser();
  return run(campaignId, async () => {
    await retryFailedMessage(uuid.parse(messageId), user.id);
    return "Approved for another attempt";
  });
}

export async function markApprovedAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    await markCampaignApproved(uuid.parse(id), user.id);
    return "Campaign approved and ready to send";
  });
}

export async function startAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    const c = await startCampaign(uuid.parse(id), user.id);
    return c.status === "scheduled" ? "Campaign scheduled" : "Sending started";
  });
}

export async function approveAndStartAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    const c = await approveAndStartCampaign(uuid.parse(id), user.id);
    return c.status === "scheduled" ? "Campaign approved and scheduled" : "Campaign approved. Sending started.";
  });
}

export async function pauseAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    await pauseCampaign(uuid.parse(id), user.id);
    return "Campaign paused. Emails already being sent will finish.";
  });
}

export async function resumeAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    await resumeCampaign(uuid.parse(id), user.id);
    return "Campaign resumed";
  });
}

export async function cancelAction(id: string) {
  const user = await requireUser();
  return run(id, async () => {
    await cancelCampaign(uuid.parse(id), user.id);
    return "Campaign cancelled";
  });
}

export async function deleteCampaignAction(id: string): Promise<ActionResult> {
  const user = await requireUser();
  const res = await run(null, async () => deleteDraftCampaign(uuid.parse(id), user.id));
  if (!res.ok) return res;
  redirect("/campaigns");
}
