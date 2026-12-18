import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the importer">
      <HeaderSkeleton back actions={0} />
      <div className="mb-6 flex gap-6" aria-hidden>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-5 w-24" />
        ))}
      </div>
      <Card>
        <CardContent>
          <Skeleton className="h-56 w-full rounded-2xl" />
        </CardContent>
      </Card>
    </PageSkeleton>
  );
}
