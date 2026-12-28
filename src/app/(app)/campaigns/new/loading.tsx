import { FormCardsSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

/** Three numbered steps and the form, with the campaign summary beside it. */
export default function Loading() {
  return (
    <PageSkeleton label="Loading the campaign form" className="mx-auto max-w-6xl">
      <HeaderSkeleton back actions={0} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]" aria-hidden>
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-1 rounded-2xl border bg-card p-1.5">
            {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-11 rounded-xl" />)}
          </div>
          <FormCardsSkeleton cards={1} fields={5} />
        </div>
        <div className="space-y-4 rounded-2xl border bg-card p-5">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-6 w-44" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-9 w-full rounded-full" />
          <Skeleton className="h-9 w-full rounded-full" />
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-4 w-full" />)}
        </div>
      </div>
    </PageSkeleton>
  );
}
