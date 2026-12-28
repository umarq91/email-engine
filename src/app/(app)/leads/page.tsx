import Link from "next/link";
import { eq } from "drizzle-orm";
import { FileUp, History, Users } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { FilterTabs } from "@/components/filter-tabs";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { SearchInput } from "@/components/search-input";
import { PendingResults } from "@/components/navigation-feedback";
import { TableSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { db } from "@/server/db";
import { leadImports } from "@/server/db/schema";
import { leadCounts, listLeads, parseLeadQuery } from "@/server/leads";
import { AddLeadDialog } from "./add-lead-dialog";
import { LeadsTable } from "./leads-table";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Leads" };

export default async function LeadsPage({ searchParams }: PageProps<"/leads">) {
  await requireUser();
  const sp = await searchParams;
  const query = parseLeadQuery(sp);
  const [{ rows, total, page, pageSize }, counts, imp] = await Promise.all([
    listLeads(query),
    leadCounts(),
    query.importId ? db.select().from(leadImports).where(eq(leadImports.id, query.importId)).then((r) => r[0]) : null,
  ]);

  const filter: Record<string, string> = {};
  if (query.q) filter.q = query.q;
  if (query.status && query.status !== "all") filter.status = query.status;
  if (query.importId) filter.import = query.importId;
  const params = { ...filter, sort: query.sort, dir: query.dir, size: String(pageSize) };

  return (
    <>
      <PageHeader
        title="Leads"
        description={`${formatNumber(counts.total)} people you can reach out to`}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/leads/imports">
                <History /> Import history
              </Link>
            </Button>
            <AddLeadDialog variant="outline" />
            <Button asChild>
              <Link href="/leads/import">
                <FileUp /> Import leads
              </Link>
            </Button>
          </>
        }
      />
      {counts.total === 0 ? (
        <EmptyState
          icon={Users}
          title="No leads yet"
          description="Import a CSV or Excel file, or add a lead by hand. We check every address for you."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button asChild>
                <Link href="/leads/import">
                  <FileUp /> Import leads
                </Link>
              </Button>
              <AddLeadDialog variant="outline" />
            </div>
          }
        />
      ) : (
        <div className="space-y-4">
          {imp && (
            <div className="flex items-center justify-between rounded-2xl border bg-muted/40 px-3 py-2 text-sm">
              <span>
                Showing leads from import <span className="font-medium">{imp.fileName}</span>
              </span>
              <Link href="/leads" className="text-xs text-muted-foreground hover:text-foreground">
                Clear
              </Link>
            </div>
          )}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <FilterTabs
              pathname="/leads"
              param="status"
              current={query.status ?? "all"}
              baseParams={params}
              items={[
                { value: "all", label: "All" },
                { value: "ready", label: "Ready" },
                { value: "issues", label: "Missing details" },
                { value: "invalid", label: "Wrong address", count: counts.invalid },
                { value: "excluded", label: "Left out", count: counts.excluded },
                { value: "suppressed", label: "Do not email" },
              ]}
            />
            <SearchInput placeholder="Search name, email, company…" />
          </div>
          <PendingResults fallback={<TableSkeleton columns={6} rows={10} />}>
          {rows.length ? (
            <div className="space-y-4">
              <LeadsTable
                key={JSON.stringify(params) + page}
                rows={rows.map(({ lead, suppressed, campaignCount }) => ({
                  ...lead,
                  createdAt: lead.createdAt.toISOString(),
                  updatedAt: undefined,
                  suppressed,
                  campaignCount,
                }))}
                total={total}
                filter={filter}
                sort={{ sort: query.sort ?? "created", dir: query.dir ?? "desc" }}
              />
              <Pager page={page} pageSize={pageSize} total={total} pathname="/leads" params={params} />
            </div>
          ) : (
            <EmptyState icon={Users} title="No leads match" description="Try a different search or filter." />
          )}
          </PendingResults>
        </div>
      )}
    </>
  );
}
