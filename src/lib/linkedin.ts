import Papa from "papaparse";
import { isValidEmail, normalizeEmail } from "./email";
import { normalizeVariableName, personalize } from "./template";

export const steps = [
  "invite", "waiting", "message", "follow_up", "inmail", "check", "view_profile", "follow", "like_post",
  "comment_post", "endorse", "withdraw", "task", "email",
  "done", "replied", "stopped",
] as const;
export const events = [
  "sent", "accepted", "not_accepted", "replied", "no_reply", "completed", "skipped", "yes", "no", "stop", "snooze",
] as const;
export type Step = (typeof steps)[number];
export type Event = (typeof events)[number];
export type Sequence = {
  invite: string;
  message: string;
  followUp: string;
  inmailSubject: string;
  inmailBody: string;
  followUpDays: number;
  checkDays: number;
};
/** How someone responded, as judged by the operator. It never changes the sequence. */
export const sentiments = ["interested", "not_now", "not_interested"] as const;
export type Sentiment = (typeof sentiments)[number];
export type Prospect = {
  profileUrl: string;
  firstName: string;
  lastName: string;
  company: string;
  email: string;
  connected: boolean;
};
export type Draft = { subject: string; body: string };
export class LinkedInError extends Error {}

/** Historical premium and InMail campaigns remain read-only. */
export function supportsMvpCampaign(campaign: { plan: string; mode: string; sequence: Sequence }): boolean {
  const { plan, mode, sequence } = campaign;
  return plan === "basic" && mode === "connect" &&
    !sequence.inmailBody.trim() && !sequence.inmailSubject.trim();
}

export const DEFAULT_LINKEDIN_TARGETS = { requests: 3, messages: 3 } as const;
export const MAX_LINKEDIN_TARGET = 100;

