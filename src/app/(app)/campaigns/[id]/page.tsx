import { CampaignClock } from "./campaign-clock";
import { campaignTiming } from "@/lib/campaign-timing";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { AlertTriangle, CheckCircle2, ChevronRight, Circle, ClipboardCheck, MoreHorizontal, Pause, Play, Settings2, Sparkles, Trash2, XCircle } from "lucide-react";
import { z } from "zod";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader } from "@/components/page-header";
import { SendsChart } from "@/components/sends-chart";
import { SendProgress, Stat } from "@/components/stat";
import { AccountStatusBadge, CampaignStatusBadge, MessageStatusBadge, Pill, TestModeBadge } from "@/components/status-badge";
import { TechNote } from "@/components/tech-note";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatDuration, formatNumber, formatPercent, formatRelative, pluralize } from "@/lib/format";
import { estimateFinish, isWithinWindow, minuteToHHMM, nextWindowOpen, WEEKDAY_LABELS } from "@/lib/schedule";
import { cn } from "@/lib/utils";
import { requireUser } from "@/server/auth/session";
import { getCampaignDetail, sendsPerDay } from "@/server/campaigns";
import { db } from "@/server/db";
import { campaignLeads, generatedMessages, leads, sendingLogs } from "@/server/db/schema";
import { EDITABLE_CAMPAIGN_STATUSES } from "@/server/sending/state";
import { getDeliverabilityIssues } from "@/server/deliverability";
import { getSettings } from "@/server/settings";
import { getWorkerStatus } from "@/server/worker-status";
import {
  cancelAction,
  deleteCampaignAction,
  approveAndStartAction,
  generateAction,
  markApprovedAction,
  pauseAction,
  resumeAction,
  startAction,
} from "../actions";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Campaign" };

/** The people card lists at most this many leads; the review page has the full, searchable list. */
const PEOPLE_LIMIT = 500;

const OUTCOME_LABEL: Record<string, string> = {
  sent: "Sent",
  simulated: "Simulated",
  retrying: "Will retry",
  failed: "Failed",
  skipped: "Skipped",
  requeued: "Moved back to waiting",
};

