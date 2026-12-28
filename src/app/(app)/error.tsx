"use client";

import { useEffect } from "react";
import Link from "next/link";
import { CloudAlert, RefreshCw } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <EmptyState
      icon={CloudAlert}
      title="This page didn’t load"
      description="It may be a brief connection problem. Try again. If it keeps happening, tell the person who looks after Email Engine."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => retry()}><RefreshCw /> Try again</Button>
          <Button variant="outline" asChild><Link href="/">Go to Overview</Link></Button>
        </div>
      }
    />
  );
}
