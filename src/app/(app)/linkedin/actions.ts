"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { LinkedInError } from "@/lib/linkedin";
import type { AddPeopleInput, BulkInput, CreateInput, DetailsInput, RecordInput } from "@/lib/linkedin-types";
import type { SequenceGraph } from "@/lib/linkedin-flow";
import type { SyncUpdate } from "@/lib/linkedin-sync";
import { requireUser } from "@/server/auth/session";
import {
  addLinkedInPeople, checkLinkedInConnection, createLinkedInCampaign, saveLinkedInSequence, deleteLinkedInSequence, handOffToEmail, pauseLinkedInCampaign, setLinkedInAutomation, stopLinkedInCampaign, recordLinkedIn, recordLinkedInBulk, sendLinkedInInvite, sendLinkedInMessage, syncLinkedIn, undoLinkedIn, updateLinkedInDetails, updateLinkedInTargets,
} from "@/server/linkedin";
import { unlinkIdentity } from "@/server/linkedin-identity";
import { connectLinkedInSession, disconnectLinkedInSession, setAccessLevel, type AccessLevel } from "@/server/linkedin-session";
import { replyToThread, syncInbox } from "@/server/linkedin-inbox";
async function run<T extends { message?: string }>(operation: (userId: string) => Promise<T>) {
  const user = await requireUser();
  try {
    const result = await operation(user.id);
    revalidatePath("/linkedin");
    revalidatePath("/linkedin/sequences");
    revalidatePath("/linkedin/sequences/[id]", "page");
    revalidatePath("/activity");
    return { ...result, ok: true as const };
  } catch (error) {
    if (error instanceof LinkedInError) return { ok: false as const, error: error.message };
    if (error instanceof ZodError) return { ok: false as const, error: error.issues[0].message };
    return { ok: false as const, error: "Unable to save. Refresh the queue to check the latest status." };
  }
}

export async function createAction(input: CreateInput) {
  return run(async (userId) => {
    const { id, added, duplicates, skipped } = await createLinkedInCampaign(userId, input);
    return { id, message: `Added ${added} profile${added === 1 ? "" : "s"}` +
      (skipped ? `. Skipped ${skipped} reviewed row${skipped === 1 ? "" : "s"}.` : "") +
      (duplicates ? `. Skipped ${duplicates} already in a queue.` : "") };
  });
}

export async function addPeopleAction(id: string, input: AddPeopleInput) {
  return run(async (userId) => {
    const { added, duplicates, skipped } = await addLinkedInPeople(userId, id, input);
    return { message: `Added ${added} profile${added === 1 ? "" : "s"}` +
      (skipped ? `. Skipped ${skipped} reviewed row${skipped === 1 ? "" : "s"}.` : "") +
      (duplicates ? `. Skipped ${duplicates} already in a queue.` : "") };
  });
}

export async function pauseAction(id: string, paused: boolean) {
  return run(async (userId) => {
    await pauseLinkedInCampaign(userId, id, paused);
    return { message: paused ? "Campaign paused" : "Campaign resumed" };
  });
}

export async function automationAction(id: string, automated: boolean) {
  return run(async (userId) => {
    await setLinkedInAutomation(userId, id, automated);
    return { message: automated ? "Automatic sending turned on" : "Automatic sending turned off" };
  });
}

export async function targetsAction(input: { requests: number; messages: number }) {
  return run(async (userId) => {
    await updateLinkedInTargets(userId, input);
    return { message: "Daily outreach targets updated" };
  });
}

export async function recordAction(input: RecordInput) {
  return run(async (userId) => {
    await recordLinkedIn(userId, input);
    return { message: "Queue updated" };
  });
}

export async function bulkRecordAction(input: BulkInput) {
  return run(async (userId) => {
    const count = await recordLinkedInBulk(userId, input);
    return { message: `Recorded for ${count} ${count === 1 ? "person" : "people"}` };
  });
}

