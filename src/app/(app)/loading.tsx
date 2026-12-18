import { HeaderSkeleton, PageSkeleton, PanelSkeleton, StatsSkeleton, TableSkeleton } from "@/components/skeletons";

/** The overview, and the fallback for any page without a loading screen of its own. */
export default function Loading() {
  return (
    <PageSkeleton>
      <HeaderSkeleton actions={2} />
      <div className="space-y-6">
        <StatsSkeleton />
        <div className="grid gap-4 lg:grid-cols-3">
          <PanelSkeleton className="lg:col-span-2" />
          <PanelSkeleton />
        </div>
        <TableSkeleton columns={4} rows={4} />
      </div>
    </PageSkeleton>
  );
}
