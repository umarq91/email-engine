import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading sending accounts">
      <HeaderSkeleton actions={2} />
      <div className="grid gap-3 md:grid-cols-2" aria-hidden>
        {Array.from({ length: 2 }, (_, i) => (
          <Card key={i}>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-2">
                  <Skeleton className="h-5 w-52" />
                  <Skeleton className="h-3.5 w-32" />
                </div>
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 3 }, (_, k) => (
                  <Skeleton key={k} className="h-12 rounded-lg" />
                ))}
              </div>
              <div className="flex gap-2">
                <Skeleton className="h-8 w-24 rounded-full" />
                <Skeleton className="h-8 w-24 rounded-full" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </PageSkeleton>
  );
}