export async function undoAction(id: string, version: number) {
  return run(async (userId) => {
    await undoLinkedIn(userId, { id, version });
    return { message: "Record undone" };
  });
}

export async function sendInviteAction(id: string, version: number, note: string) {
  return run(async (userId) => {
    const { outcome } = await sendLinkedInInvite(userId, id, version, note);
    const message = outcome === "sent" ? "Connection request sent"
      : outcome === "reconciled_pending" ? "Already pending on LinkedIn — queue updated to match"
      : "Already connected on LinkedIn — queue updated to match";
    return { message };
  });
}

export async function sendMessageAction(id: string, version: number, body: string) {
  return run(async (userId) => {
    await sendLinkedInMessage(userId, id, version, body);
    return { message: "Message sent" };
  });
}

export async function checkConnectionAction(id: string) {
  return run(async (userId) => {
    const result = await checkLinkedInConnection(userId, id);
    const label = result.status === "connected" ? "already connected" : result.status === "pending" ? "request already pending" : "not connected yet";
    return { ...result, message: `${result.firstName} ${result.lastName}: ${label}` };
  });
}

export async function detailsAction(input: DetailsInput) {
  return run(async (userId) => {
    await updateLinkedInDetails(userId, input);
    return { message: "Details saved" };
  });
}

export async function syncAction(campaignId: string, updates: SyncUpdate[]) {
  return run(async (userId) => {
    const count = await syncLinkedIn(userId, campaignId, updates);
    return { message: `Updated ${count} profile${count === 1 ? "" : "s"}` };
  });
}

export async function emailAction(id: string, version: number) {
  return run(async (userId) => {
    const leadId = await handOffToEmail(userId, id, version);
    revalidatePath("/leads");
    return { id: leadId, message: "LinkedIn outreach stopped. Review your email separately." };
  });
}

export async function unlinkAction() {
  return run(async (userId) => {
    await unlinkIdentity(userId);
    return { message: "LinkedIn identity removed" };
  });
}

export async function stopCampaignAction(campaignId: string) {
  return run(async (userId) => {
    await stopLinkedInCampaign(userId, campaignId);
    return { message: "Campaign stopped" };
  });
}

export async function saveSequenceAction(input: { id?: string; name: string; graph: SequenceGraph }) {
  return run(async (userId) => {
    const id = await saveLinkedInSequence(userId, input);
    return { id, message: input.id ? "Sequence updated" : "Sequence saved" };
  });
}

export async function deleteSequenceAction(id: string) {
  return run(async (userId) => {
    await deleteLinkedInSequence(userId, id);
    return { message: "Sequence deleted" };
  });
}

export async function connectSessionAction(json: string, userAgent?: string) {
  return run(async (userId) => {
    const { verified } = await connectLinkedInSession(userId, json, userAgent);
    return { message: verified ? "LinkedIn session verified and connected" : "LinkedIn session connected" };
  });
}

export async function disconnectSessionAction() {
  return run(async (userId) => {
    await disconnectLinkedInSession(userId);
    return { message: "LinkedIn session removed" };
  });
}

export async function accessLevelAction(level: AccessLevel) {
  return run(async (userId) => {
    if (level !== "private" && level !== "full") throw new LinkedInError("Unknown access level.");
    await setAccessLevel(userId, level);
    revalidatePath("/linkedin/inbox");
    return { message: level === "full" ? "Full access enabled" : "Session is private" };
  });
}

export async function syncInboxAction() {
  return run(async (userId) => {
    const { threads, messages } = await syncInbox(userId);
    revalidatePath("/linkedin/inbox");
    return { message: `Synced ${threads} conversation${threads === 1 ? "" : "s"}, ${messages} new message${messages === 1 ? "" : "s"}` };
  });
}

export async function replyAction(threadId: string, text: string) {
  return run(async (userId) => {
    await replyToThread(userId, threadId, text);
    revalidatePath("/linkedin/inbox");
    return { message: "Reply sent" };
  });
}
