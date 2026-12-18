import Link from "next/link";
import { AlertTriangle, Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SetupCard } from "@/components/setup-checklist";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { describeAudit } from "@/lib/audit-labels";
import { formatRelative } from "@/lib/format";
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
        title="Dashboard"
        description={`Welcome back, ${firstName}. Plan, review and send your outreach with ease.`}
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
            <AlertTitle>The sending worker is not running</AlertTitle>
            <AlertDescription>
              Approved messages stay queued until it is. Start it with <code className="font-mono">pnpm worker</code>.
            </AlertDescription>
          </Alert>
        )}
        {totals.accounts.attention > 0 && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>{totals.accounts.attention === 1 ? "A sending account needs" : `${totals.accounts.attention} sending accounts need`} attention</AlertTitle>
            <AlertDescription>
              <Link href="/accounts" className="underline">
                Reconnect on the Sending Accounts page
              </Link>
              . Its messages are waiting, not lost.
            </AlertDescription>
          </Alert>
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
