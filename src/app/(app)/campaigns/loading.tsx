import { HeaderSkeleton, PageSkeleton, TabsSkeleton, TableSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading campaigns">
      <HeaderSkeleton />
      <div className="space-y-4">
        <TabsSkeleton />
        <TableSkeleton columns={6} rows={6} />
      </div>
    </PageSkeleton>
  );
}
