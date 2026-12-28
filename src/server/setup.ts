import IORedis from "ioredis";
import { count, isNull, sql } from "drizzle-orm";
import { formatRelative } from "@/lib/format";
import { workspaceTotals } from "./analytics";
import { db } from "./db";
import { campaigns, emailTemplates, sendingAccounts } from "./db/schema";
import { getDeliverabilityIssues } from "./deliverability";
import { env } from "./env";
import { getSettings } from "./settings";
import { getWorkerStatus } from "./worker-status";

/**
 * done       – finished.
 * todo       – not started.
 * attention  – was set up, but something is wrong right now (e.g. a Gmail account needs reconnecting).
 * optional   – not required to send; shown so it is not forgotten.
 */
export type StepState = "done" | "todo" | "attention" | "optional";
export type StepGroup = "system" | "workspace" | "campaign";

export type SetupStep = {
  id: "redis" | "worker" | "identity" | "deliverability" | "account" | "gmail" | "leads" | "template" | "campaign" | "approved" | "sent";
  group: StepGroup;
  title: string;
  /** Why this matters, in one sentence. */
  why: string;
  state: StepState;
  /** What is true right now. */
  detail: string;
  /** Required steps must be done before sending is reliable. */
  required: boolean;
  /** Extra steps are shown but never counted in the progress figures. */
  extra?: boolean;
  href?: string;
  cta?: string;
  /** A terminal command the person has to run themselves. */
  command?: string;
};

export type SetupStatus = {
  steps: SetupStep[];
  /** Required prerequisites (system + workspace) all done: safe to start a campaign. */
  ready: boolean;
  /** Everything, including the first campaign, is finished. */
  complete: boolean;
  doneCount: number;
  total: number;
  /** Not-yet-done steps that are not optional. */
  remaining: number;
  next: SetupStep | null;
  blockers: SetupStep[];
};

