import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { approveMessages, cancelCampaign, CampaignError, editMessage, generateMessages, pauseCampaign, resetMessageToTemplate, resumeCampaign, retryFailedMessage, startCampaign } from "@/server/campaigns";
import { closeDb, db } from "@/server/db";
import { appSettings, campaigns, generatedMessages, sendingAccounts, sendingJobs, sendingLogs, suppressions } from "@/server/db/schema";
import { dispatchTick, STUCK_SENDING_MS } from "@/server/sending/dispatcher";
import { processSendJob, RetryableSendError } from "@/server/sending/processor";
import { SendError, setProviderOverride } from "@/server/sending/providers";
import { fakeProvider, freeAccount, memoryQueue, messagesOf, resetDb, setupCampaign, statusCounts, tickAndProcess } from "./helpers";

beforeEach(async () => {
  setProviderOverride(null);
  await resetDb();
});
afterAll(async () => {
  setProviderOverride(null);
  await closeDb();
});

describe("approval gate", () => {
  it("never queues messages that were not approved", async () => {
    const { campaign, user } = await setupCampaign({ leadCount: 3, approve: false });
    const msgs = await messagesOf(campaign.id);
    await approveMessages(campaign.id, { ids: [msgs[0].id] }, user.id);
    const { markCampaignApproved } = await import("@/server/campaigns");
    await markCampaignApproved(campaign.id, user.id);
    await startCampaign(campaign.id, user.id);
    const fake = fakeProvider();

    for (let i = 0; i < 5; i++) {
      await tickAndProcess();
      await db.update(sendingAccounts).set({ nextAvailableAt: new Date(0) });
    }
    expect(fake.sends.map((s) => s.messageId)).toEqual([msgs[0].id]);
    expect(await statusCounts(campaign.id)).toEqual({ sent: 1, pending: 2 });
  });

  it("the database refuses to queue or send an unapproved message", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1, approve: false });
    const [m] = await messagesOf(campaign.id);
    await expect(db.update(generatedMessages).set({ status: "queued" }).where(eq(generatedMessages.id, m.id))).rejects.toThrow();
    await expect(db.update(generatedMessages).set({ status: "sent", sentAt: new Date() }).where(eq(generatedMessages.id, m.id))).rejects.toThrow();
  });

  it("does not approve messages with missing variables in bulk", async () => {
    const { campaign, user } = await setupCampaign({
      leadCount: 2,
      approve: false,
      template: { subject: "Hi {{first_name}}", body: "Re: {{website}}" },
    });
    const r = await approveMessages(campaign.id, { filter: "pending" }, user.id);
    expect(r).toEqual({ approved: 0, blocked: 2 });
  });

  it("editing an approved message withdraws its approval and never touches the template", async () => {
    const { campaign, user, template } = await setupCampaign({ leadCount: 2, approve: true, start: false });
    const [m] = await messagesOf(campaign.id);
    expect(m.status).toBe("approved");
    const edited = await editMessage(m.id, { subject: "Custom subject", body: "Custom body" }, user.id);
    expect(edited.status).toBe("pending");
    expect(edited.approvedAt).toBeNull();
    expect(edited.isEdited).toBe(true);

    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
    expect(c.subjectTemplate).toBe(template.subject);
    // Regenerating keeps the edit
    await generateMessages(campaign.id, user.id);
    const [again] = await db.select().from(generatedMessages).where(eq(generatedMessages.id, m.id));
    expect(again.subject).toBe("Custom subject");
    // Reset re-renders from the snapshot and still requires approval
    const reset = await resetMessageToTemplate(m.id, user.id);
    expect(reset.subject).toBe(`Hi ${"Lead"}${reset.toEmail.match(/lead(\d+)/)![1]}`);
    expect(reset.status).toBe("pending");
    await expect(editMessage(m.id, { subject: "Hi {{first_name}}", body: "x" }, user.id)).rejects.toBeInstanceOf(CampaignError);
  });
});

