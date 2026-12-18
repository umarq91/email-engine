import { randomUUID } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { Worker } from "bullmq";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { generatedMessages, leadImports, leads, sendingJobs, suppressions, unsubscribeRecords } from "@/server/db/schema";
import { importChunk } from "@/server/leads";
import { dispatchTick, ORPHAN_CHECK_MS } from "@/server/sending/dispatcher";
import { processSendJob, RetryableSendError } from "@/server/sending/processor";
import { setProviderOverride } from "@/server/sending/providers";
import { createRedis, createSendQueue, MAX_SEND_ATTEMPTS, SEND_QUEUE_NAME, type SendJobData } from "@/server/sending/queue";
import { unsubscribeOneClickUrl } from "@/server/settings";
import { unsubscribe } from "@/server/unsubscribe";
import { fakeProvider, memoryQueue, messagesOf, resetDb, setupCampaign, statusCounts } from "./helpers";

const prefix = `ee-test-${randomUUID().slice(0, 8)}`;
const queueConn = createRedis(process.env.REDIS_URL!);
const workerConn = createRedis(process.env.REDIS_URL!);
const queue = createSendQueue(queueConn, prefix);
let worker: Worker<SendJobData>;

async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error(`Timed out; last value ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

beforeAll(async () => {
  worker = new Worker<SendJobData>(
    SEND_QUEUE_NAME,
    async (job) => {
      try {
        return await processSendJob(job.data, { attemptsMade: job.attemptsMade, maxAttempts: job.opts.attempts ?? MAX_SEND_ATTEMPTS });
      } catch (err) {
        if (err instanceof RetryableSendError) throw err;
        throw err;
      }
    },
    { connection: workerConn, prefix, concurrency: 4 },
  );
  await worker.waitUntilReady();
});

beforeEach(async () => {
  setProviderOverride(null);
  await queue.obliterate({ force: true });
  await resetDb();
});

afterAll(async () => {
  setProviderOverride(null);
  await worker.close();
  await queue.obliterate({ force: true });
  await queue.close();
  queueConn.disconnect();
  workerConn.disconnect();
  await rm(path.resolve(".outbox-test"), { recursive: true, force: true });
  await closeDb();
});

describe("BullMQ processing", () => {
  it("dispatches through Redis and the worker sends with the local test provider (.eml, labelled simulated)", async () => {
    const { campaign, leads: leadRows } = await setupCampaign({ leadCount: 1 });
    const s = await dispatchTick({ queue });
    expect(s.queued).toBe(1);
    const [m] = await until(() => messagesOf(campaign.id), (rows) => rows[0]?.status === "sent");
    expect(m.isTest).toBe(true);
    expect(m.providerMessageId).toBe(`test-${m.id}`);

    const files = (await readdir(path.resolve(".outbox-test"))).filter((f) => f.includes(m.id));
    expect(files).toHaveLength(1);
    const eml = await readFile(path.resolve(".outbox-test", files[0]), "utf8");
    expect(eml).toContain(`To: ${leadRows[0].email}`);
    expect(eml).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  });

  it("re-enqueues jobs lost between the DB commit and Redis (e.g. Redis flushed or a crash)", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1 });
    // First tick records the job in Postgres but the enqueue goes nowhere.
    const lost = memoryQueue();
    await dispatchTick({ queue: lost.queue });
    expect((await statusCounts(campaign.id)).queued).toBe(1);

    // Not yet old enough to be considered orphaned.
    expect((await dispatchTick({ queue })).reenqueued).toBe(0);

    const later = new Date(Date.now() + ORPHAN_CHECK_MS + 1000);
    const r = await dispatchTick({ queue, now: later });
    expect(r.reenqueued).toBe(1);
    await until(() => statusCounts(campaign.id), (c) => c.sent === 1);

    // The job is done: another orphan pass finds nothing to do.
    expect((await dispatchTick({ queue, now: new Date(Date.now() + 2 * ORPHAN_CHECK_MS) })).reenqueued).toBe(0);
  });

  it("a job enqueued twice in Redis still sends once", async () => {
    const { campaign } = await setupCampaign({ leadCount: 1 });
    const fake = fakeProvider();
    const lost = memoryQueue();
    await dispatchTick({ queue: lost.queue });
    const [data] = lost.jobs;
    await queue.add("send", data, { jobId: `${data.sendingJobId}-a` });
    await queue.add("send", data, { jobId: `${data.sendingJobId}-b` });
    await until(() => statusCounts(campaign.id), (c) => c.sent === 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(fake.sends).toHaveLength(1);
    const [job] = await db.select().from(sendingJobs).where(eq(sendingJobs.id, data.sendingJobId));
    expect(job.status).toBe("completed");
  });
});

describe("unsubscribe", () => {
  it("one-click unsubscribe suppresses the address and skips other unsent messages to it", async () => {
    const a = await setupCampaign({ leadCount: 2 });
    const [m1, m2] = await messagesOf(a.campaign.id);
    const token = unsubscribeOneClickUrl(m1.id).split("/").pop()!;
    const result = await unsubscribe(token, "one_click", { ip: "203.0.113.5", userAgent: "test" });
    expect(result?.email).toBe(m1.toEmail);
    // Idempotent
    await unsubscribe(token, "one_click", {});

    const supp = await db.select().from(suppressions);
    expect(supp).toEqual([expect.objectContaining({ kind: "email", value: m1.toEmail, reason: "unsubscribed" })]);
    expect(await db.select().from(unsubscribeRecords)).toHaveLength(2);
    const [after1] = await db.select().from(generatedMessages).where(eq(generatedMessages.id, m1.id));
    const [after2] = await db.select().from(generatedMessages).where(eq(generatedMessages.id, m2.id));
    expect(after1.status).toBe("skipped");
    expect(after2.status).toBe("approved");
  });

  it("rejects forged tokens", async () => {
    expect(await unsubscribe("not-a-token", "link", {})).toBeNull();
    expect(await unsubscribe(`${randomUUID()}.AAAA`, "link", {})).toBeNull();
  });
});

describe("lead import", () => {
  async function newImport() {
    const [imp] = await db.insert(leadImports).values({ fileName: "leads.csv", fileType: "csv", duplicateStrategy: "skip", columnMapping: {}, totalRows: 0 }).returning();
    return imp;
  }
  const row = (n: number, email: string, extra: Record<string, unknown> = {}) => ({ rowNumber: n, email, firstName: null, lastName: null, fullName: null, company: null, website: null, jobTitle: null, customFields: {}, ...extra });

  it("re-validates on the server, dedupes and reports counts", async () => {
    const imp = await newImport();
    const r = await importChunk(imp.id, "skip", [
      row(2, "Ana@Acme.io", { firstName: "Ana", company: "Acme" }),
      row(3, "ana@acme.io"),
      row(4, "not-an-email"),
      row(5, "info@acme.io"),
    ]);
    expect(r).toEqual({ created: 2, updated: 0, unchanged: 0, rejected: 2 });
    const all = await db.select().from(leads).orderBy(leads.email);
    expect(all.map((l) => l.email)).toEqual(["ana@acme.io", "info@acme.io"]);
    expect(all[1].flags).toContain("role_account");
  });

  it("skip keeps existing leads; update merges new values without blanking old ones", async () => {
    const imp = await newImport();
    await importChunk(imp.id, "skip", [row(2, "ana@acme.io", { firstName: "Ana", company: "Acme", customFields: { tier: "gold" } })]);
    expect(await importChunk(imp.id, "skip", [row(2, "ana@acme.io", { firstName: "Changed" })])).toMatchObject({ unchanged: 1, created: 0 });
    expect((await db.select().from(leads))[0].firstName).toBe("Ana");

    expect(await importChunk(imp.id, "update", [row(2, "ana@acme.io", { jobTitle: "CTO", customFields: { region: "EU" } })])).toMatchObject({ updated: 1 });
    const [l] = await db.select().from(leads);
    expect(l.firstName).toBe("Ana");
    expect(l.jobTitle).toBe("CTO");
    expect(l.customFields).toEqual({ tier: "gold", region: "EU" });
  });
});
