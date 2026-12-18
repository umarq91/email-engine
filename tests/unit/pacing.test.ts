import { describe, expect, it } from "vitest";
import { evaluatePace, matchPreset, PACE_PRESETS, recommendedPreset, senderKind, type PaceInput } from "@/lib/pacing";

const base: PaceInput = {
  dailyLimit: 25,
  intervalSeconds: 300,
  windowMinutes: 480,
  sendDayCount: 5,
  weekend: false,
  accounts: [{ kind: "personal_gmail", dailyLimit: 100 }],
  leadCount: 100,
};

describe("senderKind", () => {
  it("tells personal Gmail, custom domains and test accounts apart", () => {
    expect(senderKind({ email: "a@gmail.com", provider: "gmail" })).toBe("personal_gmail");
    expect(senderKind({ email: "a@GoogleMail.com", provider: "gmail" })).toBe("personal_gmail");
    expect(senderKind({ email: "a@clipweavr.com", provider: "gmail" })).toBe("custom_domain");
    expect(senderKind({ email: "a@gmail.com", provider: "test" })).toBe("test");
  });
});

describe("presets", () => {
  it("recommends the gentlest preset whenever a personal Gmail is involved", () => {
    expect(recommendedPreset([])).toBe("gentle");
    expect(recommendedPreset([{ kind: "personal_gmail", dailyLimit: 100 }, { kind: "custom_domain", dailyLimit: 100 }])).toBe("gentle");
    expect(recommendedPreset([{ kind: "custom_domain", dailyLimit: 100 }])).toBe("steady");
  });
  it("recognises a preset only when both numbers match", () => {
    expect(matchPreset(25, 300)).toBe("gentle");
    expect(matchPreset(25, 180)).toBeNull();
    expect(PACE_PRESETS.every((p) => p.dailyLimit <= 100 && p.intervalSeconds >= 120)).toBe(true);
  });
});

describe("evaluatePace", () => {
  it("calls the gentle preset on a personal Gmail good", () => {
    const r = evaluatePace(base);
    expect(r.level).toBe("good");
    expect(r.perDay).toBe(25);
    expect(r.sendingDays).toBe(4);
    expect(r.calendarDays).toBe(6);
  });

  it("warns, then flags risk, as volume grows on a personal Gmail", () => {
    expect(evaluatePace({ ...base, dailyLimit: 60 }).level).toBe("caution");
    expect(evaluatePace({ ...base, dailyLimit: 150, accounts: [{ kind: "personal_gmail", dailyLimit: 500 }] }).level).toBe("risky");
  });

  it("allows more on an address on its own domain", () => {
    const acct = [{ kind: "custom_domain" as const, dailyLimit: 500 }];
    expect(evaluatePace({ ...base, dailyLimit: 50, accounts: acct }).level).toBe("good");
    expect(evaluatePace({ ...base, dailyLimit: 50, accounts: [{ kind: "personal_gmail", dailyLimit: 500 }] }).level).toBe("caution");
  });

  it("spreads the load across several accounts", () => {
    const two = [{ kind: "personal_gmail" as const, dailyLimit: 100 }, { kind: "personal_gmail" as const, dailyLimit: 100 }];
    const r = evaluatePace({ ...base, dailyLimit: 60, accounts: two });
    expect(r.perAccountPerDay).toBe(30);
    expect(r.level).toBe("good");
  });

  it("applies the account's own daily limit when it is lower than the campaign's", () => {
    const r = evaluatePace({ ...base, dailyLimit: 200, accounts: [{ kind: "personal_gmail", dailyLimit: 30 }] });
    expect(r.perDay).toBe(30);
    expect(r.level).toBe("good");
  });

  it("flags a machine-like gap and a squeezed window", () => {
    expect(evaluatePace({ ...base, intervalSeconds: 20 }).level).toBe("risky");
    expect(evaluatePace({ ...base, intervalSeconds: 90 }).level).toBe("caution");
    const squeezed = evaluatePace({ ...base, windowMinutes: 60, intervalSeconds: 300 });
    expect(squeezed.findings.some((f) => /only fits about 12/.test(f.text))).toBe(true);
  });

  it("flags more than Gmail's published daily limit", () => {
    const r = evaluatePace({ ...base, dailyLimit: 800, accounts: [{ kind: "custom_domain", dailyLimit: 2000 }] });
    expect(r.level).toBe("risky");
    expect(r.findings.some((f) => /500/.test(f.text))).toBe(true);
  });

  it("treats weekend sending as a caution", () => {
    expect(evaluatePace({ ...base, weekend: true }).level).toBe("caution");
  });

  it("is always fine in test mode", () => {
    const r = evaluatePace({ ...base, dailyLimit: 2000, intervalSeconds: 10, accounts: [{ kind: "test", dailyLimit: 5000 }] });
    expect(r.level).toBe("good");
  });

  it("assumes the cautious case when no account is picked yet", () => {
    expect(evaluatePace({ ...base, dailyLimit: 60, accounts: [] }).level).toBe("caution");
  });

  it("estimates nothing when there are no leads", () => {
    expect(evaluatePace({ ...base, leadCount: 0 }).calendarDays).toBe(0);
  });
});
