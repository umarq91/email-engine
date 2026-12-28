import { HeaderSkeleton, PageSkeleton, PanelSkeleton, StatsSkeleton, TableSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the campaign">
      <HeaderSkeleton back actions={2} description={false} />
      <div className="space-y-6">
        <div className="grid gap-4 rounded-2xl border bg-card p-5 lg:grid-cols-[1.4fr_1fr]" aria-hidden>
          <div className="space-y-3">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-6 w-64 max-w-full" />
            <Skeleton className="h-4 w-full max-w-md" />
            <Skeleton className="h-4 w-56" />
          </div>
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
        <StatsSkeleton count={6} className="gap-3 md:grid-cols-3 lg:grid-cols-6" />
        <div className="grid gap-6 lg:grid-cols-3">
          <PanelSkeleton className="lg:col-span-2" />
          <PanelSkeleton />
        </div>
        <TableSkeleton columns={5} rows={5} />
      </div>
    </PageSkeleton>
  );
}
