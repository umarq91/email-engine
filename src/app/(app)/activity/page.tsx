import Link from "next/link";
import { count, desc, eq, sql } from "drizzle-orm";
import { Activity } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { FilterTabs } from "@/components/filter-tabs";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { PendingResults } from "@/components/navigation-feedback";
import { TableSkeleton } from "@/components/skeletons";
import { MessageStatusBadge, Pill } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { describeAudit } from "@/lib/audit-labels";
import { formatDateTime } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { auditLogs, campaigns, sendingAccounts, sendingLogs, users } from "@/server/db/schema";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Activity" };

const OUTCOMES = ["sent", "simulated", "retrying", "failed", "skipped", "requeued"] as const;
const OUTCOME_LABEL: Record<string, string> = { retrying: "Will retry", failed: "Failed", skipped: "Skipped", requeued: "Moved back to waiting" };

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  await requireUser();
  const sp = await searchParams;
  const tab = sp.tab === "audit" ? "audit" : "sending";
  const outcome = typeof sp.outcome === "string" && (OUTCOMES as readonly string[]).includes(sp.outcome) ? (sp.outcome as (typeof OUTCOMES)[number]) : undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const pageSize = 50;

  return (
    <>
      <PageHeader title="Activity" description="Every email we tried to send, and everything your team has done." />
      <div className="space-y-4">
        <FilterTabs
          pathname="/activity"
          param="tab"
          current={tab === "audit" ? "audit" : "all"}
          baseParams={{}}
          items={[
            { value: "all", label: "Emails" },
            { value: "audit", label: "Team activity" },
          ]}
        />
        {tab === "sending" ? <SendingLog outcome={outcome} page={page} pageSize={pageSize} /> : <AuditLog page={page} pageSize={pageSize} />}
      </div>
    </>
  );
}

async function SendingLog({ outcome, page, pageSize }: { outcome?: (typeof OUTCOMES)[number]; page: number; pageSize: number }) {
  const where = outcome ? eq(sendingLogs.outcome, outcome) : undefined;
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ log: sendingLogs, campaignName: campaigns.name, account: sendingAccounts.email })
      .from(sendingLogs)
      .leftJoin(campaigns, eq(campaigns.id, sendingLogs.campaignId))
      .leftJoin(sendingAccounts, eq(sendingAccounts.id, sendingLogs.sendingAccountId))
      .where(where)
      .orderBy(desc(sendingLogs.createdAt), desc(sendingLogs.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(sendingLogs).where(where),
  ]);
  return (
    <div className="space-y-3">
      <FilterTabs
        pathname="/activity"
        param="outcome"
        current={outcome ?? "all"}
        baseParams={{}}
        items={[{ value: "all", label: "All results" }, ...OUTCOMES.map((o) => ({ value: o, label: o === "sent" ? "Sent" : o === "simulated" ? "Simulated" : OUTCOME_LABEL[o] }))]}
      />
      <PendingResults fallback={<TableSkeleton columns={6} rows={10} />}>
      {rows.length ? (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Sent to</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Campaign</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead className="text-right">Tries</TableHead>
                  <TableHead>What happened</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ log: l, campaignName, account }) => (
                  <TableRow key={l.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(l.createdAt)}</TableCell>
                    <TableCell className="font-medium">{l.toEmail}</TableCell>
                    <TableCell>
                      {l.outcome === "sent" || l.outcome === "simulated" ? (
                        <MessageStatusBadge status="sent" isTest={l.isTest} />
                      ) : (
                        <Pill tone={l.outcome === "failed" ? "danger" : l.outcome === "skipped" ? "neutral" : "warning"}>{OUTCOME_LABEL[l.outcome]}</Pill>
                      )}
                    </TableCell>
                    <TableCell className="max-w-48 truncate">
                      {l.campaignId ? (
                        <Link href={`/campaigns/${l.campaignId}`} className="hover:underline">
                          {campaignName}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="max-w-48 truncate text-muted-foreground">{account ?? "—"}</TableCell>
                    <TableCell className="text-right tabular">{l.attempt}</TableCell>
                    <TableCell className="max-w-sm truncate text-xs text-muted-foreground" title={[l.errorMessage, l.errorCode && `(${l.errorCode})`].filter(Boolean).join(" ") || undefined}>
                      {l.errorMessage ?? l.errorCode}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} pageSize={pageSize} total={total} pathname="/activity" params={{ outcome }} />
        </div>
      ) : (
        <EmptyState icon={Activity} title="No emails yet" description="Every email we send, skip or try again shows up here." />
      )}
      </PendingResults>
    </div>
  );
}

async function AuditLog({ page, pageSize }: { page: number; pageSize: number }) {
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ log: auditLogs, userName: users.name, userEmail: users.email })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(auditLogs).where(sql`true`),
  ]);
  const link = (type: string | null, id: string | null) =>
    type === "campaign" && id ? `/campaigns/${id}` : type === "template" && id ? `/templates/${id}` : type === "lead_import" && id ? `/leads?import=${id}` : null;
  return <PendingResults fallback={<TableSkeleton columns={4} rows={10} />}>{rows.length ? (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>What</TableHead>
              <TableHead>IP address</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ log, userName, userEmail }) => {
              const href = link(log.entityType, log.entityId);
              return (
                <TableRow key={log.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(log.createdAt)}</TableCell>
                  <TableCell>{userName ? <span title={userEmail ?? undefined}>{userName}</span> : <span className="text-muted-foreground">System</span>}</TableCell>
                  <TableCell>{href ? <Link href={href} className="hover:underline">{describeAudit(log.action, log.metadata)}</Link> : describeAudit(log.action, log.metadata)}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{log.ip ?? ""}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <Pager page={page} pageSize={pageSize} total={total} pathname="/activity" params={{ tab: "audit" }} />
    </div>
  ) : (
    <EmptyState icon={Activity} title="No activity yet" />
  )}</PendingResults>;
}
