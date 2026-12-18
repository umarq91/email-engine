/** Shared between the server and the browser: what a lead looks like in a campaign's lead list. */

/** The most leads a campaign can be created with in one go. More can be added afterwards. */
export const MAX_LEADS_AT_CREATE = 5000;

export type LeadChipStatus = "ready" | "missing_data" | "suppressed" | "excluded" | "invalid";

export type LeadChip = {
  id: string;
  email: string;
  name: string | null;
  company: string | null;
  status: LeadChipStatus;
  note: string | null;
};