/** Rebuild a public profile URL from the slug, discarding tracking and fragments. */
export function canonicalProfile(raw: string): string | null {
  const match = /^(?:https?:\/\/)?(?:(?:www|[a-z]{2})\.)?linkedin\.com\/in\/([^/?#\s]+)\/?(?:[?#].*)?$/i.exec(raw.trim());
  if (!match) return null;
  try {
    const slug = decodeURIComponent(match[1]).normalize("NFC");
    if (!/^[\p{L}\p{M}\p{N}_-]{1,150}$/u.test(slug)) return null;
    // Member IDs are opaque. Public vanity names are case insensitive.
    const identity = slug.startsWith("ACo") ? slug : slug.toLowerCase();
    return "https://www.linkedin.com/in/" + encodeURIComponent(identity);
  } catch {
    return null;
  }
}

const aliases: Record<keyof Prospect | "fullName" | "connectedOn", string[]> = {
  profileUrl: ["profileurl", "profilelink", "profile", "url", "linkedin", "linkedinurl", "linkedinprofile", "linkedinprofileurl", "linkedinlink", "publicprofileurl"],
  firstName: ["firstname", "givenname"],
  lastName: ["lastname", "surname", "familyname"],
  fullName: ["fullname", "name"],
  company: ["company", "companyname", "organization", "organisation"],
  email: ["email", "emailaddress", "workemail", "businessemail"],
  connected: ["connected", "isconnected", "alreadyconnected", "degree", "connectiondegree"],
  connectedOn: ["connectedon"],
};

function connectionFlag(raw: string, row: number): boolean {
  if (/^(yes|y|true|1|1st|connected)$/i.test(raw)) return true;
  if (/^(no|n|false|0|2nd|3rd|)$/i.test(raw)) return false;
  throw new LinkedInError(`Row ${row} needs yes or no in the connected column.`);
}

export const prospectIssueLabels = {
  missing_url: "Missing profile URL",
  invalid_url: "Invalid LinkedIn profile URL",
  columns: "Incorrect column count",
  email: "Invalid email address",
  connected: "Unrecognized connection status",
  conflict: "Conflicting profile or email",
  duplicate: "Duplicate profile",
} as const;
export type ProspectIssue = {
  category: keyof typeof prospectIssueLabels;
  row: number;
  profileUrl: string;
  message: string;
};

/** Review row-level problems without discarding the rest of the audience. */
export function reviewProspects(csv: string): { rows: Prospect[]; skipped: ProspectIssue[] } {
  if (!csv.trim()) throw new LinkedInError("Add at least one LinkedIn profile.");
  if (csv.includes("\0")) throw new LinkedInError("Use a UTF-8 CSV or paste profile URLs.");
  const parsed = Papa.parse<string[]>(csv, {
    delimitersToGuess: [",", "\t", ";"],
    skipEmptyLines: "greedy",
    preview: 502,
  });
  // One-column input has no delimiter for Papa to detect.
  if (parsed.errors.some((e) => e.code !== "UndetectableDelimiter")) {
    throw new LinkedInError("Check the CSV for unmatched quotes.");
  }
  const rows = parsed.data;
  const headers = rows[0] ?? [];
  const hasHeader = headers.some((header) =>
    Object.values(aliases).some((names) => names.includes(normalizeVariableName(header).replaceAll("_", ""))),
  );
  const columns = new Map<keyof typeof aliases, number>();
  if (hasHeader) {
    headers.forEach((header, index) => {
      const name = normalizeVariableName(header).replaceAll("_", "");
      const field = (Object.keys(aliases) as (keyof typeof aliases)[]).find((key) => aliases[key].includes(name));
      if (!field) return;
      if (columns.has(field)) throw new LinkedInError(`Keep just one ${field} column.`);
      columns.set(field, index);
    });
    if (!columns.has("profileUrl")) throw new LinkedInError("Use a profile_url column or paste one LinkedIn /in/ URL per line.");
    rows.shift();
  } else {
    columns.set("profileUrl", 0);
  }

  if (!rows.length) throw new LinkedInError("Add at least one LinkedIn profile.");
  if (rows.length > 500) throw new LinkedInError("Import up to 500 profiles at a time.");
  const skipped: ProspectIssue[] = [];
  const profiles = new Map<string, Prospect>();
  const emails = new Map<string, string>();
  rows.forEach((row, i) => {
    const n = i + (hasHeader ? 2 : 1);
    const read = (key: keyof typeof aliases) => row[columns.get(key) ?? -1]?.trim() ?? "";
    const skip = (category: ProspectIssue["category"], message: string) => {
      skipped.push({ category, row: n, profileUrl: read("profileUrl"), message });
    };
    if (row.length !== (hasHeader ? headers.length : 1)) {
      return skip("columns", `Check the columns in row ${n}. Include a header for multiple columns.`);
    }
    const profileUrl = canonicalProfile(read("profileUrl"));
    if (!profileUrl) return skip(read("profileUrl") ? "invalid_url" : "missing_url", `Row ${n} needs a LinkedIn /in/ profile URL.`);
    const email = normalizeEmail(read("email"));
    if (read("email") && !isValidEmail(email)) return skip("email", `Check the email address in row ${n}.`);
    let connected: boolean;
    try {
      connected = read("connected") ? connectionFlag(read("connected"), n) : Boolean(read("connectedOn"));
    } catch {
      return skip("connected", `Row ${n} needs yes or no in the connected column.`);
    }
    const [first, ...rest] = read("fullName").split(/\s+/);
    const prospect: Prospect = {
      profileUrl,
      firstName: read("firstName") || first,
      lastName: read("lastName") || rest.join(" "),
      company: read("company"),
      email,
      connected,
    };
    const existing = profiles.get(profileUrl);
    if (existing && JSON.stringify(existing) !== JSON.stringify(prospect)) {
      return skip("conflict", `Row ${n} conflicts with an earlier row for this profile. The first valid row will be kept.`);
    }
    if (email && emails.has(email) && emails.get(email) !== profileUrl) {
      return skip("conflict", `Row ${n} uses an email already assigned to another profile. The first valid row will be kept.`);
    }
    if (existing) return skip("duplicate", `Row ${n} repeats an earlier profile. The first valid row will be kept.`);
    profiles.set(profileUrl, prospect);
    if (email) emails.set(email, profileUrl);
  });
  return { rows: [...profiles.values()], skipped };
}

/** Keep strict validation for callers that have not confirmed skipping invalid rows. */
export function parseProspects(csv: string, skipInvalid = false): Prospect[] {
  const review = reviewProspects(csv);
  const issue = review.skipped.find((item) => item.category !== "duplicate");
  if (issue && !skipInvalid) throw new LinkedInError(issue.message);
  if (!review.rows.length) throw new LinkedInError("No import-ready profiles. Fix the skipped rows and try again.");
  return review.rows;
}

export function validateDraft(step: Step, draft: Draft): Draft {
  const subject = draft.subject.replace(/\s+/g, " ").trim();
  const body = draft.body.trim();
  if (step !== "inmail" && subject) throw new LinkedInError("Only InMail has a subject.");
  if (subject.length > 200) throw new LinkedInError("Shorten the InMail subject to 200 characters.");
  if (step !== "invite" && step !== "message" && step !== "follow_up" && step !== "inmail") {
    throw new LinkedInError("This step has no outgoing message.");
  }
  if (!body && step !== "invite") throw new LinkedInError("Add a message before continuing.");
  const limit = step === "invite" ? 200 : 2000;
  if (body.length > limit) throw new LinkedInError(`Shorten the personalized ${step === "invite" ? "note" : "message"} to ${limit} characters.`);
  return { subject, body };
}

/** Personalize one template for one person. Missing values without a fallback are errors. */
export function renderDraft(step: Step, template: Draft, p: Prospect): Draft {
  const rendered = personalize(template, { ...p, customFields: {
    profile_url: p.profileUrl, profileUrl: p.profileUrl,
    firstName: p.firstName, lastName: p.lastName,
    fullName: [p.firstName, p.lastName].filter(Boolean).join(" "),
  } });
  if (rendered.errors.length) throw new LinkedInError(rendered.errors[0].message);
  if (rendered.missing.length) throw new LinkedInError(`Add a value or default for ${rendered.missing.join(", ")}.`);
  return validateDraft(step, rendered);
}

export function draftFor(step: Step, sequence: Sequence, p: Prospect): Draft {
  if (step === "follow_up" && !sequence.followUp.trim()) return { subject: "", body: "" };
  const source: Partial<Record<Step, string>> = {
    invite: sequence.invite,
    message: sequence.message,
    follow_up: sequence.followUp,
    inmail: sequence.inmailBody,
  };
  const body = source[step];
  if (body === undefined) return { subject: "", body: "" };
  return renderDraft(step, { subject: step === "inmail" ? sequence.inmailSubject : "", body }, p);
}

/** A scheduled follow-up is a reminder. It only completes on explicit confirmation. `at` is when it happened. */
export function advance(step: Step, event: Event, sequence: Sequence, dueAt: Date, now: Date, at = now): { step: Step; dueAt: Date } {
  const next = (step: Step, days = 0, from = at) => ({ step, dueAt: new Date(from.getTime() + days * 86_400_000) });
  if (step === "replied" || step === "stopped") throw new LinkedInError("This sequence has ended.");
  if (event === "replied") return next("replied");
  if (step === "done") throw new LinkedInError("This sequence is complete.");
  if (event === "stop") return next("stopped");
  if (event === "accepted" && (step === "invite" || step === "waiting")) return next("message");
  if (event === "snooze") {
    if (dueAt > now) throw new LinkedInError("This task is not due yet.");
    return next(step, 1, now);
  }
  if (event === "sent") {
    if (step === "invite") return next("waiting", sequence.checkDays);
    const followUp = sequence.followUp.trim() && !sequence.inmailBody.trim() && !sequence.inmailSubject.trim();
    if (step === "message") return followUp ? next("follow_up", sequence.followUpDays) : next("done");
    if (step === "follow_up" && followUp) {
      if (dueAt > now) throw new LinkedInError("The follow-up is not due yet.");
      return next("done");
    }
  }
  throw new LinkedInError("This action is unavailable for the current step.");
}
