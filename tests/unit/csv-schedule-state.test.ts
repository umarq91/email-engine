import { describe, expect, it } from "vitest";
import { escapeCsvCell, toCsv } from "@/lib/csv";
import { estimateFinish, hhmmToMinute, isWithinWindow, nextWindowOpen, startOfLocalDay, withJitter, zonedTimeToUtc } from "@/lib/schedule";
import { canTransitionCampaign, canTransitionMessage, messageSourcesFor } from "@/server/sending/state";

describe("CSV export", () => {
  it.each(["=SUM(A1)", "+1", "-1+1", "@cmd", "\tx", "\rx"])("neutralises formula %j", (v) => {
    expect(escapeCsvCell(v).replace(/^"/, "").startsWith("'")).toBe(true);
  });
  it("quotes per RFC 4180", () => {
    expect(escapeCsvCell('a,"b"')).toBe('"a,""b"""');
    expect(escapeCsvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(escapeCsvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [[1, "=x"]])).toBe("a,b\r\n1,'=x\r\n");
  });
});

describe("sending windows", () => {
  const w = { timezone: "America/New_York", windowStartMinute: 9 * 60, windowEndMinute: 17 * 60, sendDays: [1, 2, 3, 4, 5] };

  it("respects the campaign timezone", () => {
    // Tue 2026-03-03 14:30 UTC = 09:30 in New York (EST)
    expect(isWithinWindow(new Date("2026-03-03T14:30:00Z"), w)).toBe(true);
    // 13:30 UTC = 08:30 in New York
    expect(isWithinWindow(new Date("2026-03-03T13:30:00Z"), w)).toBe(false);
    // End is exclusive: 22:00 UTC = 17:00 NY
    expect(isWithinWindow(new Date("2026-03-03T22:00:00Z"), w)).toBe(false);
  });

  it("respects send days", () => {
    // Sat 2026-03-07 15:00 UTC = 10:00 NY Saturday
    expect(isWithinWindow(new Date("2026-03-07T15:00:00Z"), w)).toBe(false);
  });

  it("handles DST (EDT is UTC-4)", () => {
    expect(isWithinWindow(new Date("2026-07-07T13:30:00Z"), w)).toBe(true); // 09:30 EDT
    expect(zonedTimeToUtc(2026, 7, 7, 9 * 60, "America/New_York").toISOString()).toBe("2026-07-07T13:00:00.000Z");
    expect(zonedTimeToUtc(2026, 1, 7, 9 * 60, "America/New_York").toISOString()).toBe("2026-01-07T14:00:00.000Z");
  });

  it("computes the local start of day", () => {
    expect(startOfLocalDay(new Date("2026-03-03T03:00:00Z"), "America/New_York").toISOString()).toBe("2026-03-02T05:00:00.000Z");
    expect(startOfLocalDay(new Date("2026-03-03T03:00:00Z"), "Asia/Tokyo").toISOString()).toBe("2026-03-02T15:00:00.000Z");
  });

  it("finds the next opening", () => {
    // Friday 23:00 UTC (18:00 EST) → Monday 09:00 NY. DST starts Sun 8 March, so that is 13:00 UTC.
    expect(nextWindowOpen(new Date("2026-03-06T23:00:00Z"), w)?.toISOString()).toBe("2026-03-09T13:00:00.000Z");
    // Before the window on a weekday → same day 09:00 EST
    expect(nextWindowOpen(new Date("2026-03-03T12:00:00Z"), w)?.toISOString()).toBe("2026-03-03T14:00:00.000Z");
    expect(nextWindowOpen(new Date(), { ...w, sendDays: [] })).toBeNull();
  });

  it("parses times and jitters within bounds", () => {
    expect(hhmmToMinute("09:30")).toBe(570);
    expect(hhmmToMinute("25:00")).toBeNull();
    expect(withJitter(100, 0.15, () => 0)).toBe(85);
    expect(withJitter(100, 0.15, () => 1)).toBe(115);
  });
});

describe("state machine", () => {
  it("never leaves sent", () => {
    for (const to of ["pending", "approved", "queued", "sending", "failed", "skipped"] as const) expect(canTransitionMessage("sent", to)).toBe(false);
  });
  it("only queues approved messages", () => {
    expect(messageSourcesFor("queued")).toEqual(["approved", "sending"]);
    expect(canTransitionMessage("pending", "queued")).toBe(false);
    expect(canTransitionMessage("rejected", "queued")).toBe(false);
  });
  it("only sends claimed (queued) messages", () => {
    expect(messageSourcesFor("sending")).toEqual(["queued"]);
    expect(messageSourcesFor("sent")).toEqual(["sending"]);
  });
  it("campaign lifecycle", () => {
    expect(canTransitionCampaign("draft", "sending")).toBe(false);
    expect(canTransitionCampaign("approved", "sending")).toBe(true);
    expect(canTransitionCampaign("sending", "paused")).toBe(true);
    expect(canTransitionCampaign("paused", "sending")).toBe(true);
    expect(canTransitionCampaign("cancelled", "sending")).toBe(false);
  });
});

describe("finish estimate", () => {
  const base = { campaignIntervalSeconds: 10, dailyLimit: 50, windowMinutes: 24 * 60, accounts: [{ dailyLimit: 500, minIntervalSeconds: 10 }] };
  it("a small backlog finishes at the sending pace, not spread over the day", () => {
    expect(estimateFinish({ ...base, remaining: 1 })).toEqual({ kind: "duration", seconds: 10 });
    expect(estimateFinish({ ...base, remaining: 30, accounts: [...base.accounts, { dailyLimit: 500, minIntervalSeconds: 10 }] })).toEqual({ kind: "duration", seconds: 150 });
  });
  it("the stricter interval wins", () => {
    expect(estimateFinish({ ...base, remaining: 2, accounts: [{ dailyLimit: 500, minIntervalSeconds: 60 }] })).toEqual({ kind: "duration", seconds: 120 });
  });
  it("counts sending days when the backlog exceeds a day's capacity", () => {
    expect(estimateFinish({ ...base, remaining: 120 })).toEqual({ kind: "days", days: 3 });
    // A 1-hour window at one per 180 s fits 20 a day.
    expect(estimateFinish({ ...base, campaignIntervalSeconds: 180, windowMinutes: 60, remaining: 45 })).toEqual({ kind: "days", days: 3 });
  });
  it("nothing to estimate", () => {
    expect(estimateFinish({ ...base, remaining: 0 }).kind).toBe("none");
    expect(estimateFinish({ ...base, remaining: 5, accounts: [] }).kind).toBe("none");
  });
});
