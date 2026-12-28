import { HeaderSkeleton, PageSkeleton, ReviewSkeleton, ToolbarSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading emails to review">
      <HeaderSkeleton back actions={0} />
      <div className="space-y-4">
        <ToolbarSkeleton pills={7} />
        <ReviewSkeleton />
      </div>
    </PageSkeleton>
  );
}
