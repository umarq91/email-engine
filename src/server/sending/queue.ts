import { Queue, type JobsOptions } from "bullmq";
import IORedis, { type Redis } from "ioredis";

export const SEND_QUEUE_NAME = "email-send";
export const MAX_SEND_ATTEMPTS = 4;

export type SendJobData = { sendingJobId: string; messageId: string };

export const SEND_JOB_OPTIONS: JobsOptions = {
  attempts: MAX_SEND_ATTEMPTS,
  backoff: { type: "exponential", delay: 60_000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 20_000 },
  removeOnFail: { age: 30 * 24 * 3600 },
};

export function createRedis(url: string): Redis {
  // BullMQ requires maxRetriesPerRequest: null for blocking connections.
  return new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

export function createSendQueue(connection: Redis, prefix?: string) {
  return new Queue<SendJobData>(SEND_QUEUE_NAME, { connection, prefix });
}