/** True when Redis answers a PING within ~1.5 s. Uses a throwaway connection so a dead Redis never wedges the app. */
async function redisReachable(): Promise<boolean> {
  const client = new IORedis(env().REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 1500, retryStrategy: () => null, enableOfflineQueue: false });
  client.on("error", () => {});
  try {
    await client.connect();
    return (await client.ping()) === "PONG";
  } catch {
    return false;
  } finally {
    client.disconnect();
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export async function getSetupStatus(): Promise<SetupStatus> {
  const [redisUp, worker, settings, totals, accounts, [tpl], [camp], trust] = await Promise.all([
    redisReachable(),
    getWorkerStatus(),
    getSettings(),
    workspaceTotals(),
    db
      .select({
        provider: sendingAccounts.provider,
        status: sendingAccounts.status,
        n: count(),
        tested: sql<number>`(count(*) filter (where ${sendingAccounts.lastTestAt} is not null and ${sendingAccounts.lastTestError} is null))::int`,
      })
      .from(sendingAccounts)
      .where(sql`${sendingAccounts.status} <> 'disconnected'`)
      .groupBy(sendingAccounts.provider, sendingAccounts.status),
    db.select({ n: count() }).from(emailTemplates).where(isNull(emailTemplates.archivedAt)),
    db.select({ n: count(), started: sql<number>`count(${campaigns.startedAt})::int` }).from(campaigns),
    getDeliverabilityIssues(),
  ]);

  const m = totals.messages;
  const sum = (f: (a: (typeof accounts)[number]) => boolean) => accounts.filter(f).reduce((s, a) => s + a.n, 0);
  const active = sum((a) => a.status === "active");
  const activeGmail = sum((a) => a.status === "active" && a.provider !== "test");
  const activeTest = sum((a) => a.status === "active" && a.provider === "test");
  const broken = sum((a) => a.status !== "active");
  const activeGmailTested = accounts.filter((a) => a.status === "active" && a.provider !== "test").reduce((s, a) => s + a.tested, 0);
  const gmailConnected = sum((a) => a.provider !== "test");
  const gmailBroken = sum((a) => a.provider !== "test" && a.status !== "active");

  const lastSeen = worker.workers[0]?.lastSeenAt;
  const identityMissing = [!settings.companyName.trim() && "company name", !settings.postalAddress.trim() && "postal address"].filter(Boolean) as string[];

  const steps: SetupStep[] = [
    {
      id: "redis",
      group: "system",
      title: "Turn on the waiting line",
      why: "Approved emails wait here for their turn. While it is off, nothing can be sent.",
      state: redisUp ? "done" : "todo",
      detail: redisUp ? "On." : "Off. Ask the person who looks after Email Engine to turn it on.",
      required: true,
      command: redisUp ? undefined : "docker compose up -d",
    },
    {
      id: "worker",
      group: "system",
      title: "Turn on email sending",
      why: "This is what sends your approved emails, one at a time. While it is off, they wait safely.",
      state: worker.online ? "done" : "todo",
      detail: worker.online ? `On${lastSeen ? ` · checked ${formatRelative(lastSeen)}` : ""}.` : "Off. Ask the person who looks after Email Engine to turn it on.",
      required: true,
      command: worker.online ? undefined : "pnpm worker",
    },
    {
      id: "identity",
      group: "workspace",
      title: "Add your company name and address",
      why: "Anti-spam rules require them at the bottom of every email. Real campaigns won’t start without them.",
      state: identityMissing.length ? "todo" : "done",
      detail: identityMissing.length ? `Missing: ${identityMissing.join(" and ")}.` : `${settings.companyName}, ${settings.postalAddress.split("\n")[0]}`,
      required: true,
      href: "/settings",
      cta: identityMissing.length ? "Open settings" : "Edit",
    },
    {
      id: "deliverability",
      group: "workspace",
      title: "Make your emails look trustworthy",
      why: "A real address, a working unsubscribe link and a sender name keep your emails out of spam.",
      state: trust.length ? "attention" : "done",
      detail: trust.length ? trust.map((t) => t.title).join(". ") + "." : "Your unsubscribe link, address and sender name all look good.",
      required: false,
      extra: true,
      href: trust.find((t) => t.href)?.href,
      cta: trust.find((t) => t.href)?.cta,
    },
    {
      id: "account",
      group: "workspace",
      title: "Connect an email account",
      why: "Your campaigns are sent from this address, at a safe and steady pace.",
      state: active > 0 ? "done" : broken > 0 ? "attention" : "todo",
      detail:
        active > 0
          ? `${plural(active, "active account")}${activeGmail ? ` · ${activeGmail} real mailbox${activeGmail === 1 ? "" : "es"}` : ""}${activeTest ? ` · ${activeTest} test (practice only, nothing is delivered)` : ""}.`
          : broken > 0
            ? `${plural(broken, "account")} need attention: reconnect or reactivate ${broken === 1 ? "it" : "them"}.`
            : "No account yet. Connect your email, or add a test account to practise.",
      required: true,
      href: "/accounts",
      cta: active > 0 ? "Manage accounts" : broken > 0 ? "Fix accounts" : "Add an account",
    },
    {
      id: "gmail",
      group: "workspace",
      title: "Connect a real email address",
      why: "Test accounts are for practice only. You need a real address, such as Gmail or your company email, to reach people.",
      state: activeGmail > 0 ? "done" : gmailBroken > 0 ? "attention" : "optional",
      detail:
        activeGmail > 0
          ? activeGmailTested >= activeGmail
            ? `${plural(activeGmail, "mailbox", "mailboxes")} connected and test email accepted.`
            : `${plural(activeGmail, "mailbox", "mailboxes")} connected. Send a test email from the accounts page to check it works.`
          : gmailBroken > 0
            ? "A mailbox needs reconnecting."
            : gmailConnected
              ? "A mailbox is connected but not active."
              : "Connect Gmail or an address like you@yourcompany.com. Not needed while you practise.",
      required: false,
      extra: true,
      href: "/accounts",
      cta: activeGmail > 0 ? (activeGmailTested >= activeGmail ? undefined : "Send a test email") : "Open accounts",
    },
    {
      id: "leads",
      group: "workspace",
      title: "Import leads",
      why: "Leads are the people you want to contact. We check every address and remove duplicates for you.",
      state: totals.leads.ready > 0 ? "done" : "todo",
      detail:
        totals.leads.ready > 0
          ? `${plural(totals.leads.ready, "lead")} ready to contact${totals.leads.total > totals.leads.ready ? ` (${totals.leads.total - totals.leads.ready} not usable)` : ""}.`
          : totals.leads.total > 0
            ? `${plural(totals.leads.total, "lead")} imported, none can be emailed (wrong address, left out, or on the do-not-email list).`
            : "No leads yet. Upload a CSV or Excel file, or add one by hand.",
      required: true,
      href: "/leads/import",
      cta: totals.leads.ready > 0 ? "Import more" : "Import leads",
    },
    {
      id: "template",
      group: "workspace",
      title: "Write an email template",
      why: "Write your email once. Each person gets their own copy with their name and company filled in.",
      state: tpl.n > 0 ? "done" : "todo",
      detail: tpl.n > 0 ? `${plural(tpl.n, "template")} saved.` : "No template yet. You can start from our example.",
      required: true,
      href: tpl.n > 0 ? "/templates" : "/templates/new",
      cta: tpl.n > 0 ? "View templates" : "Write a template",
    },
    {
      id: "campaign",
      group: "campaign",
      title: "Create a campaign",
      why: "A campaign is one email, sent to a group of leads, on days and hours you choose.",
      state: camp.n > 0 ? "done" : "todo",
      detail: camp.n > 0 ? `${plural(camp.n, "campaign")} created.` : "Choose who, what and when.",
      required: false,
      href: camp.n > 0 ? "/campaigns" : "/campaigns/new",
      cta: camp.n > 0 ? "View campaigns" : "New campaign",
    },
    {
      id: "approved",
      group: "campaign",
      title: "Review and approve emails",
      why: "Nothing goes out without your approval. Read each email, then approve the good ones.",
      state: m.approved + m.sent + m.simulated > 0 ? "done" : "todo",
      detail:
        m.approved + m.sent + m.simulated > 0
          ? `${plural(m.approved + m.sent + m.simulated, "email")} approved${m.pending ? `, ${m.pending} still to review` : ""}.`
          : m.pending > 0
            ? `${plural(m.pending, "email")} waiting for your review.`
            : "Your emails appear here once you create a campaign.",
      required: false,
      href: "/campaigns",
      cta: m.pending > 0 ? "Review emails" : "Open campaigns",
    },
    {
      id: "sent",
      group: "campaign",
      title: "Start sending",
      why: "Approved emails go out one at a time, during your sending hours.",
      state: camp.started > 0 || m.sent + m.simulated > 0 ? "done" : "todo",
      detail: m.sent + m.simulated > 0 ? `${plural(m.sent + m.simulated, "email")} sent${m.simulated ? ` (${m.simulated} simulated)` : ""}.` : "Start a campaign once it is approved.",
      required: false,
      href: "/campaigns",
      cta: "Open campaigns",
    },
  ];

  const countable = steps.filter((s) => !s.extra);
  const done = countable.filter((s) => s.state === "done");
  const blockers = steps.filter((s) => s.required && s.state !== "done");
  const remaining = countable.filter((s) => s.state !== "done");
  return {
    steps,
    ready: blockers.length === 0,
    complete: remaining.length === 0,
    doneCount: done.length,
    total: countable.length,
    remaining: remaining.length,
    next: remaining[0] ?? null,
    blockers,
  };
}
