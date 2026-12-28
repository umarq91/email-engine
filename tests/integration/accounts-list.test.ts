import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { listAccounts } from "@/server/accounts";
import { closeDb } from "@/server/db";
import { setProviderOverride } from "@/server/sending/providers";
import { fakeProvider, freeAccount, resetDb, setupCampaign, tickAndProcess } from "./helpers";

beforeEach(async () => {
  setProviderOverride(null);
  await resetDb();
});
afterAll(async () => {
  setProviderOverride(null);
  await closeDb();
});

describe("accounts list counters", () => {
  it("counts this account's own sends and campaigns, not zero", async () => {
    const { account } = await setupCampaign({ leadCount: 3 });
    fakeProvider();
    for (let i = 0; i < 2; i++) {
      await tickAndProcess();
      await freeAccount(account.id);
    }
    const [row] = await listAccounts();
    expect(row.id).toBe(account.id);
    // Two delivered plus any still queued for this account: never zero once mail has gone out.
    expect(row.sentLast24h).toBeGreaterThanOrEqual(2);
    expect(row.campaignCount).toBe(1);
  });
});

describe("test email from an account", () => {
  it("records success, sends no campaign mail, and never touches the message queue", async () => {
    const { runAccountTestSend } = await import("@/server/account-test");
    const { createAccount } = await import("./helpers");
    const { db } = await import("@/server/db");
    const { generatedMessages, sendingAccounts } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const account = await createAccount({ provider: "gmail", email: "me@gmail.test" });
    const fake = fakeProvider();
    const r = await runAccountTestSend(account.id, "owner@team.test");
    expect(r.ok).toBe(true);
    expect(fake.sends).toHaveLength(1);
    expect(fake.sends[0].to).toBe("owner@team.test");
    expect(fake.sends[0].raw).toContain("Subject: Email Engine test");
    expect(fake.sends[0].raw).not.toContain("List-Unsubscribe");
    const [row] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, account.id));
    expect(row.lastTestAt).toBeTruthy();
    expect(row.lastTestError).toBeNull();
    expect(await db.select().from(generatedMessages)).toHaveLength(0);
  });

  it("records the failure reason, flags rejected credentials, and throttles rapid repeats", async () => {
    const { runAccountTestSend } = await import("@/server/account-test");
    const { createAccount } = await import("./helpers");
    const { db } = await import("@/server/db");
    const { sendingAccounts } = await import("@/server/db/schema");
    const { SendError } = await import("@/server/sending/providers");
    const { eq } = await import("drizzle-orm");
    const account = await createAccount({ provider: "gmail", email: "me@gmail.test" });
    fakeProvider(() => new SendError("auth", "smtp_auth_failed", "Google rejected the app password."));
    const r = await runAccountTestSend(account.id, "owner@team.test");
    expect(r).toEqual({ ok: false, error: "Test email failed: Google rejected the app password." });
    const [row] = await db.select().from(sendingAccounts).where(eq(sendingAccounts.id, account.id));
    expect(row.lastTestError).toBe("Google rejected the app password.");
    expect(row.status).toBe("reauth_required");
    const again = await runAccountTestSend(account.id, "owner@team.test");
    expect(again.ok).toBe(false);
    expect(again.ok === false && again.error).toMatch(/just sent/);
  });

  it("works for an own-domain SMTP mailbox too, and refuses a local test account", async () => {
    const { runAccountTestSend } = await import("@/server/account-test");
    const { createAccount } = await import("./helpers");
    const smtp = await createAccount({ provider: "smtp", authMethod: "password", email: "info@clip.test", smtpHost: "mail.clip.test", smtpPort: 465 });
    const fake = fakeProvider();
    expect((await runAccountTestSend(smtp.id, "owner@team.test")).ok).toBe(true);
    expect(fake.sends).toHaveLength(1);
    const local = await createAccount({ provider: "test", email: "local@outbound.test" });
    expect((await runAccountTestSend(local.id, "owner@team.test")).ok).toBe(false);
    expect(fake.sends).toHaveLength(1);
  });
});
