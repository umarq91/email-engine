import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderSkeleton, ListRowsSkeleton, PageSkeleton, ToolbarSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading messages to review">
      <HeaderSkeleton back actions={0} />
      <div className="space-y-4">
        <ToolbarSkeleton pills={7} />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card className="py-0">
            <ListRowsSkeleton rows={8} />
          </Card>
          <Card className="space-y-4 p-5">
            <Skeleton className="h-5 w-56" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-64 w-full rounded-xl" />
            <div className="flex gap-2">
              <Skeleton className="h-9 w-24 rounded-full" />
              <Skeleton className="h-9 w-24 rounded-full" />
            </div>
          </Card>
        </div>
      </div>
    </PageSkeleton>
  );
}