describe("sender identity", () => {
  it("real (Gmail) campaigns cannot start without a company name and postal address", async () => {
    const { campaign, user } = await setupCampaign({ leadCount: 1, start: false, account: { provider: "gmail" } });
    await db.insert(appSettings).values({ id: 1 }).onConflictDoUpdate({ target: appSettings.id, set: { companyName: "", postalAddress: "" } });
    await expect(startCampaign(campaign.id, user.id)).rejects.toThrow(/postal address/);
    await db.update(appSettings).set({ companyName: "Acme Ltd", postalAddress: "1 Main St, London" });
    await expect(startCampaign(campaign.id, user.id)).resolves.toMatchObject({ status: "sending" });
  });

  it("an own-domain (SMTP) mailbox is held to the same rule as Gmail", async () => {
    const { campaign, user } = await setupCampaign({ leadCount: 1, start: false, account: { provider: "smtp", authMethod: "password", email: "info@clip.test", smtpHost: "mail.clip.test", smtpPort: 465 } });
    await db.insert(appSettings).values({ id: 1 }).onConflictDoUpdate({ target: appSettings.id, set: { companyName: "", postalAddress: "" } });
    await expect(startCampaign(campaign.id, user.id)).rejects.toThrow(/postal address/);
  });

  it("test-only campaigns may start without them (nothing is delivered)", async () => {
    const { campaign, user } = await setupCampaign({ leadCount: 1, start: false });
    await expect(startCampaign(campaign.id, user.id)).resolves.toMatchObject({ status: "sending" });
  });
});

describe("pacing and limits", () => {
  it("queues at most one message per account per tick and respects the interval (no bursts)", async () => {
    const { campaign, account } = await setupCampaign({ leadCount: 5, campaign: { intervalSeconds: 120 } });
    fakeProvider();
    const t0 = new Date();
    const first = await tickAndProcess(t0);
    expect(first.jobs).toHaveLength(1);

    // Same moment and 60 s later: interval not yet elapsed → nothing queued.
    expect((await tickAndProcess(t0)).jobs).toHaveLength(0);
    expect((await tickAndProcess(new Date(t0.getTime() + 60_000))).jobs).toHaveLength(0);

    const [acc] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, account.id));
    // 120 s with jitter at random()=0.5 → exactly 120 s.
    expect(acc.nextAvailableAt.getTime()).toBe(t0.getTime() + 120_000);
    expect((await tickAndProcess(new Date(t0.getTime() + 121_000))).jobs).toHaveLength(1);
    expect((await statusCounts(campaign.id)).sent).toBe(2);
  });

  it("uses the larger of the account and campaign intervals", async () => {
    const { account } = await setupCampaign({ leadCount: 2, campaign: { intervalSeconds: 30 }, account: { minIntervalSeconds: 300 } });
    fakeProvider();
    const t0 = new Date();
    await tickAndProcess(t0);
    const [acc] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, account.id));
    expect(acc.nextAvailableAt.getTime()).toBe(t0.getTime() + 300_000);
  });

  it("stops at the campaign daily limit", async () => {
    const { campaign, account } = await setupCampaign({ leadCount: 5, campaign: { dailyLimit: 2 } });
    fakeProvider();
    for (let i = 0; i < 5; i++) {
      await tickAndProcess();
      await freeAccount(account.id);
    }
    expect(await statusCounts(campaign.id)).toEqual({ sent: 2, approved: 3 });
  });

  it("stops at the account's rolling 24-hour limit", async () => {
    const { campaign, account } = await setupCampaign({ leadCount: 5, account: { dailyLimit: 3 } });
    fakeProvider();
    for (let i = 0; i < 6; i++) {
      await tickAndProcess();
      await freeAccount(account.id);
    }
    expect(await statusCounts(campaign.id)).toEqual({ sent: 3, approved: 2 });
    // 24 h later the account may send again.
    const later = new Date(Date.now() + 24 * 3600_000 + 60_000);
    const r = await tickAndProcess(later);
    expect(r.jobs).toHaveLength(1);
  });

  it("does not send outside the sending window or on excluded days", async () => {
    const { campaign } = await setupCampaign({ leadCount: 2, campaign: { timezone: "UTC", windowStart: "09:00", windowEnd: "17:00", sendDays: [1, 2, 3, 4, 5] } });
    fakeProvider();
    // These ticks use fixed past dates, so let the account be available from the start of time.
    await db.update(sendingAccounts).set({ nextAvailableAt: new Date(0) });
    expect((await tickAndProcess(new Date("2026-03-03T08:59:00Z"))).jobs).toHaveLength(0); // Tue, before window
    expect((await tickAndProcess(new Date("2026-03-07T12:00:00Z"))).jobs).toHaveLength(0); // Saturday
    expect((await tickAndProcess(new Date("2026-03-03T17:00:00Z"))).jobs).toHaveLength(0); // end is exclusive
    expect((await tickAndProcess(new Date("2026-03-03T09:00:00Z"))).jobs).toHaveLength(1);
    expect((await statusCounts(campaign.id)).sent).toBe(1);
  });

  it("starts scheduled campaigns only when their time comes", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1, campaign: { timezone: "UTC", scheduledAt: "2099-01-01T09:00" } });
    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
    expect(c.status).toBe("scheduled");
    fakeProvider();
    expect((await tickAndProcess()).summary.started).toBe(0);
    const r = await tickAndProcess(new Date("2099-01-01T09:00:01Z"));
    expect(r.summary.started).toBe(1);
    expect(r.jobs).toHaveLength(1);
  });

  it("completes the campaign when nothing is left to send", async () => {
    const { campaign, account } = await setupCampaign({ leadCount: 2 });
    fakeProvider();
    await tickAndProcess();
    await freeAccount(account.id);
    await tickAndProcess();
    const r = await tickAndProcess();
    expect(r.summary.completed).toBe(1);
    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
    expect(c.status).toBe("completed");
  });
});

