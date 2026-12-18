import { HeaderSkeleton, PageSkeleton, TableSkeleton, ToolbarSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading activity">
      <HeaderSkeleton actions={0} />
      <div className="space-y-4">
        <ToolbarSkeleton pills={4} />
        <TableSkeleton columns={7} rows={10} />
      </div>
    </PageSkeleton>
  );
}
