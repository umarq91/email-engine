import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderSkeleton, PageSkeleton, StatsSkeleton } from "@/components/skeletons";

function Panel({ className, rows }: { className: string; rows?: boolean }) {
  return (
    <Card className={className}>
      <CardContent className="space-y-4">
        <Skeleton className="h-5 w-36" />
        {rows ? Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-9 shrink-0 rounded-full" />
            <Skeleton className="h-4 flex-1" />
          </div>
        )) : <Skeleton className="h-52 w-full rounded-xl" />}
      </CardContent>
    </Card>
  );
}

/** The overview, and the fallback for any page without a loading screen of its own. */
export default function Loading() {
  return (
    <PageSkeleton>
      <HeaderSkeleton actions={2} />
      <div className="space-y-5" aria-hidden>
        <StatsSkeleton />
        <div className="grid gap-4 lg:grid-cols-12">
          <Panel className="lg:col-span-5" />
          <Panel className="lg:col-span-3" />
          <Panel className="lg:col-span-4" rows />
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <Panel className="lg:col-span-5" rows />
          <Panel className="lg:col-span-4" />
          <Panel className="lg:col-span-3" />
        </div>
      </div>
    </PageSkeleton>
  );
}
