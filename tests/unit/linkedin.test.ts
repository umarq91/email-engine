import { describe, expect, it } from "vitest";
import {
  advance, canonicalProfile, draftFor, LinkedInError, parseProspects, reviewProspects, supportsMvpCampaign, validateDraft, type Sequence,
} from "@/lib/linkedin";

const ana = "https://www.linkedin.com/in/ana";
const sam = "https://www.linkedin.com/in/sam";
const sequence: Sequence = {
  invite: "",
  message: 'Hi {{first_name | default: "there"}}!',
  followUp: "Could I send a sample?",
  inmailSubject: "For {{full_name}}",
  inmailBody: "How is {{company}}?",
  checkDays: 3,
  followUpDays: 2,
};

describe("LinkedIn prospects", () => {
  it("canonicalizes personal profiles, preserving opaque member IDs", () => {
    expect(canonicalProfile("  http://pk.linkedin.com/in/Ana/?trk=123#ref ")).toBe(ana);
    expect(canonicalProfile("linkedin.com/in/ACoAAAbC")).toBe("https://www.linkedin.com/in/ACoAAAbC");
    expect(canonicalProfile("linkedin.com/in/Éva")).toBe(canonicalProfile("linkedin.com/in/%C3%A9va"));
  });

  it.each([
    "https://linkedin.com.evil.test/in/sam", "https://x@linkedin.com/in/sam",
    "https://www.linkedin.com/company/sam", "linkedin.com/in/../sam",
    "linkedin.com/in/ana%2Fsam", "linkedin.com/in/ana%ZZ", "linkedin.com/in/",
    "javascript:linkedin.com/in/sam", "https://linkedin.com/in/sam/details/",
  ])("rejects %s", (url) => {
    expect(canonicalProfile(url)).toBeNull();
  });

  it("accepts URLs with or without a heading and deduplicates across tracking links", () => {
    const people = parseProspects(`\n${ana}\n linkedin.com/in/Ana/?trk=1\n\n${sam}`);
    expect(people).toEqual(parseProspects(`LinkedIn URL\r\n${ana}\r\n${sam}`));
    expect(people.map((p) => p.profileUrl)).toEqual([ana, sam]);
    expect(people[0]).toMatchObject({ connected: false, email: "" });
  });

  it("accepts aliases, quoted commas, spreadsheet tabs and email normalization", () => {
    expect(parseProspects(`\uFEFFFirst Name,Last Name,URL,Company,Email Address,Connected On\r\nAna,K,${ana},"A, Inc",A@EXAMPLE.com,2026-01-01`))
      .toEqual([{ firstName: "Ana", lastName: "K", company: "A, Inc", email: "a@example.com", profileUrl: ana, connected: true }]);
    expect(parseProspects(`full_name\tprofileUrl\tconnected\nAna de Silva\t${ana}\tyes`)[0])
      .toMatchObject({ firstName: "Ana", lastName: "de Silva", connected: true });
  });

  it.each([
    "", "linkedin_url", "first_name,email\nAna,a@example.com",
    `profile_url,first_name\n${ana},Ana\n${ana}/,Another`,
    `profile_url,email\n${ana},a@example.com\n${sam},A@example.com`,
    `profile_url,linkedin_url\n${ana},${sam}`, `profile_url,email\n${ana},oops`,
    `profile_url,connected\n${ana},maybe`, `profile_url\n${ana}\nexample.com/in/ana`,
    `profile_url,company\n${ana},"Abc`, `profile_url,company\n${ana},A,B`,
    `${ana},sam`, `profile_url,company\n${sam},a\0b`,
  ])("rejects malformed or conflicting imports (%#)", (csv) => {
    expect(() => parseProspects(csv)).toThrow(LinkedInError);
  });

  it("keeps the audience ready when row 210 has an invalid profile", () => {
    const lines = Array.from({ length: 220 }, (_, i) => `${ana}${i},Ana`);
    lines[208] = "https://www.linkedin.com/company/example,Ana";
    const csv = "profile_url,first_name\n" + lines.join("\n");
    const review = reviewProspects(csv);
    expect(review.rows).toHaveLength(219);
    expect(review.skipped).toEqual([expect.objectContaining({ row: 210, category: "invalid_url" })]);
    expect(() => parseProspects(csv)).toThrow(/Row 210/);
    expect(parseProspects(csv, true)).toEqual(review.rows);
  });

  it("groups row issues and keeps the first valid profile without reserving skipped emails", () => {
    const csv = [
      "profile_url,email,connected",
      `${ana},a@example.com,yes`,
      ",,no",
      "https://linkedin.com/company/test,,no",
      `${sam},oops,no`,
      `${sam},s@example.com,maybe`,
      `${ana},a@example.com,yes`,
      `${ana},other@example.com,yes`,
      `${sam},a@example.com,no`,
      `${sam},s@example.com,no,extra`,
      `${sam},s@example.com,no`,
    ].join("\n");
    const review = reviewProspects(csv);
    expect(review.rows.map((p) => p.profileUrl)).toEqual([ana, sam]);
    expect(review.skipped.map((issue) => [issue.row, issue.category])).toEqual([
      [3, "missing_url"], [4, "invalid_url"], [5, "email"], [6, "connected"],
      [7, "duplicate"], [8, "conflict"], [9, "conflict"], [10, "columns"],
    ]);
  });

  it("reviews a bad first pasted URL and refuses an entirely invalid audience", () => {
    expect(reviewProspects(`not-a-url\n${ana}`).skipped[0]).toMatchObject({ row: 1, category: "invalid_url" });
    expect(parseProspects(`not-a-url\n${ana}`, true)[0].profileUrl).toBe(ana);
    expect(() => parseProspects("profile_url\nnot-a-url", true)).toThrow(/No import-ready/);
    expect(() => reviewProspects(`profile_url,company\n${ana},"unclosed`)).toThrow(/quotes/);
  });

  it("enforces the row limit with or without a heading", () => {
    const batch = Array.from({ length: 500 }, (_, i) => ana + i).join("\n");
    expect(parseProspects(batch)).toHaveLength(500);
    expect(() => parseProspects(batch + "\n" + sam)).toThrow(/500/);
    expect(() => parseProspects("profile_url\n" + batch + "\n" + sam)).toThrow(/500/);
  });
});

