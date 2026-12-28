import Link from "next/link";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <EmptyState
      icon={SearchX}
      title="We couldn’t find that"
      description="It may have been deleted, or the link may be incomplete."
      action={<Button asChild><Link href="/">Go to Overview</Link></Button>}
    />
  );
}
