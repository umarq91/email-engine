import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { campaignLeads, campaigns, leadImportItems, leadImports, suppressions } from "@/server/db/schema";
import { leadWhere } from "@/server/leads";
import { addLeadsToCampaign, approveAndStartCampaign, approveMessages, CampaignError, createCampaign, generateMessages } from "@/server/campaigns";
import { chipsForIds, MAX_LEADS_AT_CREATE, pickerLeads, previewSource } from "@/server/campaign-leads";
import { createAccount, createLeads, createUser, middayZone, resetDb, setupCampaign } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const settings = (over: Record<string, unknown> = {}) => ({
  name: "C",
  templateId: null,
  sendingAccountIds: [],
  timezone: middayZone(),
  windowStart: "00:00",
  windowEnd: "23:59",
  sendDays: [1, 2, 3, 4, 5, 6, 7],
  dailyLimit: 25,
  intervalSeconds: 300,
  ...over,
});

describe("lead summaries for the new-campaign page", () => {
  it("labels each lead with why it will or will not be emailed", async () => {
    const rows = await createLeads(0, [
      { email: "ok@a.io", emailValid: true, firstName: "Ok", company: "A", flags: [] },
      { email: "gap@a.io", emailValid: true, company: "A", flags: ["missing_first_name"] },
      { email: "blocked@a.io", emailValid: true, firstName: "B", company: "A", flags: [] },
      { email: "out@a.io", emailValid: true, excluded: true, firstName: "O", company: "A", flags: [] },
      { email: "bad@a", emailValid: false, flags: ["invalid_email"] },
    ]);
    await db.insert(suppressions).values({ kind: "email", value: "blocked@a.io", reason: "manual" });
    const chips = await chipsForIds(rows.map((r) => r.id));
    const by = Object.fromEntries(chips.map((c) => [c.email, c]));
    expect(by["ok@a.io"].status).toBe("ready");
    expect(by["gap@a.io"]).toMatchObject({ status: "missing_data", note: "No first name" });
    expect(by["blocked@a.io"].status).toBe("suppressed");
    expect(by["out@a.io"].status).toBe("excluded");
    expect(by["bad@a"].status).toBe("invalid");
  });

  it("previews an import's leads, leaving out invalid and excluded ones", async () => {
    const user = await createUser();
    const rows = await createLeads(0, [
      { email: "a@a.io", emailValid: true, firstName: "A" },
      { email: "b@a.io", emailValid: true, excluded: true },
      { email: "c@a.io", emailValid: false },
    ]);
    const [imp] = await db.insert(leadImports).values({ fileName: "f.csv", fileType: "csv", columnMapping: {}, duplicateStrategy: "skip", totalRows: 3, createdBy: user.id, status: "completed" }).returning();
    await db.insert(leadImportItems).values(rows.map((r, i) => ({ importId: imp.id, leadId: r.id, outcome: "created", rowNumber: i + 2 })));
    const p = await previewSource({ kind: "import", importId: imp.id });
    expect(p.chips.map((c) => c.email)).toEqual(["a@a.io"]);
    expect(p.total).toBe(1);
    expect(p.truncated).toBe(false);
  });

  it("lists only addable leads in the picker, and searches them", async () => {
    await createLeads(0, [
      { email: "jane@acme.io", emailValid: true, firstName: "Jane", company: "Acme" },
      { email: "bob@zed.io", emailValid: true, firstName: "Bob", company: "Zed" },
      { email: "nope@zed.io", emailValid: true, excluded: true },
    ]);
    await db.insert(suppressions).values({ kind: "domain", value: "zed.io", reason: "manual" });
    const all = await pickerLeads({ page: 1, pageSize: 25 });
    expect(all.rows.map((r) => r.email)).toEqual(["jane@acme.io"]);
    const found = await pickerLeads({ q: "acme", page: 1, pageSize: 25 });
    expect(found.total).toBe(1);
  });
});

describe("creating a campaign from explicit lead ids", () => {
  it("adds only leads that exist, are valid and are not excluded", async () => {
    const user = await createUser();
    const rows = await createLeads(0, [
      { email: "a@a.io", emailValid: true },
      { email: "b@a.io", emailValid: true, excluded: true },
      { email: "c@a.io", emailValid: false },
    ]);
    const c = await createCampaign(settings(), { kind: "ids", ids: [...rows.map((r) => r.id), "00000000-0000-4000-8000-000000000000"] }, user.id);
    const included = await db.select().from(campaignLeads).where(eq(campaignLeads.campaignId, c.id));
    expect(included).toHaveLength(1);
    expect(included[0].leadId).toBe(rows[0].id);
  });

  it("creates an empty campaign for an empty list", async () => {
    const user = await createUser();
    const c = await createCampaign(settings(), { kind: "ids", ids: [] }, user.id);
    expect(await db.select().from(campaignLeads).where(eq(campaignLeads.campaignId, c.id))).toHaveLength(0);
  });

  it("keeps a generous but finite limit for one creation", () => {
    expect(MAX_LEADS_AT_CREATE).toBeGreaterThanOrEqual(1000);
  });
});

