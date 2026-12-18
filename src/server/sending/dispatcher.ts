import { and, asc, eq, gt, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { Queue } from "bullmq";
import { isWithinWindow, startOfLocalDay, withJitter } from "@/lib/schedule";
import { db } from "../db";
import {
  campaignSendingAccounts,
  campaigns,
  generatedMessages,
  sendingAccounts,
  sendingJobs,
  sendingLogs,
  type Campaign,
} from "../db/schema";
import { logger } from "../logger";
import { suppressedSql } from "../suppression";
import { SEND_JOB_OPTIONS, type SendJobData } from "./queue";

/** Arbitrary constant: only one dispatcher tick may run at a time across all workers. */
const DISPATCH_LOCK_KEY = 74_201_337;
/** A message left in `sending` this long belonged to a process that died mid-send. */
export const STUCK_SENDING_MS = 10 * 60_000;
/** A `queued` job this old is checked against Redis and re-enqueued if missing. */
export const ORPHAN_CHECK_MS = 2 * 60_000;

export type TickSummary = {
  locked: boolean;
  started: number;
  queued: number;
  recoveredStuck: number;
  reenqueued: number;
  completed: number;
  skippedSuppressed: number;
};

type Ctx = { queue: Queue<SendJobData>; now?: Date; random?: () => number };

/**
 * One scheduling pass. Postgres is the source of truth: this decides which approved messages may
 * be sent now (windows, limits, intervals) and hands each to BullMQ only after the DB commit.
 */
export async function dispatchTick(ctx: Ctx): Promise<TickSummary> {
  const now = ctx.now ?? new Date();
  const random = ctx.random ?? Math.random;
  const summary: TickSummary = { locked: false, started: 0, queued: 0, recoveredStuck: 0, reenqueued: 0, completed: 0, skippedSuppressed: 0 };
  const toEnqueue: SendJobData[] = [];
  let orphanCandidates: SendJobData[] = [];

  await db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(${DISPATCH_LOCK_KEY}) as locked`);
    if (!lock?.locked) return;
    summary.locked = true;

    // 1. Scheduled campaigns whose start time has come.
    const started = await tx
      .update(campaigns)
      .set({ status: "sending", startedAt: sql`coalesce(${campaigns.startedAt}, ${now.toISOString()}::timestamptz)`, updatedAt: now })
      .where(and(eq(campaigns.status, "scheduled"), or(sql`${campaigns.scheduledAt} is null`, lte(campaigns.scheduledAt, now))))
      .returning({ id: campaigns.id });
    summary.started = started.length;

    // 2. Accounts whose rate-limit pause has expired.
    await tx
      .update(sendingAccounts)
      .set({ status: "active", rateLimitedUntil: null, updatedAt: now })
      .where(and(eq(sendingAccounts.status, "rate_limited"), lte(sendingAccounts.rateLimitedUntil, now)));

    // 3. Recover messages stranded in `sending` by a crashed process. Outcome unknown → never auto-retry.
    const stuck = await tx
      .update(generatedMessages)
      .set({
        status: "failed",
        lastErrorCode: "outcome_unknown",
        lastError: "The worker stopped while this message was being sent, so it may or may not have been delivered. Check the Sent folder before re-approving it.",
        updatedAt: now,
      })
      .where(and(eq(generatedMessages.status, "sending"), lt(generatedMessages.updatedAt, new Date(now.getTime() - STUCK_SENDING_MS))))
      .returning();
    summary.recoveredStuck = stuck.length;
    if (stuck.length) {
      await tx
        .update(sendingJobs)
        .set({ status: "failed", updatedAt: now })
        .where(and(inArray(sendingJobs.messageId, stuck.map((m) => m.id)), inArray(sendingJobs.status, ["queued", "active"])));
      await tx.insert(sendingLogs).values(
        stuck.map((m) => ({
          messageId: m.id,
          campaignId: m.campaignId,
          sendingAccountId: m.sendingAccountId,
          toEmail: m.toEmail,
          attempt: m.attemptCount,
          outcome: "failed" as const,
          errorCode: "outcome_unknown",
          errorMessage: "Worker stopped mid-send; not retried automatically to avoid a duplicate.",
        })),
      );
    }

    // 4. Sending campaigns: skip suppressed recipients, then decide which may send right now.
    const active = await tx.select().from(campaigns).where(eq(campaigns.status, "sending"));
    if (active.length) {
      const skipped = await tx
        .update(generatedMessages)
        .set({ status: "skipped", statusReason: "suppressed", updatedAt: now })
        .where(
          and(
            inArray(generatedMessages.campaignId, active.map((c) => c.id)),
            inArray(generatedMessages.status, ["pending", "approved"]),
            suppressedSql(generatedMessages.toEmail),
          ),
        )
        .returning({ id: generatedMessages.id });
      summary.skippedSuppressed = skipped.length;
    }

    const sentToday = new Map<string, number>();
    const eligible = new Map<string, Campaign>();
    for (const c of active) {
      if (!isWithinWindow(now, c)) continue;
      const dayStart = startOfLocalDay(now, c.timezone);
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(generatedMessages)
        .where(
          and(
            eq(generatedMessages.campaignId, c.id),
            or(
              inArray(generatedMessages.status, ["queued", "sending"]),
              and(eq(generatedMessages.status, "sent"), gte(generatedMessages.sentAt, dayStart)),
            ),
          ),
        );
      sentToday.set(c.id, n);
      if (n < c.dailyLimit) eligible.set(c.id, c);
    }

    if (eligible.size) {
      const links = await tx
        .select()
        .from(campaignSendingAccounts)
        .where(inArray(campaignSendingAccounts.campaignId, [...eligible.keys()]));
      const accountIds = [...new Set(links.map((l) => l.sendingAccountId))];

      const accounts = accountIds.length
        ? await tx
            .select()
            .from(sendingAccounts)
            .where(and(inArray(sendingAccounts.id, accountIds), eq(sendingAccounts.status, "active"), lte(sendingAccounts.nextAvailableAt, now)))
            .orderBy(asc(sendingAccounts.nextAvailableAt))
            .for("update", { skipLocked: true })
        : [];

      for (const account of accounts) {
        // Rolling 24 h per account, matching how Gmail counts.
        const [{ n: used }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(generatedMessages)
          .where(
            and(
              eq(generatedMessages.sendingAccountId, account.id),
              or(
                inArray(generatedMessages.status, ["queued", "sending"]),
                and(eq(generatedMessages.status, "sent"), gt(generatedMessages.sentAt, new Date(now.getTime() - 24 * 3600_000))),
              ),
            ),
          );
        if (used >= account.dailyLimit) continue;

        const campaignIds = links
          .filter((l) => l.sendingAccountId === account.id)
          .map((l) => l.campaignId)
          .filter((id) => eligible.has(id) && (sentToday.get(id) ?? 0) < eligible.get(id)!.dailyLimit);
        if (!campaignIds.length) continue;

        const [message] = await tx
          .select({ id: generatedMessages.id, campaignId: generatedMessages.campaignId })
          .from(generatedMessages)
          .innerJoin(campaigns, eq(campaigns.id, generatedMessages.campaignId))
          .where(
            and(
              inArray(generatedMessages.campaignId, campaignIds),
              eq(generatedMessages.status, "approved"),
              sql`${generatedMessages.approvedAt} is not null`,
            ),
          )
          .orderBy(asc(campaigns.startedAt), asc(generatedMessages.approvedAt), asc(generatedMessages.id))
          .limit(1)
          .for("update", { of: generatedMessages, skipLocked: true });
        if (!message) continue;

        const updated = await tx
          .update(generatedMessages)
          .set({ status: "queued", sendingAccountId: account.id, queuedAt: now, updatedAt: now })
          .where(and(eq(generatedMessages.id, message.id), eq(generatedMessages.status, "approved")))
          .returning({ id: generatedMessages.id });
        if (!updated.length) continue;

        // Any earlier live job for this message is stale (the message was released back to
        // `approved`); retire it so the one-live-job-per-message index holds.
        await tx
          .update(sendingJobs)
          .set({ status: "cancelled", updatedAt: now })
          .where(and(eq(sendingJobs.messageId, message.id), inArray(sendingJobs.status, ["queued", "active"])));
        const [job] = await tx
          .insert(sendingJobs)
          .values({ messageId: message.id, campaignId: message.campaignId, sendingAccountId: account.id })
          .returning({ id: sendingJobs.id });

        const campaign = eligible.get(message.campaignId)!;
        const interval = withJitter(Math.max(account.minIntervalSeconds, campaign.intervalSeconds), 0.15, random);
        await tx
          .update(sendingAccounts)
          .set({ nextAvailableAt: new Date(now.getTime() + interval * 1000), updatedAt: now })
          .where(eq(sendingAccounts.id, account.id));

        sentToday.set(message.campaignId, (sentToday.get(message.campaignId) ?? 0) + 1);
        toEnqueue.push({ sendingJobId: job.id, messageId: message.id });
      }
    }

    // 5. Jobs that should be in Redis but may not be (Redis flush, crash between commit and enqueue).
    orphanCandidates = (
      await tx
        .select({ sendingJobId: sendingJobs.id, messageId: sendingJobs.messageId })
        .from(sendingJobs)
        .innerJoin(generatedMessages, eq(generatedMessages.id, sendingJobs.messageId))
        .where(
          and(
            eq(sendingJobs.status, "queued"),
            eq(generatedMessages.status, "queued"),
            lt(sendingJobs.updatedAt, new Date(now.getTime() - ORPHAN_CHECK_MS)),
          ),
        )
        .limit(200)
    ).filter((j) => !toEnqueue.some((t) => t.sendingJobId === j.sendingJobId));

    // 6. Campaigns with nothing left to review or send.
    const completed = await tx
      .update(campaigns)
      .set({ status: "completed", completedAt: now, updatedAt: now })
      .where(
        and(
          eq(campaigns.status, "sending"),
          sql`not exists (select 1 from ${generatedMessages} m where m.campaign_id = ${campaigns.id}
                and m.status in ('pending', 'approved', 'queued', 'sending'))`,
        ),
      )
      .returning({ id: campaigns.id });
    summary.completed = completed.length;
  });

  // After commit: hand jobs to BullMQ. If this fails, step 5 of a later tick re-enqueues them.
  for (const data of toEnqueue) {
    try {
      await ctx.queue.add("send", data, { ...SEND_JOB_OPTIONS, jobId: data.sendingJobId });
      summary.queued++;
    } catch (err) {
      logger.error("enqueue failed; will be recovered by a later tick", { sendingJobId: data.sendingJobId, err });
    }
  }

  for (const data of orphanCandidates) {
    const existing = await ctx.queue.getJob(data.sendingJobId);
    const state = existing ? await existing.getState() : "missing";
    if (state === "waiting" || state === "delayed" || state === "active" || state === "prioritized" || state === "waiting-children") continue;
    if (existing) await existing.remove().catch(() => {});
    await ctx.queue.add("send", data, { ...SEND_JOB_OPTIONS, jobId: data.sendingJobId });
    await db.update(sendingJobs).set({ updatedAt: new Date() }).where(eq(sendingJobs.id, data.sendingJobId));
    summary.reenqueued++;
    logger.warn("re-enqueued orphaned send job", { sendingJobId: data.sendingJobId, previousState: state });
  }

  return summary;
}
