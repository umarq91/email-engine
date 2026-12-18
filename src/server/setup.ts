import IORedis from "ioredis";
import { count, isNull, sql } from "drizzle-orm";
import { formatRelative } from "@/lib/format";
import { workspaceTotals } from "./analytics";
import { db } from "./db";
import { campaigns, emailTemplates, sendingAccounts } from "./db/schema";
import { getDeliverabilityIssues } from "./deliverability";
import { env, googleConfigured } from "./env";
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
  const activeGmail = sum((a) => a.status === "active" && a.provider === "gmail");
  const activeTest = sum((a) => a.status === "active" && a.provider === "test");
  const broken = sum((a) => a.status !== "active");
  const gmailConnected = sum((a) => a.provider === "gmail");
  const gmailBroken = sum((a) => a.provider === "gmail" && a.status !== "active");

  const lastSeen = worker.workers[0]?.lastSeenAt;
  const identityMissing = [!settings.companyName.trim() && "company name", !settings.postalAddress.trim() && "postal address"].filter(Boolean) as string[];

  const steps: SetupStep[] = [
    {
      id: "redis",
      group: "system",
      title: "Start Redis",
      why: "Redis holds the sending queue. If it is down, approved emails cannot be queued or sent, even if the worker looks online.",
      state: redisUp ? "done" : "todo",
      detail: redisUp ? "Reachable." : "Not reachable. Start it (the project's docker-compose file runs it) and check REDIS_URL in .env.",
      required: true,
      command: redisUp ? undefined : "docker compose up -d",
    },
    {
      id: "worker",
      group: "system",
      title: "Start the sending worker",
      why: "The worker is the process that actually sends approved emails. With it stopped, nothing leaves the queue.",
      state: worker.online ? "done" : "todo",
      detail: worker.online ? `Running${lastSeen ? ` · last check-in ${formatRelative(lastSeen)}` : ""}.` : "Not running. Start it in a terminal (it also needs Redis running).",
      required: true,
      command: worker.online ? undefined : "pnpm worker",
    },
    {
      id: "identity",
      group: "workspace",
      title: "Add your sender identity",
      why: "Every email footer must show your company name and postal address. Gmail campaigns will not start without them.",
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
      why: "Gmail judges the footer, the links and the sender name. A link to localhost or a made-up address sends real mail to spam.",
      state: trust.length ? "attention" : "done",
      detail: trust.length ? trust.map((t) => t.title).join(". ") + "." : "Public unsubscribe address, a real postal address and a sender name are in place.",
      required: false,
      extra: true,
      href: trust.find((t) => t.href)?.href,
      cta: trust.find((t) => t.href)?.cta,
    },
    {
      id: "account",
      group: "workspace",
      title: "Connect a sending account",
      why: "Each account has its own daily limit and spacing, which is what keeps sending safe and steady.",
      state: active > 0 ? "done" : broken > 0 ? "attention" : "todo",
      detail:
        active > 0
          ? `${plural(active, "active account")}${activeGmail ? ` · ${activeGmail} Gmail` : ""}${activeTest ? ` · ${activeTest} test (emails are simulated, not delivered)` : ""}.`
          : broken > 0
            ? `${plural(broken, "account")} need attention: reconnect or reactivate ${broken === 1 ? "it" : "them"}.`
            : "No account yet. Connect Gmail, or add a local test account to practise.",
      required: true,
      href: "/accounts",
      cta: active > 0 ? "Manage accounts" : broken > 0 ? "Fix accounts" : "Add an account",
    },
    {
      id: "gmail",
      group: "workspace",
      title: "Connect Gmail for real delivery",
      why: "Test accounts only write files to a local outbox. Gmail is how emails reach real inboxes.",
      state: activeGmail > 0 ? "done" : gmailBroken > 0 ? "attention" : "optional",
      detail:
        activeGmail > 0
          ? `${plural(activeGmail, "Gmail account")} ready.`
          : gmailBroken > 0
            ? "A Gmail account needs reconnecting."
            : googleConfigured()
              ? "Google credentials are set. Click Connect Gmail on the accounts page."
              : gmailConnected
                ? "Gmail is connected but not active."
                : "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env first (see docs/GMAIL.md). Not needed for test mode.",
      required: false,
      extra: true,
      href: "/accounts",
      cta: activeGmail > 0 ? undefined : "Open accounts",
    },
    {
      id: "leads",
      group: "workspace",
      title: "Import leads",
      why: "Leads are validated and de-duplicated on import, so a campaign only ever targets usable contacts.",
      state: totals.leads.ready > 0 ? "done" : "todo",
      detail:
        totals.leads.ready > 0
          ? `${plural(totals.leads.ready, "lead")} ready to contact${totals.leads.total > totals.leads.ready ? ` (${totals.leads.total - totals.leads.ready} not usable)` : ""}.`
          : totals.leads.total > 0
            ? `${plural(totals.leads.total, "lead")} imported, none ready (invalid, excluded or suppressed).`
            : "No leads yet. Upload a CSV or Excel file, or add one by hand.",
      required: true,
      href: "/leads/import",
      cta: totals.leads.ready > 0 ? "Import more" : "Import leads",
    },
    {
      id: "template",
      group: "workspace",
      title: "Write an email template",
      why: "The template is personalised for each lead. Editing one email later never changes the template.",
      state: tpl.n > 0 ? "done" : "todo",
      detail: tpl.n > 0 ? `${plural(tpl.n, "template")} saved.` : "No template yet. Use {{first_name}} and {{company}} to personalise.",
      required: true,
      href: tpl.n > 0 ? "/templates" : "/templates/new",
      cta: tpl.n > 0 ? "View templates" : "Write a template",
    },
    {
      id: "campaign",
      group: "campaign",
      title: "Create a campaign",
      why: "A campaign ties a template, a set of leads and your sending accounts together with a schedule.",
      state: camp.n > 0 ? "done" : "todo",
      detail: camp.n > 0 ? `${plural(camp.n, "campaign")} created.` : "Pick leads, a template and a sending window.",
      required: false,
      href: camp.n > 0 ? "/campaigns" : "/campaigns/new",
      cta: camp.n > 0 ? "View campaigns" : "New campaign",
    },
    {
      id: "approved",
      group: "campaign",
      title: "Review and approve messages",
      why: "Only messages you approve are ever sent. Generate them, read them, approve the good ones.",
      state: m.approved + m.sent + m.simulated > 0 ? "done" : "todo",
      detail:
        m.approved + m.sent + m.simulated > 0
          ? `${plural(m.approved + m.sent + m.simulated, "message")} approved${m.pending ? `, ${m.pending} still pending review` : ""}.`
          : m.pending > 0
            ? `${plural(m.pending, "message")} waiting for your review.`
            : "Generate messages in a campaign, then review them.",
      required: false,
      href: "/campaigns",
      cta: m.pending > 0 ? "Review messages" : "Open campaigns",
    },
    {
      id: "sent",
      group: "campaign",
      title: "Start sending",
      why: "Approved emails go out one at a time, inside your sending window and within every limit.",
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
