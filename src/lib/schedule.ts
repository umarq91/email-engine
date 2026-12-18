/** Time-zone aware sending windows, using only the platform's Intl data. */

export type SendWindow = {
  timezone: string;
  /** Minutes after local midnight, inclusive. */
  windowStartMinute: number;
  /** Minutes after local midnight, exclusive. */
  windowEndMinute: number;
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  sendDays: number[];
};

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    formatters.set(tz, f);
  }
  return f;
}

export function isValidTimezone(tz: string): boolean {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

export function localParts(date: Date, tz: string): LocalParts {
  const parts: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(date)) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday],
  };
}

/** Offset (ms) of `tz` from UTC at instant `date`. */
function offsetMs(date: Date, tz: string): number {
  const p = localParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return asUtc - Math.floor(date.getTime() / 60_000) * 60_000;
}

/** UTC instant of a local wall-clock time in `tz` (DST-safe for the common cases). */
export function zonedTimeToUtc(year: number, month: number, day: number, minuteOfDay: number, tz: string): Date {
  const wall = Date.UTC(year, month - 1, day, Math.floor(minuteOfDay / 60), minuteOfDay % 60);
  let guess = wall - offsetMs(new Date(wall), tz);
  guess = wall - offsetMs(new Date(guess), tz);
  return new Date(guess);
}

export function startOfLocalDay(now: Date, tz: string): Date {
  const p = localParts(now, tz);
  return zonedTimeToUtc(p.year, p.month, p.day, 0, tz);
}

export function isWithinWindow(now: Date, w: SendWindow): boolean {
  const p = localParts(now, w.timezone);
  if (!w.sendDays.includes(p.weekday)) return false;
  const minute = p.hour * 60 + p.minute;
  return minute >= w.windowStartMinute && minute < w.windowEndMinute;
}

/** Next instant (>= now) at which the window is open, or null if no send days are configured. */
export function nextWindowOpen(now: Date, w: SendWindow): Date | null {
  if (isWithinWindow(now, w)) return now;
  if (!w.sendDays.length) return null;
  const today = localParts(now, w.timezone);
  for (let offset = 0; offset <= 7; offset++) {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const candidate = zonedTimeToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), w.windowStartMinute, w.timezone);
    if (candidate.getTime() > now.getTime() && isWithinWindow(candidate, w)) return candidate;
  }
  return null;
}

/** "09:30" ↔ 570 */
export function minuteToHHMM(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function hhmmToMinute(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

/** Multiply by a factor in [1 - spread, 1 + spread] so sends never fall on a fixed beat. */
export function withJitter(seconds: number, spread = 0.15, rand: () => number = Math.random): number {
  return Math.round(seconds * (1 - spread + rand() * spread * 2));
}

export const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type FinishEstimate = { kind: "duration"; seconds: number } | { kind: "days"; days: number } | { kind: "none" };

/**
 * Rough time to send `remaining` messages. Each account sends one message per max(campaign
 * interval, account interval); the campaign daily cap and the window length limit each day.
 * The daily cap is a ceiling, not a rate, so a small backlog finishes in minutes.
 */
export function estimateFinish(input: {
  remaining: number;
  campaignIntervalSeconds: number;
  dailyLimit: number;
  windowMinutes: number;
  accounts: { dailyLimit: number; minIntervalSeconds: number }[];
}): FinishEstimate {
  const { remaining, accounts } = input;
  if (remaining <= 0 || !accounts.length) return { kind: "none" };
  const perSecond = accounts.reduce((r, a) => r + 1 / Math.max(input.campaignIntervalSeconds, a.minIntervalSeconds), 0);
  const perDay = Math.min(
    input.dailyLimit,
    accounts.reduce((n, a) => n + a.dailyLimit, 0),
    Math.floor(input.windowMinutes * 60 * perSecond),
  );
  if (perDay <= 0) return { kind: "none" };
  if (remaining <= perDay) return { kind: "duration", seconds: Math.ceil(remaining / perSecond) };
  return { kind: "days", days: Math.ceil(remaining / perDay) };
}

/** The scheduled time is a lower bound. Dispatch still observes the weekly hours. */
export function scheduledInstant(value: string, timezone: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const date = zonedTimeToUtc(+m[1], +m[2], +m[3], +m[4] * 60 + +m[5], timezone);
  const p = localParts(date, timezone);
  return p.year === +m[1] && p.month === +m[2] && p.day === +m[3] &&
    p.hour === +m[4] && p.minute === +m[5] ? date : null;
}

export function deliveryPreview(now: Date, window: SendWindow, scheduled: Date | null) {
  const earliest = scheduled && scheduled > now ? scheduled : now;
  const next = nextWindowOpen(earliest, window);
  return { next, outsideHours: !isWithinWindow(earliest, window), delayed: earliest > now };
}
