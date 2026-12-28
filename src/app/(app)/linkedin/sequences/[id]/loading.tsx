import { HeaderSkeleton, PageSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

/** The sequence editor: the diagram with the step panel beside it. */
export default function Loading() {
  return (
    <PageSkeleton label="Loading the sequence">
      <HeaderSkeleton back />
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-16 w-full rounded-2xl" />
        <Skeleton className="h-9 w-80 max-w-full rounded-lg" />
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
          <Skeleton className="h-[60dvh] min-h-96 rounded-2xl lg:h-[72dvh]" />
          <div className="space-y-3 rounded-2xl border bg-card p-5">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4 w-full" />
            <div className="grid gap-2 sm:grid-cols-2">
              {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
            </div>
          </div>
        </div>
      </div>
    </PageSkeleton>
  );
}
