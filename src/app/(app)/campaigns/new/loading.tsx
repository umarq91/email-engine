import { FormCardsSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the campaign form">
      <HeaderSkeleton back actions={0} />
      <FormCardsSkeleton cards={5} fields={3} />
    </PageSkeleton>
  );
}
