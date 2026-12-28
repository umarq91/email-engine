import { HeaderSkeleton, LinkedInQueueSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading LinkedIn outreach">
      <HeaderSkeleton actions={3} />
      <LinkedInQueueSkeleton />
    </PageSkeleton>
  );
}
