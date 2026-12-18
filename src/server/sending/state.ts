import type { CampaignStatus, MessageStatus } from "../db/schema";

/**
 * Allowed message transitions. Every status UPDATE in the codebase is written as
 * `WHERE status IN (allowed sources)` so the database enforces this table under concurrency.
 */
export const MESSAGE_TRANSITIONS: Record<MessageStatus, readonly MessageStatus[]> = {
  pending: ["approved", "rejected", "skipped"],
  approved: ["pending", "rejected", "queued", "skipped"],
  rejected: ["pending", "approved", "skipped"],
  queued: ["sending", "approved", "skipped"],
  // `approved` = provider unavailable (auth/quota) before anything was sent; `queued` = retry.
  sending: ["sent", "failed", "approved", "queued", "skipped"],
  sent: [],
  // Failed messages can be re-approved by a person after checking what happened.
  failed: ["approved"],
  skipped: ["pending"],
};

export function canTransitionMessage(from: MessageStatus, to: MessageStatus): boolean {
  return MESSAGE_TRANSITIONS[from].includes(to);
}

/** Statuses a message may be in to move to `to`. */
export function messageSourcesFor(to: MessageStatus): MessageStatus[] {
  return (Object.keys(MESSAGE_TRANSITIONS) as MessageStatus[]).filter((from) => MESSAGE_TRANSITIONS[from].includes(to));
}

export const CAMPAIGN_TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  draft: ["ready_for_review", "cancelled"],
  ready_for_review: ["draft", "approved", "cancelled"],
  approved: ["ready_for_review", "scheduled", "sending", "cancelled"],
  scheduled: ["sending", "paused", "approved", "cancelled"],
  sending: ["paused", "completed", "cancelled"],
  paused: ["sending", "scheduled", "cancelled"],
  completed: ["sending"],
  cancelled: [],
};

export function canTransitionCampaign(from: CampaignStatus, to: CampaignStatus): boolean {
  return CAMPAIGN_TRANSITIONS[from].includes(to);
}

export function campaignSourcesFor(to: CampaignStatus): CampaignStatus[] {
  return (Object.keys(CAMPAIGN_TRANSITIONS) as CampaignStatus[]).filter((from) => CAMPAIGN_TRANSITIONS[from].includes(to));
}

/** Message statuses that still represent work the campaign has to do. */
export const OPEN_MESSAGE_STATUSES: MessageStatus[] = ["pending", "approved", "queued", "sending"];

/** Campaign statuses in which settings, leads and template may still change. */
export const EDITABLE_CAMPAIGN_STATUSES: CampaignStatus[] = ["draft", "ready_for_review", "approved"];

/** Campaign statuses in which reviewers may still approve/reject/edit messages. */
export const REVIEWABLE_CAMPAIGN_STATUSES: CampaignStatus[] = [
  "ready_for_review",
  "approved",
  "scheduled",
  "sending",
  "paused",
  "completed",
];
