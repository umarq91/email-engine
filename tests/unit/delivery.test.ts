import { expect, it } from "vitest";
import { deliveryPreview, scheduledInstant } from "@/lib/schedule";

const hours = { timezone: "Asia/Karachi", sendDays: [1, 2, 3, 4, 5], windowStartMinute: 540, windowEndMinute: 1020 };
const now = new Date("2026-12-18T05:00:00Z");

it("uses the current time while open, including after a scheduled time has passed", () => {
  expect(deliveryPreview(now, hours, null).next).toEqual(now);
  expect(deliveryPreview(now, hours, new Date(0)).next).toEqual(now);
});

it.each(["2026-12-18T17:00", "2026-12-18T21:00", "2026-12-19T10:00"])("moves %s to Monday morning", (value) => {
  const scheduled = scheduledInstant(value, hours.timezone);
  expect(deliveryPreview(now, hours, scheduled)).toEqual({
    next: new Date("2026-12-21T04:00:00Z"), delayed: true, outsideHours: true,
  });
});

it("respects a later start inside sending hours", () => {
  const scheduled = scheduledInstant("2026-12-18T14:15", hours.timezone);
  expect(deliveryPreview(now, hours, scheduled).next).toEqual(new Date("2026-12-18T09:15:00Z"));
});

it("rejects nonexistent local start times", () => {
  expect(scheduledInstant("2026-03-08T02:30", "America/New_York")).toBeNull();
});
