import Link from "next/link";
import { AlertTriangle, ArrowRight, Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SetupCard } from "@/components/setup-checklist";
import { TechNote } from "@/components/tech-note";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { describeAudit } from "@/lib/audit-labels";
import { formatRelative, pluralize } from "@/lib/format";
import { sampleOverview, type OverviewData } from "@/lib/overview-data";
import { activeCampaignIds, recentAudit, workspaceTotals } from "@/server/analytics";
import { requireUser } from "@/server/auth/session";
import { getCampaignDetail, sendsPerDay } from "@/server/campaigns";
import { getSettings } from "@/server/settings";
import { getSetupStatus } from "@/server/setup";
import { getWorkerStatus } from "@/server/worker-status";
import { OverviewBoard } from "./overview-board";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const user = await requireUser();
  const settings = await getSettings();
  const [totals, ids, chart, audit, worker, setupStatus] = await Promise.all([
    workspaceTotals(),
    activeCampaignIds(),
    sendsPerDay(null, 14, settings.defaultTimezone),
    recentAudit(8),
    getWorkerStatus(),
    getSetupStatus(),
  ]);
  const active = (await Promise.all(ids.map((id) => getCampaignDetail(id)))).filter((d): d is NonNullable<typeof d> => !!d);
  const m = totals.messages;

  const firstName = user.name.split(" ")[0];
  // The one thing most worth doing now: emails nobody has read come before emails nobody has started.
  const toReview = active.find((d) => d.stats.pending > 0);
  const toStart = active.find((d) => d.campaign.status === "approved" && d.stats.approved > 0);
  const nextStep = toReview
    ? { title: `${pluralize(toReview.stats.pending, "email")} waiting for your review`, text: `In “${toReview.campaign.name}”. Nothing is sent until you approve it.`, href: `/campaigns/${toReview.campaign.id}/review`, cta: "Review emails" }
    : toStart
      ? { title: `“${toStart.campaign.name}” is ready to send`, text: `${pluralize(toStart.stats.approved, "approved email")} waiting for you to press start.`, href: `/campaigns/${toStart.campaign.id}`, cta: "Open campaign" }
      : null;

  const real: OverviewData = {
    leads: { total: totals.leads.total, ready: totals.leads.ready },
    messages: { pending: m.pending, approved: m.approved, sent: m.sent, simulated: m.simulated, sentToday: m.sentToday, failed: m.failed, skipped: m.skipped },
    accountsLimited: totals.accounts.rateLimited + totals.accounts.attention,
    chart,
    campaigns: active.map(({ campaign: c, stats: s }) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      delivered: s.sent + s.simulated,
      inFlight: s.queued + s.sending,
      approved: s.approved,
      pending: s.pending,
    })),
    activity: audit.slice(0, 6).map(({ log, userName }) => ({ id: String(log.id), who: userName, what: describeAudit(log.action, log.metadata), ago: formatRelative(log.createdAt) })),
  };

  return (
    <>
      <PageHeader
        title="Overview"
        description={`Welcome back, ${firstName}. Here’s where things stand.`}
        actions={
          <>
            <Button asChild size="lg">
              <Link href="/campaigns/new">
                <Plus /> New campaign
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/leads/import">Import leads</Link>
            </Button>
          </>
        }
      />

      <div className="space-y-5">
        {!worker.online && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Email sending is switched off</AlertTitle>
            <AlertDescription>
              Your approved emails are safe and will go out once it is back on. Ask the person who looks after Email Engine to turn it on.
              <TechNote>Run <code>pnpm worker</code> on the server.</TechNote>
            </AlertDescription>
          </Alert>
        )}
        {totals.accounts.attention > 0 && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>{totals.accounts.attention === 1 ? "An email account needs" : `${totals.accounts.attention} email accounts need`} attention</AlertTitle>
            <AlertDescription>
              <Link href="/accounts" className="underline">
                Open email accounts to reconnect
              </Link>
              . Its emails are waiting, not lost.
            </AlertDescription>
          </Alert>
        )}

        {nextStep && (
          <section aria-label="Next step" className="flex flex-col gap-3 rounded-2xl border border-primary/40 bg-brand-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-base font-semibold wrap-anywhere">{nextStep.title}</p>
              <p className="text-sm wrap-anywhere text-muted-foreground">{nextStep.text}</p>
            </div>
            <Button asChild className="shrink-0 self-start sm:self-center"><Link href={nextStep.href}>{nextStep.cta} <ArrowRight /></Link></Button>
          </section>
        )}

        <OverviewBoard
          real={real}
          sample={sampleOverview()}
          workerOnline={worker.online}
          setup={!setupStatus.complete ? <SetupCard status={setupStatus} /> : null}
        />
      </div>
    </>
  );
}