describe("duplicate-send prevention", () => {
  it("a job processed twice (or replayed) sends once", async () => {
    await setupCampaign({ leadCount: 1 });
    const fake = fakeProvider();
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    const [job] = jobs;
    const [a, b] = await Promise.all([processSendJob(job, { attemptsMade: 0 }), processSendJob(job, { attemptsMade: 0 })]);
    expect([a, b].sort()).toEqual(["noop", "simulated"]);
    expect(await processSendJob(job, { attemptsMade: 0 })).toBe("noop");
    expect(fake.sends).toHaveLength(1);
  });

  it("concurrent dispatcher ticks never queue the same message twice", async () => {
    const { campaign } = await setupCampaign({ leadCount: 3 });
    const q1 = memoryQueue();
    const q2 = memoryQueue();
    const [s1, s2] = await Promise.all([dispatchTick({ queue: q1.queue }), dispatchTick({ queue: q2.queue })]);
    expect([s1.locked, s2.locked].filter(Boolean).length).toBeGreaterThanOrEqual(1);
    const ids = [...q1.jobs, ...q2.jobs].map((j) => j.messageId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(1);
    expect((await statusCounts(campaign.id)).queued).toBe(1);
  });

  it("allows only one live sending job per message", async () => {
    const { campaign, account } = await setupCampaign({ leadCount: 1 });
    const [m] = await messagesOf(campaign.id);
    await db.insert(sendingJobs).values({ messageId: m.id, campaignId: campaign.id, sendingAccountId: account.id });
    await expect(db.insert(sendingJobs).values({ messageId: m.id, campaignId: campaign.id, sendingAccountId: account.id })).rejects.toThrow();
  });

  it("one message per lead per campaign, and per address", async () => {
    const { campaign, user } = await setupCampaign({ leadCount: 2, approve: false });
    await generateMessages(campaign.id, user.id);
    await generateMessages(campaign.id, user.id);
    expect(await messagesOf(campaign.id)).toHaveLength(2);
  });

  it("a crash mid-send is never retried automatically", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1 });
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    // Simulate a worker dying after the claim: the message sits in `sending`.
    await db.update(generatedMessages).set({ status: "sending", attemptCount: 1 }).where(eq(generatedMessages.id, jobs[0].messageId));
    const later = new Date(Date.now() + STUCK_SENDING_MS + 60_000);
    const r = await dispatchTick({ queue, now: later });
    expect(r.recoveredStuck).toBe(1);
    const [m] = await messagesOf(campaign.id);
    expect(m.status).toBe("failed");
    expect(m.lastErrorCode).toBe("outcome_unknown");
    // Retrying needs an explicit human decision.
    expect((await dispatchTick({ queue, now: later })).queued).toBe(0);
  });
});

