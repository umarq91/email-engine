import { FormCardsSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading campaign settings">
      <HeaderSkeleton back actions={0} />
      <FormCardsSkeleton cards={4} fields={3} />
    </PageSkeleton>
  );
}
