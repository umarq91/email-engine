import { HeaderSkeleton, PageSkeleton, TableSkeleton, ToolbarSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading campaigns">
      <HeaderSkeleton />
      <div className="space-y-4">
        <ToolbarSkeleton pills={4} />
        <TableSkeleton columns={5} rows={6} />
      </div>
    </PageSkeleton>
  );
}
