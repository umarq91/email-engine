import { FormCardsSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading settings">
      <HeaderSkeleton actions={0} description={false} />
      <FormCardsSkeleton cards={3} fields={4} />
    </PageSkeleton>
  );
}
