import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderSkeleton, PageSkeleton, StepsSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the setup guide">
      <HeaderSkeleton actions={0} />
      <div className="space-y-8">
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-6 w-72 max-w-full" />
            <Skeleton className="h-3.5 w-96 max-w-full" />
            <Skeleton className="h-2.5 w-full rounded-full" />
          </CardContent>
        </Card>
        <StepsSkeleton steps={5} />
      </div>
    </PageSkeleton>
  );
}
