import { CardGridSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading templates">
      <HeaderSkeleton />
      <CardGridSkeleton count={6} />
    </PageSkeleton>
  );
}
