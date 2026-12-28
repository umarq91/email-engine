import Link from "next/link";
import { Plus, Send } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { FilterTabs } from "@/components/filter-tabs";
import { PageHeader } from "@/components/page-header";
import { SendProgress } from "@/components/stat";
import { CampaignStatusBadge } from "@/components/status-badge";
import { PendingResults } from "@/components/navigation-feedback";
import { TableSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumber, formatPercent, formatRelative } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { listCampaigns } from "@/server/campaigns";
import { campaignStatus, type CampaignStatus } from "@/server/db/schema";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Campaigns" };

export default async function CampaignsPage({ searchParams }: PageProps<"/campaigns">) {
  await requireUser();
  const sp = await searchParams;
  const status = typeof sp.status === "string" && (campaignStatus.enumValues as string[]).includes(sp.status) ? (sp.status as CampaignStatus) : undefined;
  const [rows, all] = await Promise.all([listCampaigns(status), status ? listCampaigns() : null]);
  const everything = all ?? rows;
  const countOf = (s: CampaignStatus[]) => everything.filter((r) => s.includes(r.campaign.status)).length;

  return (
    <>
      <PageHeader
        title="Email campaigns"
        description="Choose who to email, check every message, then we send them at a safe pace."
        actions={
          <Button asChild>
            <Link href="/campaigns/new">
              <Plus /> New campaign
            </Link>
          </Button>
        }
      />
      {everything.length === 0 ? (
        <EmptyState
          icon={Send}
          title="No campaigns yet"
          description="Choose your leads and an email. You check every message before anything is sent."
          action={
            <Button asChild>
              <Link href="/campaigns/new">
                <Plus /> New campaign
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <FilterTabs
            pathname="/campaigns"
            param="status"
            current={status ?? "all"}
            baseParams={{}}
            items={[
              { value: "all", label: "All", count: everything.length },
              { value: "draft", label: "Draft", count: countOf(["draft"]) },
              { value: "ready_for_review", label: "To review", count: countOf(["ready_for_review"]) },
              { value: "approved", label: "Approved", count: countOf(["approved"]) },
              { value: "sending", label: "Sending", count: countOf(["sending"]) },
              { value: "scheduled", label: "Scheduled", count: countOf(["scheduled"]) },
              { value: "paused", label: "Paused", count: countOf(["paused"]) },
              { value: "completed", label: "Completed", count: countOf(["completed"]) },
            ]}
          />
          <PendingResults fallback={<TableSkeleton columns={6} rows={6} />}>
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-56">Progress</TableHead>
                  <TableHead className="text-right">Leads</TableHead>
                  <TableHead className="text-right">To review</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                  <TableHead className="text-right">Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ campaign: c, stats: s, leadCount, templateName }) => {
                  const delivered = s.sent + s.simulated;
                  const inFlight = s.queued + s.sending;
                  const toSend = delivered + inFlight + s.approved;
                  return (
                    <TableRow key={c.id} className="relative">
                      <TableCell>
                        <Link href={`/campaigns/${c.id}`} className="font-medium after:absolute after:inset-0">
                          {c.name}
                        </Link>
                        <div className="text-xs text-muted-foreground">{templateName ?? "No template"}</div>
                      </TableCell>
                      <TableCell>
                        <CampaignStatusBadge status={c.status} />
                      </TableCell>
                      <TableCell>
                        {toSend ? (
                          <div className="space-y-1">
                            <SendProgress sent={delivered} inFlight={inFlight} remaining={s.approved} />
                            <div className="text-xs text-muted-foreground tabular">
                              {formatNumber(delivered)} of {formatNumber(toSend)} · {formatPercent(delivered, toSend)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Nothing approved yet</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular">{formatNumber(leadCount)}</TableCell>
                      <TableCell className="text-right tabular">{s.pending ? formatNumber(s.pending) : "—"}</TableCell>
                      <TableCell className="text-right tabular">{s.failed ? <span className="text-destructive">{formatNumber(s.failed)}</span> : "—"}</TableCell>
                      <TableCell className="text-right whitespace-nowrap text-muted-foreground">{formatRelative(c.updatedAt)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          </PendingResults>
        </div>
      )}
    </>
  );
}