export default async function CampaignPage({ params }: PageProps<"/campaigns/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const detail = await getCampaignDetail(id);
  if (!detail) notFound();
  const { campaign: c, stats: s, accounts, leadCount, templateName, templateUpdatedAt } = detail;
  const [chart, logs, worker, settings, usage, issues, trust] = await Promise.all([
    sendsPerDay(id, 14, c.timezone),
    db.select().from(sendingLogs).where(eq(sendingLogs.campaignId, id)).orderBy(desc(sendingLogs.createdAt)).limit(15),
    getWorkerStatus(),
    getSettings(),
    accounts.length && s.approved ? db.select({
      id: generatedMessages.sendingAccountId,
      used: sql<number>`count(*)::int`,
      oldest: sql<string | null>`min(${generatedMessages.sentAt}) filter (where status = 'sent')`,
    }).from(generatedMessages).where(and(
      inArray(generatedMessages.sendingAccountId, accounts.map((a) => a.id)),
      sql`(status in ('queued','sending') or (status = 'sent' and sent_at > now() - interval '24 hours'))`,
    )).groupBy(generatedMessages.sendingAccountId) : [],
    s.failed || s.skipped ? db.select({
      status: generatedMessages.status,
      reason: sql<string | null>`coalesce(last_error_code, status_reason)`,
      count: sql<number>`count(*)::int`,
    }).from(generatedMessages).where(and(eq(generatedMessages.campaignId, id), inArray(generatedMessages.status, ["failed", "skipped"])))
      .groupBy(generatedMessages.status, sql`coalesce(last_error_code, status_reason)`).orderBy(sql`count(*) desc`) : [],
    getDeliverabilityIssues(id),
  ]);
  const people = await db
    .select({
      leadId: leads.id,
      email: leads.email,
      firstName: leads.firstName,
      lastName: leads.lastName,
      company: leads.company,
      status: generatedMessages.status,
      isTest: generatedMessages.isTest,
      subject: generatedMessages.subject,
    })
    .from(campaignLeads)
    .innerJoin(leads, eq(leads.id, campaignLeads.leadId))
    .leftJoin(generatedMessages, and(eq(generatedMessages.campaignId, id), eq(generatedMessages.leadId, campaignLeads.leadId)))
    .where(eq(campaignLeads.campaignId, id))
    .orderBy(asc(leads.email))
    .limit(PEOPLE_LIMIT);

  const delivered = s.sent + s.simulated;
  const inFlight = s.queued + s.sending;
  const toSend = delivered + inFlight + s.approved + s.failed;
  const usesTest = accounts.some((a) => a.provider === "test");
  const onlyTest = accounts.length > 0 && accounts.every((a) => a.provider === "test");
  const editable = EDITABLE_CAMPAIGN_STATUSES.includes(c.status);
  const live = c.status === "sending" || c.status === "scheduled";
  const now = new Date();
  const windowOpen = isWithinWindow(now, c);
  const nextOpen = nextWindowOpen(now, c);
  const usableAccounts = accounts.filter((a) => a.status !== "disconnected");
  const perDay = Math.min(c.dailyLimit, usableAccounts.reduce((n, a) => n + a.dailyLimit, 0));
  const remaining = s.approved + inFlight;
  const finish = estimateFinish({
    remaining,
    campaignIntervalSeconds: c.intervalSeconds,
    dailyLimit: c.dailyLimit,
    windowMinutes: c.windowEndMinute - c.windowStartMinute,
    accounts: usableAccounts.filter((a) => a.status === "active"),
  });
  // Things that would make "Start sending" fail or leave approved emails waiting. Shown before the click.
  const preflight: { text: string; href?: string; cta?: string }[] = [];
  if (["ready_for_review", "approved", "paused"].includes(c.status)) {
    if (!worker.online) preflight.push({ text: "Email sending is switched off. Ask the person who looks after Email Engine to turn it on." });
    if (!onlyTest && (!settings.companyName.trim() || !settings.postalAddress.trim()))
      preflight.push({ text: "Company name and postal address are missing. Every email must show them, so this campaign can’t start yet.", href: "/settings", cta: "Open settings" });
    if (usableAccounts.length && usableAccounts.every((a) => a.status !== "active"))
      preflight.push({ text: "The email accounts on this campaign need reconnecting.", href: "/accounts", cta: "Open accounts" });
    if (!usableAccounts.length && c.generatedAt) preflight.push({ text: "Choose which email account this campaign sends from.", href: `/campaigns/${id}/settings`, cta: "Pick an account" });
  }
  const lastSend = logs.find((log) => log.outcome === "sent" || log.outcome === "simulated");
  const today = chart.at(-1);
  const scheduled = c.status === "sending" || (c.status === "paused" && c.startedAt) ? null : c.scheduledAt;
  const timing = campaignTiming(now, c, scheduled, (today?.sent ?? 0) + (today?.simulated ?? 0) + inFlight,
    accounts.map((account) => {
      const used = usage.find((row) => row.id === account.id);
      return { ...account, used: used?.used ?? 0, oldest: used?.oldest ?? null };
    }));
  const terminal = c.status === "cancelled" || (c.status === "completed" && !s.approved);
  const canEstimate = !terminal && !!s.approved && !inFlight && !!timing.next && worker.online && !preflight.length;
  const retrying = s.queued && logs[0]?.outcome === "retrying";
  const heading = c.status === "cancelled" ? "Campaign cancelled"
    : terminal ? s.failed ? "Finished with failed messages" : "Campaign finished"
    : c.status === "draft" ? "Draft · sending hasn’t started"
    : c.status === "paused" ? "Paused · waiting for you to resume"
    : !remaining && s.pending ? "Your emails are ready to review"
    : !live ? "Waiting for you to start"
    : !worker.online ? "Email sending is switched off"
    : retrying ? "Trying an email again"
    : inFlight ? s.sending ? "Sending now" : "Emails are about to go out"
    : !remaining ? "No approved emails left"
    : !timing.next ? "Waiting for an email account"
    : timing.next > now ? "Waiting for the next send time" : "Ready for the next send";
  const explanation = c.status === "cancelled" ? "No more emails will be sent."
    : terminal ? (s.failed ? "Sending has ended. Review failed messages below before deciding whether to retry." : onlyTest ? "Test run complete. No emails were sent to recipients." : "No more emails are scheduled. “Sent” means your email provider accepted it, not that it reached the inbox.") : c.status === "draft"
    ? !leadCount ? "Add leads to this campaign from Leads." : !c.templateId ? "Choose a template in campaign settings." : "Prepare the emails, then read and approve them."
    : c.status === "paused" ? "Press Resume to carry on. An email already on its way may still be sent."
    : !remaining && s.pending ? "Read and approve at least one email to continue. Emails you don’t approve are never sent."
    : !live ? "Your emails are approved but won’t go out until you press the start button above."
    : !worker.online ? "Your emails are safe and will go out once it is back on."
    : retrying ? "The last try hit a temporary problem. We’ll try again on our own."
    : inFlight ? pluralize(inFlight, "email") + " on the way. You’ll see the result under Recent emails."
    : !remaining ? "Check the results below. Look at any failed emails yourself."
    : timing.reasons.join(" ") || "The next approved email goes out shortly.";
  const reasons: Record<string, string> = {
    outcome_unknown: "We’re not sure this one was sent. Check your Sent folder before trying again, so nobody gets it twice.",
    too_many_attempts: "We tried several times. Check the email account, then try again.",
    build_failed: "The email couldn’t be prepared. Check the message and sender details.",
    suppressed: "This person is on the do-not-email list.",
    excluded: "You left this person out.",
    invalid_email: "The email address is invalid.",
    campaign_cancelled: "The campaign was cancelled before sending.",
    not_approved: "The message wasn’t approved.",
  };
  const templateChanged = c.generatedAt && templateUpdatedAt && templateUpdatedAt > c.generatedAt;

  const steps = [
    { done: leadCount > 0, label: "Add leads", detail: leadCount ? pluralize(leadCount, "lead") : "No leads yet", href: "/leads" },
    { done: !!c.templateId, label: "Choose a template", detail: templateName ?? "Not chosen", href: `/campaigns/${id}/settings` },
    { done: !!c.generatedAt, label: "Prepare personalised emails", detail: c.generatedAt ? `${pluralize(s.total, "email")} · ${formatRelative(c.generatedAt)}` : "Not prepared yet" },
    {
      done: s.approved + delivered + inFlight > 0 && s.pending === 0,
      label: "Review and approve",
      detail: s.total ? `${formatNumber(s.approved + delivered + inFlight)} approved · ${formatNumber(s.pending)} to review · ${formatNumber(s.rejected)} rejected` : "—",
      href: s.total ? `/campaigns/${id}/review` : undefined,
    },
    { done: usableAccounts.some((a) => a.status === "active"), label: "Choose an email account", detail: accounts.length ? accounts.map((a) => a.email).join(", ") : "None", href: `/campaigns/${id}/settings` },
  ];

  const startDescription = (
    <>
      <p>
        {pluralize(s.approved + s.queued, "approved email")} will be sent from {accounts.map((a) => a.email).join(", ")}, one at a time, at most{" "}
        {formatNumber(perDay)} per day, between {minuteToHHMM(c.windowStartMinute)} and {minuteToHHMM(c.windowEndMinute)} ({c.timezone}).
      </p>
      {canEstimate && timing.next && <p>First email could go out · {formatDateTime(timing.next, c.timezone)} ({c.timezone}).</p>}
      {s.pending > 0 && <p>{pluralize(s.pending, "email")} you haven’t reviewed won’t be sent unless you approve them.</p>}
      {onlyTest ? (
        <p className="font-medium text-foreground">Practice run: nothing is delivered to anyone.</p>
      ) : (
        <p className="font-medium text-foreground">These are real emails to real people.</p>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        back={{ href: "/campaigns", label: "Campaigns" }}
        title={
          <span className="flex items-center gap-3">
            {c.name}
            <CampaignStatusBadge status={c.status} />
          </span>
        }
        description={c.description || undefined}
        actions={
          <>
            {s.total > 0 && (
              <Button variant="outline" asChild>
                <Link href={`/campaigns/${id}/review`}>
                  <ClipboardCheck /> Review emails
                </Link>
              </Button>
            )}
            {editable && c.templateId && leadCount > 0 && (
              <ConfirmButton
                variant={c.generatedAt ? "outline" : "default"}
                title={c.generatedAt ? "Refresh the emails?" : "Prepare the emails?"}
                description={
                  c.generatedAt
                    ? "Emails you haven’t reviewed or edited are rewritten using your latest template and lead details. Ones you approved, rejected or edited stay as they are."
                    : `We’ll write a personal copy for each of your ${pluralize(leadCount, "lead")}. Nothing is sent.`
                }
                confirmLabel={c.generatedAt ? "Refresh" : "Prepare"}
                action={generateAction.bind(null, id)}
              >
                <Sparkles /> {c.generatedAt ? "Refresh emails" : "Prepare emails"}
              </ConfirmButton>
            )}
            {c.status === "ready_for_review" && (
              <>
                <ConfirmButton
                  variant="outline"
                  disabled={!s.approved}
                  title="Approve now and start later?"
                  description={`${pluralize(s.approved, "email")} approved so far, and you can approve more later. Nothing is sent until you press Start sending.`}
                  confirmLabel="Approve campaign"
                  action={markApprovedAction.bind(null, id)}
                >
                  <CheckCircle2 /> Approve, start later
                </ConfirmButton>
                <ConfirmButton
                  variant="default"
                  disabled={!s.approved || !usableAccounts.length}
                  title={c.scheduledAt && c.scheduledAt > now ? "Approve and schedule?" : onlyTest ? "Approve and start a practice run?" : "Approve and start sending?"}
                  description={startDescription}
                  confirmLabel={c.scheduledAt && c.scheduledAt > now ? "Approve and schedule" : "Approve and start"}
                  action={approveAndStartAction.bind(null, id)}
                >
                  <Play /> {c.scheduledAt && c.scheduledAt > now ? "Approve and schedule" : "Approve and start"}
                </ConfirmButton>
              </>
            )}
            {(c.status === "approved" || (c.status === "completed" && s.approved > 0)) && (
              <ConfirmButton
                variant="default"
                disabled={!usableAccounts.length || !s.approved}
                title={onlyTest ? "Start a practice run?" : "Start sending?"}
                description={startDescription}
                confirmLabel={c.scheduledAt && c.scheduledAt > now ? "Schedule" : "Start sending"}
                action={startAction.bind(null, id)}
              >
                <Play /> {c.scheduledAt && c.scheduledAt > now ? "Schedule" : "Start sending"}
              </ConfirmButton>
            )}
            {live && (
              <ConfirmButton
                title="Pause sending?"
                description="Emails that haven’t gone out stay approved and wait for you. One already on its way will still be sent."
                confirmLabel="Pause"
                action={pauseAction.bind(null, id)}
              >
                <Pause /> Pause
              </ConfirmButton>
            )}
            {c.status === "paused" && (
              <ConfirmButton variant="default" title="Resume sending?" description={startDescription} confirmLabel="Resume" action={resumeAction.bind(null, id)}>
                <Play /> Resume
              </ConfirmButton>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More actions">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {c.status !== "cancelled" && c.status !== "completed" && (
                  <DropdownMenuItem asChild>
                    <Link href={`/campaigns/${id}/settings`}>
                      <Settings2 /> Settings
                    </Link>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <div className="space-y-6">
        <section className="grid gap-4 rounded-2xl border bg-card p-5 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-2">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">What happens next</p>
            <h2 className="text-xl font-semibold">{heading}</h2>
            <p className="text-sm">{explanation}</p>
            {!live && canEstimate && timing.reasons.length > 0 && <p className="text-sm text-muted-foreground">{timing.reasons.join(" ")}</p>}
            <p className="text-sm font-medium">{s.sent} sent {s.simulated > 0 && `· ${s.simulated} simulated `}· {remaining} waiting · {s.failed} failed · {s.skipped} skipped</p>
            <div className="flex flex-wrap gap-3 text-sm font-medium text-brand">
              {!!s.pending && <Link href={`/campaigns/${id}/review?filter=pending`}>Review {pluralize(s.pending, "email")}</Link>}
              {!!s.missingData && <Link href={`/campaigns/${id}/review?filter=missing`}>Fix {pluralize(s.missingData, "email")} with missing details</Link>}
              {c.status === "draft" && !leadCount && <Link href="/leads">Choose leads</Link>}
              {!terminal && <Link href={`/campaigns/${id}/settings`}>Change schedule or accounts</Link>}
            </div>
          </div>
          <div className="space-y-1 rounded-xl bg-muted/60 p-4">
            <p className="text-xs font-semibold text-muted-foreground">{canEstimate ? live ? "Next email expected" : "First email if you start now" : "Campaign activity"}</p>
            {!canEstimate && <p className="text-sm">{c.completedAt ? "Finished " + formatDateTime(c.completedAt, c.timezone) + " · " + c.timezone : c.startedAt ? "Started " + formatDateTime(c.startedAt, c.timezone) + " · " + c.timezone : "Not started yet"}</p>}
            <CampaignClock lastSend={lastSend ? +lastSend.createdAt : null} simulated={!!lastSend?.isTest} target={canEstimate && timing.next ? +timing.next : null} checked={+now} live={live} timezone={c.timezone} />
            {live && <p className="text-xs text-muted-foreground">Updates every 30 seconds. Times are estimates.</p>}
          </div>
        </section>
        {issues.length > 0 && (
          <div className="space-y-2 rounded-2xl border border-warning/40 bg-warning/5 p-4 text-sm">
            <h2 className="font-semibold">Emails that didn’t go out as planned</h2>
            {issues.map((item) => (
              <Link key={item.status + item.reason} className="flex items-center justify-between gap-3 rounded-lg py-1 hover:underline" href={`/campaigns/${id}/review?filter=${item.status}`}>
                <span><strong>{item.count} {item.status}</strong> · {reasons[item.reason ?? ""] ?? (item.status === "failed" ? "Open the message to check the error before retrying." : "Open the message to see why it was skipped.")}</span>
                <ChevronRight className="size-4 shrink-0" />
              </Link>
            ))}
          </div>
        )}
        {usesTest && (
          <div className="flex items-center gap-3 rounded-2xl border bg-secondary px-4 py-3 text-sm">
            <TestModeBadge />
            <span className="text-muted-foreground">
              {onlyTest ? "This is a practice campaign." : "Some accounts here are for practice."} Their emails are marked
              “Simulated”. Nothing sent through them reaches anyone.
            </span>
          </div>
        )}
        {preflight.length > 0 && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Fix {preflight.length === 1 ? "this" : "these"} before you start</AlertTitle>
            <AlertDescription>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {preflight.map((p) => (
                  <li key={p.text}>
                    {p.text}{" "}
                    {p.href && (
                      <Link href={p.href} className="font-medium underline">
                        {p.cta}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
              <Link href="/getting-started" className="mt-2 inline-block text-xs underline">
                See the full setup guide
              </Link>
            </AlertDescription>
          </Alert>
        )}
        {!onlyTest && trust.length > 0 && ["draft", "ready_for_review", "approved", "scheduled", "sending", "paused"].includes(c.status) && (
          <Alert className="border-warning/40 bg-warning/10">
            <AlertTriangle />
            <AlertTitle>Your emails are likely to land in spam</AlertTitle>
            <AlertDescription>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {trust.map((t) => (
                  <li key={t.id}>
                    <span className="font-medium">{t.title}.</span> {t.detail}{" "}
                    {t.href && (
                      <Link href={t.href} className="font-medium underline">
                        {t.cta}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {live && !worker.online && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Email sending is switched off</AlertTitle>
            <AlertDescription>
              Ask the person who looks after Email Engine to turn it back on. Nothing is lost.
              <TechNote>Run <code>pnpm worker</code> on the server.</TechNote>
            </AlertDescription>
          </Alert>
        )}
        {live && worker.online && !timing.next && usableAccounts.every((a) => a.status !== "active") && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>No email account can send right now</AlertTitle>
            <AlertDescription>
              Choose another account or reconnect this one.{" "}
              <Link className="underline" href="/accounts">
                Open email accounts
              </Link>
            </AlertDescription>
          </Alert>
        )}
        {templateChanged && editable && (
          <Alert>
            <AlertTriangle />
            <AlertTitle>You changed the template after preparing these emails</AlertTitle>
            <AlertDescription>Choose Refresh emails to use the new text in emails you haven’t reviewed.</AlertDescription>
          </Alert>
        )}

        {(c.status === "draft" || c.status === "ready_for_review") && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Before you can send</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="divide-y">
                {steps.map((st) => {
                  const inner = (
                    <>
                      {st.done ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <Circle className="size-4 shrink-0 text-muted-foreground" />}
                      <span className={cn("text-sm", st.done ? "text-muted-foreground" : "font-medium")}>{st.label}</span>
                      <span className="ml-auto truncate pl-4 text-right text-xs text-muted-foreground">{st.detail}</span>
                      {st.href && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
                    </>
                  );
                  return (
                    <li key={st.label}>
                      {st.href ? (
                        <Link href={st.href} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-muted/50">
                          {inner}
                        </Link>
                      ) : (
                        <div className="flex items-center gap-3 py-2.5">{inner}</div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Stat label="Leads" value={leadCount} />
          <Stat label="To review" href={`/campaigns/${id}/review?filter=pending`} value={s.pending} hint={s.missingData ? `${s.missingData} missing details` : undefined} />
          <Stat label="Approved, waiting" hint={inFlight ? `${inFlight} in progress` : undefined} value={s.approved + inFlight} />
          <Stat label={onlyTest ? "Simulated" : "Sent"} value={onlyTest ? s.simulated : s.sent} hint={!onlyTest && s.simulated ? `+${s.simulated} simulated` : undefined} tone="brand" />
          <Stat label="Failed" href={`/campaigns/${id}/review?filter=failed`} value={s.failed} tone={s.failed ? "danger" : undefined} />
          <Stat label="Skipped" href={`/campaigns/${id}/review?filter=skipped`} value={s.skipped} hint={s.rejected ? `${s.rejected} rejected` : undefined} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-sm">Sending progress</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <SendProgress sent={delivered} inFlight={inFlight} remaining={s.approved + s.failed} className="h-2.5" />
                <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground tabular">
                  <span>
                    {formatNumber(delivered)} of {formatNumber(toSend)} {usesTest ? "sent or simulated" : "sent"}{toSend ? ` · ${formatPercent(delivered, toSend)}` : ""}
                  </span>
                  <span>
                    {live
                      ? !remaining
                        ? "Nothing left to send"
                        : remaining === 1
                          ? "One message left"
                          : finish.kind === "duration"
                          ? `≈ ${formatDuration(finish.seconds)} of sending time, excluding waits`
                          : finish.kind === "days"
                            ? `≈ ${pluralize(finish.days, "sending day")} to finish at current limits`
                            : "Finish time unavailable"
                      : c.status === "completed"
                        ? `Completed ${formatRelative(c.completedAt)}`
                        : ""}
                  </span>
                </div>
              </div>
              <SendsChart data={chart} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-sm">Schedule</CardTitle>
              {c.status !== "cancelled" && c.status !== "completed" && (
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`/campaigns/${id}/settings`}>Edit</Link>
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <dl className="space-y-3 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Sending hours</dt>
                  <dd className="text-right">
                    {minuteToHHMM(c.windowStartMinute)}–{minuteToHHMM(c.windowEndMinute)}
                    <div className="text-xs text-muted-foreground">{c.timezone}</div>
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Used today</dt>
                  <dd>{(today?.sent ?? 0) + (today?.simulated ?? 0) + inFlight} of {c.dailyLimit} emails</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Days</dt>
                  <dd>{c.sendDays.map((d) => WEEKDAY_LABELS[d - 1]).join(", ")}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Pace</dt>
                  <dd className="text-right">
                    Up to {formatNumber(c.dailyLimit)} a day
                    <div className="text-xs text-muted-foreground">About {formatDuration(c.intervalSeconds)} apart</div>
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Start date</dt>
                  <dd>{c.scheduledAt ? formatDateTime(c.scheduledAt, c.timezone) : "Next available time"}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Right now</dt>
                  <dd className="text-right">
                    {windowOpen ? <Pill tone="success">Open</Pill> : <Pill tone="neutral">Closed</Pill>}
                    {!windowOpen && nextOpen && <div className="mt-1 text-xs text-muted-foreground">opens {formatRelative(nextOpen)}</div>}
                  </dd>
                </div>
                <div className="space-y-1.5 border-t pt-3">
                  <dt className="text-muted-foreground">Sending from</dt>
                  {accounts.length ? (
                    accounts.map((a) => (
                      <dd key={a.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">{a.email}</span>
                        {a.provider === "test" ? <Pill tone="test">Test</Pill> : a.status !== "active" ? <AccountStatusBadge status={a.status} /> : null}
                      </dd>
                    ))
                  ) : (
                    <dd className="text-muted-foreground">None selected</dd>
                  )}
                </div>
              </dl>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm">People in this campaign</CardTitle>
              <p className="text-xs text-muted-foreground">
                {leadCount > people.length
                  ? `Showing ${formatNumber(people.length)} of ${formatNumber(leadCount)}, by email. Search the rest on the review page.`
                  : `${pluralize(leadCount, "person", "people")}, by email.`}
              </p>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href={`/campaigns/${id}/review?filter=all`}>Review all</Link>
            </Button>
          </CardHeader>
          <CardContent className="px-0">
            {people.length ? (
              <div className="max-h-[28rem] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-6">Name</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Subject</TableHead>
                      <TableHead className="pr-6 text-right">Message</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {people.map((p) => {
                      const name = [p.firstName, p.lastName].filter(Boolean).join(" ");
                      return (
                        <TableRow key={p.leadId}>
                          <TableCell className="pl-6 font-medium">{name || <span className="text-muted-foreground">—</span>}</TableCell>
                          <TableCell>
                            <Link className="hover:underline" href={`/campaigns/${id}/review?filter=all&q=${encodeURIComponent(p.email)}`}>
                              {p.email}
                            </Link>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{p.company || "—"}</TableCell>
                          <TableCell className="max-w-xs truncate text-muted-foreground">{p.subject ?? "—"}</TableCell>
                          <TableCell className="pr-6 text-right">
                            {p.status ? <MessageStatusBadge status={p.status} isTest={p.isTest ?? false} /> : <Pill tone="neutral">Not prepared</Pill>}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="px-6 text-sm text-muted-foreground">No leads yet. Add them from the Leads page.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Recent emails</CardTitle>
            <p className="text-xs text-muted-foreground">Newest first. If we try an email again, it appears more than once.</p>
          </CardHeader>
          <CardContent className="px-0">
            {logs.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Recipient</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Detail</TableHead>
                    <TableHead className="pr-6 text-right">When</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="pl-6 font-medium">{l.toEmail}</TableCell>
                      <TableCell>
                        {l.outcome === "sent" || l.outcome === "simulated" ? (
                          <MessageStatusBadge status="sent" isTest={l.isTest} />
                        ) : (
                          <Pill tone={l.outcome === "failed" ? "danger" : l.outcome === "skipped" ? "neutral" : "warning"}>{OUTCOME_LABEL[l.outcome]}</Pill>
                        )}
                      </TableCell>
                      <TableCell className="max-w-md whitespace-normal wrap-anywhere text-xs text-muted-foreground">{l.errorMessage ?? l.errorCode ?? (l.attempt > 1 ? `Attempt ${l.attempt}` : "")}</TableCell>
                      <TableCell className="pr-6 text-right whitespace-nowrap text-muted-foreground">{formatRelative(l.createdAt)}<div className="text-xs">{formatDateTime(l.createdAt, c.timezone)} · {c.timezone}</div></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="px-6 text-sm text-muted-foreground">Nothing sent yet.</p>
            )}
          </CardContent>
        </Card>

        {c.status !== "cancelled" && c.status !== "completed" && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-6">
            {["draft", "ready_for_review", "approved"].includes(c.status) && (
              <ConfirmButton
                variant="ghost"
                destructive
                title="Delete this campaign?"
                description="The campaign and its unsent emails are removed. Leads and templates are not affected."
                confirmLabel="Delete campaign"
                action={deleteCampaignAction.bind(null, id)}
              >
                <Trash2 /> Delete
              </ConfirmButton>
            )}
            <ConfirmButton
              variant="ghost"
              destructive
              title="Cancel this campaign?"
              description="Unsent emails won’t go out and you can’t restart this campaign. To stop for a while, use Pause instead."
              confirmLabel="Cancel campaign"
              action={cancelAction.bind(null, id)}
            >
              <XCircle /> Cancel campaign
            </ConfirmButton>
          </div>
        )}
      </div>
    </>
  );
}