describe("suppression", () => {
  it("skips suppressed recipients at dispatch time", async () => {
    const { leads } = await setupCampaign({ leadCount: 2 });
    await db.insert(suppressions).values({ kind: "email", value: leads[0].email, reason: "manual" });
    const fake = fakeProvider();
    const r = await tickAndProcess();
    expect(r.summary.skippedSuppressed).toBe(1);
    expect(fake.sends.map((s) => s.to)).toEqual([leads[1].email]);
  });

  it("re-checks suppression at send time (suppressed after queueing)", async () => {
    const { campaign, leads } = await setupCampaign({ leadCount: 1 });
    const fake = fakeProvider();
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    await db.insert(suppressions).values({ kind: "domain", value: leads[0].email.split("@")[1], reason: "manual" });
    expect(await processSendJob(jobs[0], { attemptsMade: 0 })).toBe("skipped");
    expect(fake.sends).toHaveLength(0);
    const [m] = await messagesOf(campaign.id);
    expect(m.status).toBe("skipped");
    expect(m.statusReason).toBe("suppressed");
  });

  it("skips suppressed leads when generating", async () => {
    const { campaign, user, leads } = await setupCampaign({ leadCount: 2, approve: false });
    await db.insert(suppressions).values({ kind: "email", value: leads[1].email, reason: "bounced" });
    await generateMessages(campaign.id, user.id);
    expect(await statusCounts(campaign.id)).toEqual({ pending: 1, skipped: 1 });
  });
});

describe("pause, resume, cancel", () => {
  it("pausing releases queued work and stops sending; resuming continues", async () => {
    const { campaign, user, account } = await setupCampaign({ leadCount: 3 });
    const fake = fakeProvider();
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    await pauseCampaign(campaign.id, user.id);
    // The job already in Redis is a no-op now.
    expect(await processSendJob(jobs[0], { attemptsMade: 0 })).toBe("noop");
    await freeAccount(account.id);
    expect((await tickAndProcess()).jobs).toHaveLength(0);
    expect(fake.sends).toHaveLength(0);
    expect(await statusCounts(campaign.id)).toEqual({ approved: 3 });

    await resumeCampaign(campaign.id, user.id);
    await tickAndProcess();
    expect(fake.sends).toHaveLength(1);
  });

  it("a job claimed after a pause hands the message back", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1 });
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    // Pause lands between the claim and the campaign check: simulate by pausing without releasing.
    await db.update(campaigns).set({ status: "paused" }).where(eq(campaigns.id, campaign.id));
    expect(await processSendJob(jobs[0], { attemptsMade: 0 })).toBe("requeued");
    expect((await messagesOf(campaign.id))[0].status).toBe("approved");
  });

  it("cancelling skips everything unsent", async () => {
    const { campaign, user } = await setupCampaign({ leadCount: 3 });
    fakeProvider();
    await tickAndProcess();
    await cancelCampaign(campaign.id, user.id);
    expect(await statusCounts(campaign.id)).toEqual({ sent: 1, skipped: 2 });
    await expect(resumeCampaign(campaign.id, user.id)).rejects.toBeInstanceOf(CampaignError);
  });
});

