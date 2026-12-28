import { FormCardsSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading campaign settings" className="mx-auto max-w-3xl">
      <HeaderSkeleton back actions={0} description={false} />
      <FormCardsSkeleton cards={4} fields={3} />
    </PageSkeleton>
  );
}
