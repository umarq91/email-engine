/**
 * Guidance for how fast a campaign should send.
 *
 * Mail goes out through ordinary Gmail accounts, not a bulk-mail service. Gmail enforces hard daily caps
 * (published by Google as roughly 500 messages a day for a free account and 2,000 for Google Workspace),
 * and long before a cap is hit, spam filters judge a sender by its habits: sudden volume, bursts, odd hours.
 * These rules are cautious rules of thumb, not guarantees. They never block a campaign; they tell the
 * person what the pace looks like and suggest a safer one.
 */

export type SenderKind = "personal_gmail" | "custom_domain" | "test";

export type PacingAccount = { kind: SenderKind; dailyLimit: number };

export function senderKind(a: { email: string; provider: "gmail" | "smtp" | "test" }): SenderKind {
  if (a.provider === "test") return "test";
  const domain = a.email.split("@")[1]?.toLowerCase() ?? "";
  return domain === "gmail.com" || domain === "googlemail.com" ? "personal_gmail" : "custom_domain";
}

export type PacePreset = { id: "gentle" | "steady" | "brisk"; label: string; dailyLimit: number; intervalSeconds: number; blurb: string };

export const PACE_PRESETS: PacePreset[] = [
  { id: "gentle", label: "Gentle", dailyLimit: 25, intervalSeconds: 300, blurb: "For a personal Gmail, a new address, or a first campaign. About 25 a day, one every 5 minutes." },
  { id: "steady", label: "Steady", dailyLimit: 50, intervalSeconds: 180, blurb: "For an address that already sends and receives mail every day. About 50 a day, one every 3 minutes." },
  { id: "brisk", label: "Brisk", dailyLimit: 100, intervalSeconds: 120, blurb: "Only for an established address with a good record. Watch bounces and replies closely." },
];

export function matchPreset(dailyLimit: number, intervalSeconds: number): PacePreset["id"] | null {
  return PACE_PRESETS.find((p) => p.dailyLimit === dailyLimit && p.intervalSeconds === intervalSeconds)?.id ?? null;
}

/** The preset to suggest first. Personal Gmail is the most cautious: its reputation is the easiest to damage. */
export function recommendedPreset(accounts: PacingAccount[]): PacePreset["id"] {
  if (!accounts.length || accounts.some((a) => a.kind === "personal_gmail")) return "gentle";
  return "steady";
}

export type PaceLevel = "good" | "caution" | "risky";
export type PaceFinding = { level: PaceLevel; text: string };

export type PaceInput = {
  dailyLimit: number;
  intervalSeconds: number;
  windowMinutes: number;
  /** How many weekdays are ticked (1-7). */
  sendDayCount: number;
  weekend: boolean;
  accounts: PacingAccount[];
  leadCount: number;
};

export type PaceResult = {
  level: PaceLevel;
  findings: PaceFinding[];
  /** Emails per sending day from each account, once the campaign limit and account limits are applied. */
  perAccountPerDay: number;
  /** Emails per sending day for the whole campaign. */
  perDay: number;
  sendingDays: number;
  /** Rough calendar days to finish, given the ticked sending days. */
  calendarDays: number;
};

const RANK: Record<PaceLevel, number> = { good: 0, caution: 1, risky: 2 };
const worst = (a: PaceLevel, b: PaceLevel): PaceLevel => (RANK[b] > RANK[a] ? b : a);

// Emails per account per day. Personal Gmail reputations are the easiest to damage, so its bands are tighter.
const BANDS: Record<Exclude<SenderKind, "test">, { good: number; caution: number }> = {
  personal_gmail: { good: 40, caution: 100 },
  custom_domain: { good: 60, caution: 150 },
};

export function evaluatePace(i: PaceInput): PaceResult {
  const real = i.accounts.filter((a) => a.kind !== "test");
  const n = Math.max(1, i.accounts.length);
  const accountCap = i.accounts.reduce((s, a) => s + a.dailyLimit, 0);
  const perDay = Math.max(0, i.accounts.length ? Math.min(i.dailyLimit, accountCap) : i.dailyLimit);
  const perAccountPerDay = Math.ceil(perDay / n);
  const findings: PaceFinding[] = [];
  const add = (level: PaceLevel, text: string) => findings.push({ level, text });

  if (i.accounts.length && !real.length) {
    add("good", "Test mode: emails are written to a local folder and never delivered, so there is no sending risk.");
  } else {
    // Volume, judged against the most cautious account in use.
    const kinds = real.length ? real.map((a) => a.kind) : (["personal_gmail"] as const);
    const strictest = kinds.includes("personal_gmail") ? "personal_gmail" : "custom_domain";
    const band = BANDS[strictest];
    const who = strictest === "personal_gmail" ? "a personal Gmail address" : "an address on your own domain";
    if (perAccountPerDay > 500) {
      add("risky", `${perAccountPerDay} a day from one address is above Gmail's published limit of about 500. Gmail will block the account for a while.`);
    } else if (perAccountPerDay > band.caution) {
      add("risky", `${perAccountPerDay} a day from one address is a lot for ${who}. Cold email at this volume is the usual way to land in spam or get the account restricted.`);
    } else if (perAccountPerDay > band.good) {
      add("caution", `${perAccountPerDay} a day is only safe for ${who} that already sends and receives mail daily. Lower it if this address is new or rarely used.`);
    } else {
      add("good", `${perAccountPerDay} a day from each address is a safe volume for ${who}.`);
    }

    // Spacing.
    if (i.intervalSeconds < 60) add("risky", `One email every ${i.intervalSeconds} seconds looks like a machine. Use at least 2 minutes between emails.`);
    else if (i.intervalSeconds < 120) add("caution", `A gap of ${i.intervalSeconds} seconds is on the fast side. 3 to 5 minutes looks more like a person.`);
    else add("good", "The gap between emails looks natural. It also varies by a few percent each time, so it is never perfectly regular.");

    // Window.
    if (i.windowMinutes < 120 && perDay > 10) add("caution", "Squeezing the emails into under 2 hours makes them arrive in a burst. A working-day window of 6 to 8 hours is gentler.");
    const fits = Math.floor((i.windowMinutes * 60) / Math.max(10, i.intervalSeconds)) * n;
    if (fits < perDay && i.windowMinutes > 0) add("caution", `At this gap the sending day only fits about ${fits} emails a day, so your limit of ${perDay} will not be reached. Allow more hours or shorten the gap.`);
    if (i.weekend) add("caution", "Weekend sending is more likely to look automated, and business emails usually do better on weekdays.");
  }

  const level = findings.reduce<PaceLevel>((l, f) => worst(l, f.level), "good");
  const sendingDays = perDay > 0 && i.leadCount > 0 ? Math.ceil(i.leadCount / perDay) : 0;
  const calendarDays = sendingDays && i.sendDayCount > 0 ? Math.ceil((sendingDays * 7) / i.sendDayCount) : 0;
  return { level, findings, perAccountPerDay, perDay, sendingDays, calendarDays };
}
