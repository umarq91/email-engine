import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  campaigns,
  generatedMessages,
  sendingAccounts,
  sendingJobs,
  sendingLogs,
  type GeneratedMessage,
  type MessageStatus,
} from "../db/schema";
import { logger } from "../logger";
import { getSettings, unsubscribeLinks } from "../settings";
import { findSuppression } from "../suppression";
import { buildMime } from "./mime";
import { getProvider, SendError } from "./providers";
import { MAX_SEND_ATTEMPTS, type SendJobData } from "./queue";

export type ProcessOutcome =
  | "sent"
  | "simulated"
  | "noop"
  | "requeued"
  | "skipped"
  | "retrying"
  | "failed";

/** Thrown to make BullMQ retry the job with backoff. */
export class RetryableSendError extends Error {}

type Ctx = { attemptsMade: number; maxAttempts?: number };

async function log(m: GeneratedMessage, values: Partial<typeof sendingLogs.$inferInsert> & { outcome: typeof sendingLogs.$inferInsert.outcome }) {
  await db.insert(sendingLogs).values({
    messageId: m.id,
    campaignId: m.campaignId,
    sendingAccountId: m.sendingAccountId,
    toEmail: m.toEmail,
    attempt: m.attemptCount,
    ...values,
  });
}

async function setJob(sendingJobId: string, status: typeof sendingJobs.$inferInsert.status) {
  await db.update(sendingJobs).set({ status, updatedAt: new Date() }).where(eq(sendingJobs.id, sendingJobId));
}

/** Move a claimed (`sending`) message on, only if nobody else has touched it. */
async function finish(id: string, to: MessageStatus, values: Partial<typeof generatedMessages.$inferInsert> = {}) {
  await db
    .update(generatedMessages)
    .set({ status: to, updatedAt: new Date(), ...values })
    .where(and(eq(generatedMessages.id, id), eq(generatedMessages.status, "sending")));
}

/**
 * Process one send job. Idempotent: the `queued → sending` claim succeeds for exactly one
 * execution, so duplicate or replayed jobs become no-ops.
 */
