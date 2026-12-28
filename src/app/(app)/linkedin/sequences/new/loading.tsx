import { HeaderSkeleton, PageSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

/** The first choice: a ready-made sequence or a blank one. */
export default function Loading() {
  return (
    <PageSkeleton label="Loading">
      <HeaderSkeleton back actions={0} />
      <div className="grid gap-4 md:grid-cols-2" aria-hidden>
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="overflow-hidden rounded-2xl border bg-card">
            <Skeleton className="h-40 rounded-none" />
            <div className="space-y-2.5 p-5">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}
