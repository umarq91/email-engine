import "dotenv/config";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { eq, lt } from "drizzle-orm";
import { closeDb, db } from "@/server/db";
import { workerHeartbeats } from "@/server/db/schema";
import { env } from "@/server/env";
import { logger } from "@/server/logger";
import { linkedinAutoTick } from "@/server/linkedin-auto";
import { dispatchTick } from "@/server/sending/dispatcher";
import { processSendJob, RetryableSendError } from "@/server/sending/processor";
import { createRedis, createSendQueue, MAX_SEND_ATTEMPTS, SEND_QUEUE_NAME, type SendJobData } from "@/server/sending/queue";

/**
 * Sending worker: runs the dispatcher on an interval and processes BullMQ send jobs.
 * Safe to run several copies; the dispatcher is serialised by a Postgres advisory lock and
 * each message can only be claimed once.
 */
async function main() {
  const config = env();
  const workerId = randomUUID();
  const queueConn = createRedis(config.REDIS_URL);
  const workerConn = createRedis(config.REDIS_URL);
  const queue = createSendQueue(queueConn);

  const worker = new Worker<SendJobData>(
    SEND_QUEUE_NAME,
    async (job) => {
      try {
        const outcome = await processSendJob(job.data, { attemptsMade: job.attemptsMade, maxAttempts: job.opts.attempts ?? MAX_SEND_ATTEMPTS });
        logger.info("send job processed", { jobId: job.id, messageId: job.data.messageId, outcome });
        return outcome;
      } catch (err) {
        if (err instanceof RetryableSendError) throw err;
        logger.error("send job crashed", { jobId: job.id, messageId: job.data.messageId, err });
        throw err;
      }
    },
    { connection: workerConn, concurrency: config.WORKER_CONCURRENCY, lockDuration: 120_000 },
  );
  worker.on("error", (err) => logger.error("worker error", { err }));

  const beat = async () => {
    const t = new Date();
    await db
      .insert(workerHeartbeats)
      .values({ workerId, hostname: hostname(), startedAt: t, lastSeenAt: t })
      .onConflictDoUpdate({ target: workerHeartbeats.workerId, set: { lastSeenAt: t } });
    await db.delete(workerHeartbeats).where(lt(workerHeartbeats.lastSeenAt, new Date(Date.now() - 24 * 3600_000)));
  };

  let activeTick: Promise<void> | undefined;
  const runTick = async () => {
    try {
      await beat();
      const s = await dispatchTick({ queue });
      if (s.queued || s.started || s.completed || s.recoveredStuck || s.reenqueued || s.skippedSuppressed) {
        logger.info("dispatch", s);
      }
    } catch (err) {
      logger.error("dispatch tick failed", { err });
    }
  };
  const tick = () => {
    if (activeTick) return activeTick;
    activeTick = runTick().finally(() => { activeTick = undefined; });
    return activeTick;
  };

  await tick();
  const timer = setInterval(tick, config.DISPATCH_INTERVAL_MS);
  logger.info("worker started", { workerId, concurrency: config.WORKER_CONCURRENCY, dispatchMs: config.DISPATCH_INTERVAL_MS });

  // Unattended LinkedIn sending (see linkedin-auto.ts): off unless explicitly turned on at the deployment
  // level, in addition to each campaign's own opt-in. One tick at a time, same single-flight guard as the
  // email dispatcher above, since this assumes a single worker process (see linkedin-auto.ts's own notes).
  let activeLinkedinTick: Promise<void> | undefined;
  const linkedinTick = () => {
    if (activeLinkedinTick) return activeLinkedinTick;
    activeLinkedinTick = linkedinAutoTick()
      .then((result) => { if (result.picked) logger.info("linkedin auto-send tick", result); })
      .catch((err) => logger.error("linkedin auto-send tick failed", { err }))
      .finally(() => { activeLinkedinTick = undefined; });
    return activeLinkedinTick;
  };
  const linkedinTimer = config.LINKEDIN_AUTO_ENABLED ? setInterval(linkedinTick, config.LINKEDIN_AUTO_INTERVAL_MS) : undefined;
  if (config.LINKEDIN_AUTO_ENABLED) logger.info("linkedin auto-send enabled", { intervalMs: config.LINKEDIN_AUTO_INTERVAL_MS });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info("worker stopping", { signal });
    clearInterval(timer);
    if (linkedinTimer) clearInterval(linkedinTimer);
    // Let in-flight sends finish so nothing is left in `sending`.
    await Promise.all([worker.close(), activeTick, activeLinkedinTick]);
    await queue.close();
    await db.delete(workerHeartbeats).where(eq(workerHeartbeats.workerId, workerId)).catch(() => {});
    queueConn.disconnect();
    workerConn.disconnect();
    await closeDb();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error("worker failed to start", { err });
  process.exit(1);
});
