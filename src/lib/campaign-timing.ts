import { isWithinWindow, localParts, nextWindowOpen, zonedTimeToUtc, type SendWindow } from "./schedule";

type Sender = {
  status: string;
  nextAvailableAt: Date;
  rateLimitedUntil: Date | null;
  dailyLimit: number;
  used: number;
  oldest: string | null;
};

export function campaignTiming(now: Date, campaign: SendWindow & { dailyLimit: number }, scheduled: Date | null, today: number, accounts: Sender[]) {
  const reasons: string[] = [];
  let earliest = now;
  if (scheduled && scheduled > now) {
    earliest = scheduled;
    reasons.push("Your chosen start time hasn’t arrived yet.");
  }
  if (today >= campaign.dailyLimit) {
    const p = localParts(now, campaign.timezone);
    const reset = zonedTimeToUtc(p.year, p.month, p.day + 1, 0, campaign.timezone);
    if (reset > earliest) {
      earliest = reset;
      reasons.push("The campaign has used today’s allowance. It resets at midnight in the campaign time zone.");
    }
  }
  const slots = accounts.flatMap((a) => {
    const limited = a.status === "rate_limited" && a.rateLimitedUntil;
    if (!limited && a.status !== "active") return [];
    let time = a.nextAvailableAt;
    let reason = "The sender is waiting between emails.";
    if (limited && limited > time) {
      time = limited;
      reason = "The email provider temporarily limited sending.";
    }
    if (a.used >= a.dailyLimit) {
      if (!a.oldest || a.used > a.dailyLimit) return [];
      const reset = new Date(Date.parse(a.oldest) + 86400000);
      if (reset > time) {
        time = reset;
        reason = "The sender has reached its 24-hour limit. Capacity returns as earlier emails age out.";
      }
    }
    return [{ time, reason }];
  }).sort((a, b) => +a.time - +b.time);
  if (!slots.length) return { next: null, reasons: [accounts.some((a) => a.status === "active")
    ? "The sender’s 24-hour allowance is full. Check back after queued emails finish or capacity returns."
    : "Choose an active sending account to continue."] };
  if (slots[0].time > earliest) {
    earliest = slots[0].time;
    reasons.push(slots[0].reason);
  }
  if (!isWithinWindow(earliest, campaign)) reasons.push("That time is outside sending hours. The next open day and time are used instead.");
  return { next: nextWindowOpen(earliest, campaign), reasons };
}
