import { describe, expect, it } from "vitest";
import { accountReadiness, type ReadinessInput } from "@/lib/readiness";

const rel = () => "just now";
const base: ReadinessInput = {
  provider: "gmail",
  status: "active",
  displayName: "Jamie from Acme",
  lastTestAt: new Date(),
  lastTestError: null,
  workerOnline: true,
};
const check = (r: ReturnType<typeof accountReadiness>, id: string) => r.checks.find((c) => c.id === id)!;

describe("account readiness", () => {
  it("is ready only when login, test email and worker all pass", () => {
    expect(accountReadiness(base, rel).ready).toBe(true);
    expect(accountReadiness({ ...base, lastTestAt: null }, rel).ready).toBe(false);
    expect(accountReadiness({ ...base, workerOnline: false }, rel).ready).toBe(false);
    expect(accountReadiness({ ...base, status: "reauth_required" }, rel).ready).toBe(false);
  });

  it("a failed test email is not ready and shows Gmail's error", () => {
    const r = accountReadiness({ ...base, lastTestError: "Google rejected the app password." }, rel);
    expect(r.ready).toBe(false);
    expect(check(r, "test").detail).toContain("Google rejected the app password.");
    expect(r.firstProblem).toContain("Google rejected the app password.");
  });

  it("a missing From name is advice and does not block readiness", () => {
    const r = accountReadiness({ ...base, displayName: "  " }, rel);
    expect(r.ready).toBe(true);
    expect(check(r, "name")).toMatchObject({ ok: false, level: "advice" });
  });

  it("untested accounts say so plainly", () => {
    expect(check(accountReadiness({ ...base, lastTestAt: null }, rel), "test").detail).toMatch(/not tested yet/i);
  });
});
