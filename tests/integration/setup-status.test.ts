import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { appSettings, emailTemplates, workerHeartbeats } from "@/server/db/schema";
import { getSetupStatus, type SetupStatus } from "@/server/setup";
import { createAccount, createLeads, resetDb, setupCampaign } from "./helpers";

const step = (s: SetupStatus, id: string) => s.steps.find((x) => x.id === id)!;

async function setIdentity(companyName: string, postalAddress: string) {
  await db.update(appSettings).set({ companyName, postalAddress }).where(eq(appSettings.id, 1));
}
async function workerOnline() {
  await db.insert(workerHeartbeats).values({ workerId: "w1", hostname: "test", startedAt: new Date(), lastSeenAt: new Date() }).onConflictDoNothing();
}

beforeEach(async () => {
  await resetDb();
  await setIdentity("", "");
});
afterAll(async () => closeDb());

describe("setup status", () => {
  it("starts with every required step open and says so", async () => {
    const s = await getSetupStatus();
    expect(s.ready).toBe(false);
    expect(s.complete).toBe(false);
    // Redis is part of the test environment, so it is the only prerequisite that is already met.
    expect(s.blockers.map((b) => b.id)).toEqual(["worker", "identity", "account", "leads", "template"]);
    expect(step(s, "redis").state).toBe("done");
    expect(s.next?.id).toBe("worker");
    expect(s.doneCount).toBe(1); // Redis
    expect(step(s, "worker").command).toBe("pnpm worker");
    // The Gmail step is an extra: visible, never counted, never blocking.
    expect(step(s, "gmail").state).toBe("optional");
    // The trust check is an extra too: it can nag, but it never counts as progress or blocks.
    expect(step(s, "deliverability").extra).toBe(true);
    expect(s.total).toBe(s.steps.filter((x) => !x.extra).length);
  });

  it("flips each prerequisite as the workspace is set up, and becomes ready", async () => {
    await workerOnline();
    expect(step(await getSetupStatus(), "worker").state).toBe("done");

    await setIdentity("Acme Ltd", "1 Example St\nLondon");
    expect(step(await getSetupStatus(), "identity").state).toBe("done");

    await createAccount();
    const afterAccount = await getSetupStatus();
    expect(step(afterAccount, "account").state).toBe("done");
    expect(step(afterAccount, "account").detail).toContain("test");

    await createLeads(2);
    await db.insert(emailTemplates).values({ name: "T", subject: "Hi", body: "Hello" });
    const s = await getSetupStatus();
    expect(s.ready).toBe(true);
    expect(s.blockers).toEqual([]);
    expect(s.complete).toBe(false); // the first campaign has not gone out yet
    expect(s.next?.id).toBe("campaign");
  });

  it("flags an account that needs reconnecting instead of calling it done", async () => {
    await createAccount({ status: "reauth_required" });
    const s = await getSetupStatus();
    expect(step(s, "account").state).toBe("attention");
    expect(s.blockers.map((b) => b.id)).toContain("account");
  });

  it("does not count an archived template", async () => {
    await db.insert(emailTemplates).values({ name: "Old", subject: "x", body: "y", archivedAt: new Date() });
    expect(step(await getSetupStatus(), "template").state).toBe("todo");
  });

  it("is complete once a campaign has been approved and sent", async () => {
    await workerOnline();
    await setIdentity("Acme Ltd", "1 Example St");
    await setupCampaign({ leadCount: 2 });
    const s = await getSetupStatus();
    expect(step(s, "campaign").state).toBe("done");
    expect(step(s, "approved").state).toBe("done");
    expect(step(s, "sent").state).toBe("done"); // started
    expect(s.ready).toBe(true);
    expect(s.remaining).toBe(0);
    expect(s.complete).toBe(true);
    expect(s.next).toBeNull();
  });
});
