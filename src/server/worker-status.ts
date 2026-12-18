import { desc, gt } from "drizzle-orm";
import { db } from "./db";
import { workerHeartbeats } from "./db/schema";

/** A worker counts as online if it checked in within the last minute. */
export async function getWorkerStatus() {
  const rows = await db
    .select()
    .from(workerHeartbeats)
    .where(gt(workerHeartbeats.lastSeenAt, new Date(Date.now() - 60_000)))
    .orderBy(desc(workerHeartbeats.lastSeenAt));
  return { online: rows.length > 0, workers: rows };
}
