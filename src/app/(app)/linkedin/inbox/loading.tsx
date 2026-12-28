import { HeaderSkeleton, InboxSkeleton, PageSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading LinkedIn inbox">
      <HeaderSkeleton />
      <Skeleton className="mb-3 h-4 w-32" aria-hidden />
      <InboxSkeleton />
    </PageSkeleton>
  );
}