describe("LinkedIn drafts", () => {
  const p = parseProspects(`profile_url,first_name,company\n${ana},Ana,ABC`)[0];

  it("keeps invite notes optional and personalizes InMail independently from DMs", () => {
    expect(draftFor("invite", sequence, p)).toEqual({ subject: "", body: "" });
    expect(draftFor("inmail", sequence, p)).toEqual({ subject: "For Ana", body: "How is ABC?" });
    expect(draftFor("message", sequence, { ...p, firstName: "" }).body).toBe("Hi there!");
    expect(draftFor("waiting", sequence, p)).toEqual({ subject: "", body: "" });
    expect(draftFor("follow_up", sequence, p).body).toBe(sequence.followUp);
    expect(draftFor("follow_up", { ...sequence, followUp: "" }, p)).toEqual({ subject: "", body: "" });
    expect(draftFor("message", { ...sequence, message: "{{profile_url}}" }, p).body).toBe(ana);
    expect(draftFor("message", { ...sequence, message: "{{firstName}} at {{company}}" }, p).body).toBe("Ana at ABC");
  });

  it("fails on missing data, syntax errors, or oversize rendered content", () => {
    expect(() => draftFor("message", { ...sequence, message: "{{email}}" }, p)).toThrow(/email/);
    expect(() => draftFor("message", { ...sequence, message: "{{company" }, p)).toThrow(/Unclosed/);
    expect(() => draftFor("invite", { ...sequence, invite: "x".repeat(198) + "{{company}}" }, p)).toThrow(/200/);
    expect(() => validateDraft("inmail", { subject: "x".repeat(201), body: "Hello" })).toThrow(/200/);
    expect(() => validateDraft("message", { subject: "", body: "x".repeat(2001) })).toThrow(/2000/);
    expect(() => validateDraft("message", { subject: "Hello", body: "Hi" })).toThrow(LinkedInError);
    expect(() => validateDraft("follow_up", { subject: "", body: "  " })).toThrow(LinkedInError);
  });
});

describe("LinkedIn MVP states", () => {
  const day = (n: number) => new Date(Date.UTC(2026, 1, 1 + n));

  it("requires acceptance, schedules from actual send time, then finishes", () => {
    expect(advance("invite", "sent", sequence, day(0), day(1))).toEqual({ step: "waiting", dueAt: day(4) });
    expect(() => advance("waiting", "sent", sequence, day(4), day(4))).toThrow(LinkedInError);
    expect(advance("waiting", "accepted", sequence, day(4), day(2))).toEqual({ step: "message", dueAt: day(2) });
    expect(advance("message", "sent", sequence, day(2), day(3))).toEqual({ step: "done", dueAt: day(3) });
    expect(() => advance("follow_up", "sent", sequence, day(5), day(5))).toThrow(LinkedInError);
    expect(advance("done", "replied", sequence, day(5), day(6)).step).toBe("replied");
  });

  it("handles existing connections, excludes InMail, and allows factual confirmation after snoozing", () => {
    expect(advance("invite", "accepted", sequence, day(0), day(0)).step).toBe("message");
    expect(advance("message", "sent", { ...sequence, followUp: " " }, day(0), day(0)).step).toBe("done");
    expect(() => advance("inmail", "sent", sequence, day(0), day(0))).toThrow(LinkedInError);
    expect(advance("invite", "sent", sequence, day(2), day(1)).step).toBe("waiting");
    expect(advance("waiting", "snooze", sequence, day(0), day(1))).toEqual({ step: "waiting", dueAt: day(2) });
    expect(() => advance("waiting", "snooze", sequence, day(2), day(1))).toThrow(/due/);
  });

  it("keeps legacy campaigns read-only for outbound actions", () => {
    const basic = { plan: "basic", mode: "connect", sequence: { ...sequence, followUp: "", inmailBody: "", inmailSubject: "" } };
    expect(supportsMvpCampaign(basic)).toBe(true);
    expect(supportsMvpCampaign({ ...basic, plan: "premium" })).toBe(false);
    expect(supportsMvpCampaign({ ...basic, mode: "inmail" })).toBe(false);
    expect(supportsMvpCampaign({ ...basic, sequence })).toBe(false);
  });

  it("stops future tasks immediately and rejects repeated actions", () => {
    expect(advance("follow_up", "replied", sequence, day(2), day(1)).step).toBe("replied");
    expect(advance("message", "stop", sequence, day(2), day(1)).step).toBe("stopped");
    for (const step of ["done", "stopped", "replied"] as const) {
      expect(() => advance(step, "sent", sequence, day(0), day(0))).toThrow(LinkedInError);
    }
    expect(() => advance("message", "accepted", sequence, day(0), day(0))).toThrow(LinkedInError);
  });
});
