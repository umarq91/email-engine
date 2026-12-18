import { HeaderSkeleton, PageSkeleton, TableSkeleton, ToolbarSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading leads">
      <HeaderSkeleton actions={3} />
      <div className="space-y-4">
        <ToolbarSkeleton pills={6} />
        <TableSkeleton columns={6} rows={10} />
      </div>
    </PageSkeleton>
  );
}
