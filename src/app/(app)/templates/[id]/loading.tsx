import { EditorSkeleton, HeaderSkeleton, PageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the template editor">
      <HeaderSkeleton back actions={0} description={false} />
      <EditorSkeleton />
    </PageSkeleton>
  );
}
