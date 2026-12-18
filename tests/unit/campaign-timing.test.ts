import { expect, it } from "vitest";
import { campaignTiming } from "@/lib/campaign-timing";

const now = new Date("2026-12-18T14:27:37Z");
const campaign = { timezone: "UTC", sendDays: [1,2,3,4,5], dailyLimit: 25, windowStartMinute: 540, windowEndMinute: 1020 };
const sender = { status: "active", nextAvailableAt: new Date("2026-12-18T14:31:19Z"), dailyLimit: 50, used: 1, oldest: null, rateLimitedUntil: null };
const monday = new Date("2026-12-21T09:00:00Z");

it("waits for sender pacing and chooses the first available sender", () => {
  expect(campaignTiming(now, campaign, null, 1, [sender]).next).toEqual(sender.nextAvailableAt);
  expect(campaignTiming(now, campaign, null, 1, [sender, { ...sender, nextAvailableAt: now }]).next).toEqual(now);
});
it("respects closed hours after scheduling or hitting a limit", () => {
  expect(campaignTiming(now, campaign, new Date("2026-12-18T18:00Z"), 1, [sender]).next).toEqual(monday);
  expect(campaignTiming(now, campaign, null, 25, [sender]).next).toEqual(monday);
  expect(campaignTiming(now, campaign, null, 1, [{ ...sender, used: 50, oldest: now.toISOString() }]).next).toEqual(monday);
});
it("does not promise a time for disconnected accounts", () => {
  expect(campaignTiming(now, campaign, null, 1, [{ ...sender, status: "disconnected" }]).next).toBeNull();
});
it("accounts for a temporary provider pause", () => {
  const until = new Date("2026-12-18T16:01Z");
  expect(campaignTiming(now, campaign, null, 1, [{ ...sender, status: "rate_limited", rateLimitedUntil: until }]).next).toEqual(until);
});
