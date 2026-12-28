import Papa from "papaparse";
import { canonicalProfile, LinkedInError } from "./linkedin";
import type { Person } from "./linkedin-types";

export type SyncUpdate = { id: string; version: number; event: "accepted" | "replied" };

const headerHint = "Use Connections.csv with URL and Connected On, or messages.csv with Sender Profile URL, Recipient Profile URLs and Date (UTC).";

function utcTimestamp(raw: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d{1,3})?(?: UTC|Z|\+00:00)?$/i.exec(raw);
  if (!match) return NaN;
  const stamp = match[1] + "T" + match[2];
  const time = Date.parse(stamp + (match[3] ?? "") + "Z");
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(stamp) ? time : NaN;
}

// Reject lists even when a tracking parameter on the first URL could hide a second URL.
function singleProfile(value: string) {
  if (value.length > 2048 || /[,;|\s]/.test(value) || /https?:\/\//i.test(value.slice(1))) return null;
  return canonicalProfile(value);
}

/** Runs in the browser. Neither profile data nor message content is part of the return value. */
export function matchLinkedInExport(csv: string, senderUrl: string, people: Person[], now = Date.now()): SyncUpdate[] {
  const sender = canonicalProfile(senderUrl);
  if (!sender) throw new LinkedInError("Check the sender profile URL.");
  const eligible = new Map<string, { person: Person; sentAt: number }>();
  for (const person of people) {
    if (person.blocked || person.handedOffAt || person.step === "stopped" || person.step === "replied") continue;
    const url = canonicalProfile(person.profileUrl);
    if (!url || url === sender) continue;
    const sentAt = person.history.reduce((latest, item) =>
      item.event === "sent" ? Math.max(latest, Date.parse(item.at)) : latest, -Infinity);
    eligible.set(url, { person, sentAt });
  }

  let headers: string[] = [];
  let connections = false;
  let lines = 0;
  const accepted = new Set<string>();
  // Ignore a whole conversation if any row identifies more than two participants.
  const participants = new Map<string, string | null>();
  const replies = new Map<string, string>();
  Papa.parse<string[]>(csv, {
    delimiter: ",",
    skipEmptyLines: "greedy",
    step({ data: row, errors }) {
      if (errors.length) throw new LinkedInError("Check the CSV for unmatched quotes.");
      if (!headers.length) {
        const names = row.map((value) => value.trim().toLowerCase().replace(/[^a-z]/g, ""));
        connections = names.includes("url") && names.includes("connectedon");
        const messages = names.includes("senderprofileurl") && names.includes("recipientprofileurls") &&
          (names.includes("date") || names.includes("dateutc"));
        if (!connections && !messages) {
          if (++lines > 12) throw new LinkedInError(headerHint);
          return; // Connections exports can start with several lines of notes.
        }
        if (connections === messages || names.some((name, i) => name && names.indexOf(name) !== i)) {
          throw new LinkedInError(headerHint);
        }
        headers = names;
        return;
      }
      if (row.length !== headers.length) throw new LinkedInError("Check that every CSV row has the same number of columns.");
      const read = (name: string) => row[headers.indexOf(name)]?.trim() ?? "";
      if (connections) {
        const profile = singleProfile(read("url"));
        const person = profile && eligible.get(profile)?.person;
        if (person && read("connectedon") && !person.connected &&
          !["message", "follow_up", "inmail", "done"].includes(person.step)) {
          accepted.add(person.id);
        }
        return;
      }
      const from = singleProfile(read("senderprofileurl"));
      const to = singleProfile(read("recipientprofileurls"));
      const other = from === sender ? to : to === sender ? from : null;
      const thread = read("conversationid");
      if (thread) {
        const group = /[,;|]/.test(read("to")) || (participants.has(thread) && participants.get(thread) !== other);
        participants.set(thread, group ? null : other);
      }
      if (!from || to !== sender || /[,;|]/.test(read("to"))) return;
      const match = eligible.get(from);
      if (!match || !Number.isFinite(match.sentAt)) return;
      const at = utcTimestamp(read("dateutc") || read("date"));
      if (at > match.sentAt && at <= now) replies.set(thread || "direct:" + from, from);
    },
  });
  if (!headers.length) throw new LinkedInError(headerHint);
  const replied = new Set<string>();
  for (const [thread, profile] of replies) {
    if (participants.has(thread) && participants.get(thread) !== profile) continue;
    replied.add(profile);
  }
  const updates: SyncUpdate[] = [];
  for (const [profile, { person: { id, version } }] of eligible) {
    if (accepted.has(id)) updates.push({ id, version, event: "accepted" });
    else if (replied.has(profile)) updates.push({ id, version, event: "replied" });
  }
  if (updates.length > 500) throw new LinkedInError("Sync up to 500 people at a time.");
  return updates;
}
