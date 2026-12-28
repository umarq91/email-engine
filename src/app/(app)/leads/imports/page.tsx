import Link from "next/link";
import { History } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Pill } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatNumber } from "@/lib/format";
import { requireUser } from "@/server/auth/session";
import { listImports } from "@/server/leads";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Import history" };

export default async function ImportsPage() {
  await requireUser();
  const imports = await listImports(100);
  return (
    <>
      <PageHeader back={{ href: "/leads", label: "Leads" }} title="Import history" description="Every file you uploaded and what happened to the people in it." />
      {imports.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Rows</TableHead>
                <TableHead className="text-right">New</TableHead>
                <TableHead className="text-right">Updated</TableHead>
                <TableHead className="text-right">Already there</TableHead>
                <TableHead className="text-right">Not added</TableHead>
                <TableHead>Imported</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {imports.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="font-medium">{i.fileName}</TableCell>
                  <TableCell>
                    <Pill tone={i.status === "completed" ? "success" : i.status === "failed" ? "danger" : "info"}>
                      {i.status === "completed" ? "Completed" : i.status === "failed" ? "Failed" : "In progress"}
                    </Pill>
                  </TableCell>
                  <TableCell className="text-right tabular">{formatNumber(i.totalRows)}</TableCell>
                  <TableCell className="text-right tabular">{formatNumber(i.createdCount)}</TableCell>
                  <TableCell className="text-right tabular">{formatNumber(i.updatedCount)}</TableCell>
                  <TableCell className="text-right tabular">{formatNumber(i.unchangedCount)}</TableCell>
                  <TableCell className="text-right tabular">{formatNumber(i.excludedCount + i.rejectedCount)}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(i.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/leads?import=${i.id}`}>Leads</Link>
                      </Button>
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/campaigns/new?import=${i.id}`}>New campaign</Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyState icon={History} title="No imports yet" action={<Button asChild><Link href="/leads/import">Import leads</Link></Button>} />
      )}
    </>
  );
}