describe("approve and start", () => {
  it("approves a reviewed campaign and starts it in one step", async () => {
    const { campaign, user } = await setupCampaign({ approve: false });
    await approveMessages(campaign.id, { filter: "pending" }, user.id);
    const started = await approveAndStartCampaign(campaign.id, user.id);
    expect(started.status).toBe("sending");
  });

  it("schedules instead when the start time is in the future", async () => {
    const future = new Date(Date.now() + 3 * 86400_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const { campaign, user } = await setupCampaign({
      approve: false,
      campaign: { timezone: "UTC", scheduledAt: `${future.getUTCFullYear()}-${pad(future.getUTCMonth() + 1)}-${pad(future.getUTCDate())}T09:00` },
    });
    await approveMessages(campaign.id, { filter: "pending" }, user.id);
    expect((await approveAndStartCampaign(campaign.id, user.id)).status).toBe("scheduled");
  });

  it("never sends anything that was not approved: with nothing approved it refuses and changes nothing", async () => {
    const { campaign, user } = await setupCampaign({ approve: false });
    await expect(approveAndStartCampaign(campaign.id, user.id)).rejects.toBeInstanceOf(CampaignError);
    const [row] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
    expect(row.status).toBe("ready_for_review");
  });

  it("explains when approval worked but sending could not start", async () => {
    const user = await createUser();
    const account = await createAccount({ status: "disconnected" });
    const [lead] = await createLeads(1);
    const { emailTemplates } = await import("@/server/db/schema");
    const [t] = await db.insert(emailTemplates).values({ name: "T", subject: "Hi {{first_name}}", body: "Hello" }).returning();
    const c = await createCampaign(settings({ templateId: t.id, sendingAccountIds: [account.id] }), { kind: "ids", ids: [lead.id] }, user.id);
    await generateMessages(c.id, user.id);
    await approveMessages(c.id, { filter: "pending" }, user.id);
    await expect(approveAndStartCampaign(c.id, user.id)).rejects.toThrow(/approved but could not start/);
    const [row] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
    expect(row.status).toBe("approved");
  });
});

it("enrolls the filtered preview once and skips excluded leads", async () => {
  const user = await createUser();
  const rows = await createLeads(0, [
    { email: "match1@a.io", emailValid: true },
    { email: "match2@a.io", emailValid: true, excluded: true },
    { email: "other@a.io", emailValid: true },
  ]);
  const params = { q: "match" };
  const preview = await previewSource({ kind: "matching", params });
  expect(preview.chips.map((chip) => chip.id)).toEqual([rows[0].id]);
  const campaign = await createCampaign(settings(), { kind: "none" }, user.id);
  const source = { kind: "filter" as const, where: leadWhere(params) };
  expect(await addLeadsToCampaign(campaign.id, source, user.id)).toBe(1);
  expect(await addLeadsToCampaign(campaign.id, source, user.id)).toBe(0);
  const saved = await db.select().from(campaignLeads).where(eq(campaignLeads.campaignId, campaign.id));
  expect(saved.map((row) => row.leadId)).toEqual([rows[0].id]);
});

it("stores a relative delay as a fixed instant when the draft is saved", async () => {
  const user = await createUser();
  const before = Date.now();
  const draft = await createCampaign(settings({ delayMinutes: 90 }), { kind: "none" }, user.id);
  expect(draft.scheduledAt?.getTime()).toBeGreaterThanOrEqual(before + 5400000);
  expect(draft.scheduledAt?.getTime()).toBeLessThanOrEqual(Date.now() + 5400000);
});

it("creates review messages atomically and leaves no draft on a blocked review", async () => {
  const user = await createUser();
  const { emailTemplates } = await import("@/server/db/schema");
  const [t] = await db.insert(emailTemplates).values({ name: "Intro", subject: "Hello", body: "Welcome" }).returning();
  const [lead] = await createLeads(1);
  const audience = { kind: "ids" as const, ids: [lead.id] };
  const input = settings({ templateId: t.id });
  await expect(createCampaign(settings(), audience, user.id, true)).rejects.toThrow(/template/);
  await expect(createCampaign(input, { kind: "none" }, user.id, true)).rejects.toThrow(/eligible lead/);
  await db.insert(suppressions).values({ kind: "email", value: lead.email, reason: "manual" });
  await expect(createCampaign(input, audience, user.id, true)).rejects.toThrow(/eligible lead/);
  expect(await db.select().from(campaigns)).toHaveLength(0);
  await db.delete(suppressions).where(eq(suppressions.value, lead.email));
  const ready = await createCampaign(input, audience, user.id, true);
  expect(ready.status).toBe("ready_for_review");
  expect(ready.generatedAt).toBeTruthy();
});
