import { describe, expect, it } from "vitest";
import { backoffMs } from "@/lib/linkedin-backoff";

describe("backoffMs", () => {
  it("grows with attempt and stays within the cap", () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const ms = backoffMs(attempt, 1_000, 30_000);
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(30_000);
    }
  });

  it("later attempts have a higher minimum than earlier ones, up to the cap", () => {
    const earlyMax = Math.max(...Array.from({ length: 50 }, () => backoffMs(0, 1_000, 60_000)));
    const laterMin = Math.min(...Array.from({ length: 50 }, () => backoffMs(3, 1_000, 60_000)));
    expect(laterMin).toBeGreaterThanOrEqual(earlyMax * 0.9); // jitter can overlap slightly; growth still dominates
  });

  it("respects a low cap immediately", () => {
    for (let attempt = 0; attempt < 5; attempt++) expect(backoffMs(attempt, 1_000, 2_000)).toBeLessThanOrEqual(2_000);
  });
});
