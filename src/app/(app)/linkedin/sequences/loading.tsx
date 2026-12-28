import { HeaderSkeleton, PageSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading your sequences">
      <HeaderSkeleton back />
      <ul className="divide-y rounded-2xl border bg-card" aria-hidden>
        {Array.from({ length: 4 }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="hidden h-8 w-24 rounded-full sm:block" />
            <Skeleton className="h-8 w-32 rounded-full" />
          </li>
        ))}
      </ul>
    </PageSkeleton>
  );
}
