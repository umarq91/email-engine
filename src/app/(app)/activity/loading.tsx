import { HeaderSkeleton, PageSkeleton, TableSkeleton, TabsSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading activity">
      <HeaderSkeleton actions={0} />
      <div className="space-y-4">
        <TabsSkeleton className="w-56" />
        <TabsSkeleton />
        <TableSkeleton columns={6} rows={10} />
      </div>
    </PageSkeleton>
  );
}
