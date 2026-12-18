import type { Queue } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { generateMessages, approveMessages, createCampaign, markCampaignApproved, startCampaign } from "@/server/campaigns";
import { db } from "@/server/db";
import { emailTemplates, generatedMessages, leads, sendingAccounts, users } from "@/server/db/schema";
import { dispatchTick } from "@/server/sending/dispatcher";
import { processSendJob } from "@/server/sending/processor";
import { setProviderOverride, type EmailProvider, type SendError } from "@/server/sending/providers";
import type { SendJobData } from "@/server/sending/queue";

const TABLES = [
  "audit_logs",
  "unsubscribe_records",
  "suppressions",
  "sending_logs",
  "sending_jobs",
  "generated_messages",
  "campaign_leads",
  "campaign_sending_accounts",
  "campaigns",
  "sending_accounts",
  "email_templates",
  "lead_import_items",
  "leads",
  "lead_imports",
  "sessions",
  "users",
  "worker_heartbeats",
];

export async function resetDb() {
  await db.execute(sql.raw(`truncate ${TABLES.join(", ")} restart identity cascade`));
}

/** A fixed-offset zone where it is currently around midday, so an all-day window is open now. */
export function middayZone(now = new Date()): string {
  const offset = Math.max(-12, Math.min(14, 12 - now.getUTCHours()));
  // Etc/GMT signs are inverted: Etc/GMT-3 is UTC+3.
  return offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

export async function createUser() {
  const [u] = await db.insert(users).values({ email: `owner-${Math.random().toString(36).slice(2)}@team.test`, name: "Owner", passwordHash: "x", role: "owner" }).returning();
  return u;
}

export async function createLeads(n: number, extra: (typeof leads.$inferInsert)[] = []) {
  const values: (typeof leads.$inferInsert)[] = Array.from({ length: n }, (_, i) => ({
    email: `lead${i + 1}@acme${i + 1}.io`,
    emailValid: true,
    firstName: `Lead${i + 1}`,
    company: `Acme ${i + 1}`,
  }));
  return db.insert(leads).values([...values, ...extra]).returning();
}

export async function createAccount(values: Partial<typeof sendingAccounts.$inferInsert> = {}) {
  const [a] = await db
    .insert(sendingAccounts)
    .values({ provider: "test", email: `sender-${Math.random().toString(36).slice(2, 8)}@outbound.test`, displayName: "Sender", dailyLimit: 100, minIntervalSeconds: 60, ...values })
    .returning();
  return a;
}

export type FakeSend = { to: string; messageId: string; raw: string };

/** Fake provider: records sends; `behaviour` can throw a SendError per call. */
export function fakeProvider(behaviour?: (call: number, meta: { to: string; messageId: string }) => SendError | undefined) {
  const sends: FakeSend[] = [];
  let calls = 0;
  const provider: EmailProvider = {
    kind: "test",
    async send(_account, raw, meta) {
      calls++;
      const err = behaviour?.(calls, meta);
      if (err) throw err;
      sends.push({ to: meta.to, messageId: meta.messageId, raw });
      return { providerMessageId: `fake-${meta.messageId}`, simulated: true };
    },
  };
  setProviderOverride(provider);
  return { sends, calls: () => calls };
}

/** In-memory stand-in for the BullMQ queue (the real queue is covered in queue.test.ts). */
export function memoryQueue() {
  const jobs: SendJobData[] = [];
  const queue = {
    async add(_name: string, data: SendJobData) {
      jobs.push(data);
      return { id: data.sendingJobId };
    },
    async getJob() {
      return undefined;
    },
  } as unknown as Queue<SendJobData>;
  return { queue, jobs };
}

type SetupOptions = {
  leadCount?: number;
  approve?: boolean;
  start?: boolean;
  campaign?: Record<string, unknown>;
  account?: Partial<typeof sendingAccounts.$inferInsert>;
  template?: { subject: string; body: string };
};

export async function setupCampaign(opts: SetupOptions = {}) {
  const user = await createUser();
  const leadRows = await createLeads(opts.leadCount ?? 3);
  const account = await createAccount(opts.account);
  const [template] = await db
    .insert(emailTemplates)
    .values({ name: "T", ...(opts.template ?? { subject: "Hi {{first_name}}", body: 'Hello {{first_name | default: "there"}} at {{company}}' }) })
    .returning();
  const campaign = await createCampaign(
    {
      name: "Test campaign",
      templateId: template.id,
      sendingAccountIds: [account.id],
      timezone: middayZone(),
      windowStart: "00:00",
      windowEnd: "23:59",
      sendDays: [1, 2, 3, 4, 5, 6, 7],
      dailyLimit: 100,
      intervalSeconds: 60,
      ...opts.campaign,
    },
    { kind: "ids", ids: leadRows.map((l) => l.id) },
    user.id,
  );
  await generateMessages(campaign.id, user.id);
  if (opts.approve !== false) {
    await approveMessages(campaign.id, { filter: "pending" }, user.id);
    await markCampaignApproved(campaign.id, user.id);
    if (opts.start !== false) await startCampaign(campaign.id, user.id);
  }
  return { user, leads: leadRows, account, template, campaign };
}

/** Run one dispatcher tick and then every job it queued, like the worker would. */
export async function tickAndProcess(now = new Date()) {
  const { queue, jobs } = memoryQueue();
  const summary = await dispatchTick({ queue, now, random: () => 0.5 });
  const outcomes = [];
  for (const job of jobs) outcomes.push(await processSendJob(job, { attemptsMade: 0 }).catch((e: Error) => e.constructor.name));
  return { summary, jobs, outcomes };
}

export async function messagesOf(campaignId: string) {
  return db.select().from(generatedMessages).where(eq(generatedMessages.campaignId, campaignId)).orderBy(generatedMessages.toEmail);
}

export async function statusCounts(campaignId: string) {
  const rows = await messagesOf(campaignId);
  return rows.reduce<Record<string, number>>((acc, m) => ((acc[m.status] = (acc[m.status] ?? 0) + 1), acc), {});
}

/** Let an account send again immediately (skip its interval) without moving the clock. */
export async function freeAccount(id: string) {
  await db.update(sendingAccounts).set({ nextAvailableAt: new Date(Date.now() - 1000) }).where(eq(sendingAccounts.id, id));
}
