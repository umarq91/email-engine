import { cacheLife } from "next/cache";
import { getSetupStatus } from "./setup";
import { getWorkerStatus } from "./worker-status";

export type ShellStatus = { workerOnline: boolean; setupRemaining: number };

/**
 * What the sidebar needs on every page. It runs on every navigation, so it is cached for a few seconds:
 * the worker heartbeat and the setup badge do not need to be fresh to the second, and the full Setup guide
 * page and the Dashboard read live data themselves.
 */
export async function getShellStatus(): Promise<ShellStatus> {
  "use cache";
  cacheLife({ stale: 10, revalidate: 10, expire: 120 });
  const [worker, setup] = await Promise.all([getWorkerStatus(), getSetupStatus()]);
  return { workerOnline: worker.online, setupRemaining: setup.remaining };
}