describe("provider errors", () => {
  it("transient errors retry, then fail after the last attempt", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1 });
    fakeProvider(() => new SendError("transient", "backend", "Backend error"));
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    await expect(processSendJob(jobs[0], { attemptsMade: 0, maxAttempts: 2 })).rejects.toBeInstanceOf(RetryableSendError);
    expect((await messagesOf(campaign.id))[0].status).toBe("queued");
    expect(await processSendJob(jobs[0], { attemptsMade: 1, maxAttempts: 2 })).toBe("failed");
    const [m] = await messagesOf(campaign.id);
    expect(m.status).toBe("failed");
    expect(m.attemptCount).toBe(2);
    const logs = await db.select().from(sendingLogs).where(eq(sendingLogs.messageId, m.id));
    expect(logs.map((l) => l.outcome).sort()).toEqual(["failed", "retrying"]);
  });

  it("transient then success sends exactly once", async () => {
    await setupCampaign({ leadCount: 1 });
    const fake = fakeProvider((call) => (call === 1 ? new SendError("transient", "backend", "x") : undefined));
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    await expect(processSendJob(jobs[0], { attemptsMade: 0 })).rejects.toBeInstanceOf(RetryableSendError);
    expect(await processSendJob(jobs[0], { attemptsMade: 1 })).toBe("simulated");
    expect(fake.sends).toHaveLength(1);
  });

  it("permanent and unknown-outcome errors are not retried", async () => {
    const { campaign } = await setupCampaign({ leadCount: 2 });
    fakeProvider((call) => (call === 1 ? new SendError("permanent", "invalid", "Bad address") : new SendError("unknown_outcome", "timeout", "Timed out")));
    const { queue, jobs } = memoryQueue();
    await dispatchTick({ queue });
    expect(await processSendJob(jobs[0], { attemptsMade: 0 })).toBe("failed");
    await db.update(sendingAccounts).set({ nextAvailableAt: new Date(0) });
    await dispatchTick({ queue });
    expect(await processSendJob(jobs[1], { attemptsMade: 0 })).toBe("failed");
    const codes = (await messagesOf(campaign.id)).map((m) => m.lastErrorCode).sort();
    expect(codes).toEqual(["invalid", "outcome_unknown"]);
  });

  it("auth errors park the account and return the message to approved", async () => {
    const { campaign, account } = await setupCampaign({ leadCount: 1 });
    fakeProvider(() => new SendError("auth", "invalid_grant", "Token revoked"));
    const r = await tickAndProcess();
    expect(r.outcomes).toEqual(["requeued"]);
    const [acc] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, account.id));
    expect(acc.status).toBe("reauth_required");
    expect((await messagesOf(campaign.id))[0].status).toBe("approved");
    await freeAccount(account.id);
    expect((await tickAndProcess()).jobs).toHaveLength(0);
  });

  it("rate limits pause the account until the reset time", async () => {
    const { account } = await setupCampaign({ leadCount: 2 });
    const until = new Date(Date.now() + 3600_000);
    fakeProvider((call) => (call === 1 ? new SendError("rate_limited", "rateLimitExceeded", "Slow down", until) : undefined));
    await tickAndProcess();
    const [acc] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, account.id));
    expect(acc.status).toBe("rate_limited");
    expect(acc.rateLimitedUntil?.getTime()).toBe(until.getTime());
    await freeAccount(account.id);
    expect((await tickAndProcess()).jobs).toHaveLength(0);
    const r = await tickAndProcess(new Date(until.getTime() + 1000));
    expect(r.jobs).toHaveLength(1);
    expect(r.outcomes).toEqual(["simulated"]);
  });

  it("a failed message can be re-approved by a person and sent", async () => {
    const { campaign, user, account } = await setupCampaign({ leadCount: 1 });
    fakeProvider((call) => (call === 1 ? new SendError("unknown_outcome", "timeout", "x") : undefined));
    await tickAndProcess();
    const [m] = await messagesOf(campaign.id);
    await retryFailedMessage(m.id, user.id);
    await freeAccount(account.id);
    expect((await tickAndProcess()).outcomes).toEqual(["simulated"]);
  });
});

describe("sending log", () => {
  it("records one row per attempt and labels simulated sends", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1 });
    fakeProvider();
    await tickAndProcess();
    const logs = await db.select().from(sendingLogs).where(and(eq(sendingLogs.campaignId, campaign.id)));
    expect(logs).toHaveLength(1);
    expect(logs[0].outcome).toBe("simulated");
    expect(logs[0].isTest).toBe(true);
    const [m] = await messagesOf(campaign.id);
    expect(m.isTest).toBe(true);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(sendingJobs).where(eq(sendingJobs.status, "completed"));
    expect(n).toBe(1);
  });
});