export async function processSendJob(data: SendJobData, ctx: Ctx): Promise<ProcessOutcome> {
  const maxAttempts = ctx.maxAttempts ?? MAX_SEND_ATTEMPTS;
  const now = new Date();

  const [m] = await db
    .update(generatedMessages)
    .set({ status: "sending", attemptCount: sql`${generatedMessages.attemptCount} + 1`, updatedAt: now })
    .where(and(eq(generatedMessages.id, data.messageId), eq(generatedMessages.status, "queued")))
    .returning();
  if (!m) {
    await db
      .update(sendingJobs)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(eq(sendingJobs.id, data.sendingJobId), inArray(sendingJobs.status, ["queued", "active"])));
    logger.info("send job no-op (message not queued)", { messageId: data.messageId });
    return "noop";
  }
  await db
    .update(sendingJobs)
    .set({ status: "active", attempts: sql`${sendingJobs.attempts} + 1`, updatedAt: now })
    .where(eq(sendingJobs.id, data.sendingJobId));

  // Hard stop against any retry loop we did not foresee.
  if (m.attemptCount > maxAttempts + 2) {
    await finish(m.id, "failed", { lastErrorCode: "too_many_attempts", lastError: "Stopped after too many attempts." });
    await setJob(data.sendingJobId, "failed");
    await log(m, { outcome: "failed", errorCode: "too_many_attempts" });
    return "failed";
  }

  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, m.campaignId));
  if (!campaign || campaign.status !== "sending") {
    const cancelled = !campaign || campaign.status === "cancelled";
    await finish(m.id, cancelled ? "skipped" : "approved", {
      statusReason: cancelled ? "campaign_cancelled" : null,
      sendingAccountId: cancelled ? m.sendingAccountId : null,
      attemptCount: Math.max(0, m.attemptCount - 1),
    });
    await setJob(data.sendingJobId, "cancelled");
    await log(m, { outcome: cancelled ? "skipped" : "requeued", errorCode: cancelled ? "campaign_cancelled" : `campaign_${campaign?.status}` });
    return cancelled ? "skipped" : "requeued";
  }

  if (!m.approvedAt) {
    // Unreachable thanks to the CHECK constraint; kept as a last line of defence.
    await finish(m.id, "skipped", { statusReason: "not_approved" });
    await setJob(data.sendingJobId, "cancelled");
    await log(m, { outcome: "skipped", errorCode: "not_approved" });
    return "skipped";
  }

  const suppression = await findSuppression(m.toEmail);
  if (suppression) {
    await finish(m.id, "skipped", { statusReason: "suppressed" });
    await setJob(data.sendingJobId, "completed");
    await log(m, { outcome: "skipped", errorCode: "suppressed", errorMessage: `${suppression.kind}: ${suppression.value}` });
    return "skipped";
  }

  const [account] = m.sendingAccountId
    ? await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, m.sendingAccountId))
    : [];
  if (!account || account.status !== "active") {
    await finish(m.id, "approved", { sendingAccountId: null, attemptCount: Math.max(0, m.attemptCount - 1) });
    await setJob(data.sendingJobId, "cancelled");
    await log(m, { outcome: "requeued", errorCode: `account_${account?.status ?? "missing"}` });
    return "requeued";
  }

  const settings = await getSettings();
  const started = Date.now();
  const links = unsubscribeLinks(m.id);
  let built: ReturnType<typeof buildMime>;
  try {
    built = buildMime({
      messageId: m.id,
      from: { email: account.email, name: account.displayName },
      to: m.toEmail,
      subject: m.subject,
      body: m.body,
      footer: {
        unsubscribeUrl: links?.page ?? null,
        unsubscribeText: settings.unsubscribeText,
        companyName: settings.companyName,
        postalAddress: settings.postalAddress,
      },
      unsubscribePostUrl: links?.oneClick ?? null,
    });
  } catch (err) {
    await finish(m.id, "failed", { lastErrorCode: "build_failed", lastError: (err as Error).message });
    await setJob(data.sendingJobId, "failed");
    await log(m, { outcome: "failed", errorCode: "build_failed", errorMessage: (err as Error).message });
    return "failed";
  }

  try {
    const result = await getProvider(account.provider).send(account, built.raw, { messageId: m.id, to: m.toEmail });
    const sentAt = new Date();
    await finish(m.id, "sent", {
      sentAt,
      isTest: result.simulated,
      rfcMessageId: built.rfcMessageId,
      providerMessageId: result.providerMessageId,
      providerThreadId: result.providerThreadId,
      lastError: null,
      lastErrorCode: null,
    });
    await setJob(data.sendingJobId, "completed");
    await db.update(sendingAccounts).set({ lastUsedAt: sentAt, lastError: null }).where(eq(sendingAccounts.id, account.id));
    await log(m, {
      outcome: result.simulated ? "simulated" : "sent",
      isTest: result.simulated,
      providerMessageId: result.providerMessageId,
      durationMs: Date.now() - started,
    });
    return result.simulated ? "simulated" : "sent";
  } catch (raw) {
    const err =
      raw instanceof SendError ? raw : new SendError("transient", "provider_error", raw instanceof Error ? raw.message : String(raw));
    const durationMs = Date.now() - started;
    logger.warn("send failed", { messageId: m.id, kind: err.kind, code: err.code, error: err.message });

    switch (err.kind) {
      case "auth":
        await db
          .update(sendingAccounts)
          .set({ status: "reauth_required", lastError: err.message, updatedAt: new Date() })
          .where(eq(sendingAccounts.id, account.id));
        await finish(m.id, "approved", { sendingAccountId: null, lastErrorCode: err.code, lastError: err.message, attemptCount: Math.max(0, m.attemptCount - 1) });
        await setJob(data.sendingJobId, "failed");
        await log(m, { outcome: "requeued", errorCode: err.code, errorMessage: err.message, durationMs });
        return "requeued";

      case "rate_limited":
        await db
          .update(sendingAccounts)
          .set({
            status: "rate_limited",
            rateLimitedUntil: err.retryAfter ?? new Date(Date.now() + 15 * 60_000),
            lastError: err.message,
            updatedAt: new Date(),
          })
          .where(eq(sendingAccounts.id, account.id));
        await finish(m.id, "approved", { sendingAccountId: null, lastErrorCode: err.code, lastError: err.message, attemptCount: Math.max(0, m.attemptCount - 1) });
        await setJob(data.sendingJobId, "failed");
        await log(m, { outcome: "requeued", errorCode: err.code, errorMessage: err.message, durationMs });
        return "requeued";

      case "transient":
        if (ctx.attemptsMade + 1 < maxAttempts) {
          await finish(m.id, "queued", { lastErrorCode: err.code, lastError: err.message });
          await setJob(data.sendingJobId, "queued");
          await log(m, { outcome: "retrying", errorCode: err.code, errorMessage: err.message, durationMs });
          throw new RetryableSendError(err.message);
        }
        await finish(m.id, "failed", { lastErrorCode: err.code, lastError: `${err.message} (gave up after ${maxAttempts} attempts)` });
        await setJob(data.sendingJobId, "failed");
        await log(m, { outcome: "failed", errorCode: err.code, errorMessage: err.message, durationMs });
        return "failed";

      case "unknown_outcome":
        await finish(m.id, "failed", { lastErrorCode: "outcome_unknown", lastError: err.message });
        await setJob(data.sendingJobId, "failed");
        await log(m, { outcome: "failed", errorCode: "outcome_unknown", errorMessage: err.message, durationMs });
        return "failed";

      case "permanent":
      default:
        await finish(m.id, "failed", { lastErrorCode: err.code, lastError: err.message });
        await setJob(data.sendingJobId, "failed");
        await log(m, { outcome: "failed", errorCode: err.code, errorMessage: err.message, durationMs });
        return "failed";
    }
  }
}
