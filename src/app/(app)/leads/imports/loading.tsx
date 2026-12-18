import { HeaderSkeleton, PageSkeleton, TableSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading import history">
      <HeaderSkeleton back />
      <TableSkeleton columns={6} rows={6} />
    </PageSkeleton>
  );
}
