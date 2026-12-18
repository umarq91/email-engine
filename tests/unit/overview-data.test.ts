import { describe, expect, it } from "vitest";
import { sampleOverview } from "@/lib/overview-data";

describe("sampleOverview", () => {
  const d = sampleOverview(new Date("2026-12-18T12:00:00Z"));

  it("covers the last 14 days, ending today", () => {
    expect(d.chart).toHaveLength(14);
    expect(d.chart.at(-1)?.day).toBe("2026-12-18");
    expect(d.chart[0].day).toBe("2026-12-05");
  });

  it("is internally consistent", () => {
    expect(d.leads.ready).toBeLessThanOrEqual(d.leads.total);
    expect(d.messages.sentToday).toBeLessThanOrEqual(d.messages.sent);
    expect(d.chart.at(-1)?.sent).toBe(d.messages.sentToday);
  });

  it("never points at a real campaign and says it is sample data", () => {
    for (const c of d.campaigns) {
      expect(c.id.startsWith("sample-")).toBe(true);
      expect(c.name).toMatch(/\(sample\)/);
    }
  });
});
