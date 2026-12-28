import { Terminal } from "lucide-react";
import { cn } from "@/lib/utils";

/** Anything only the person who runs the server can act on. Closed by default, so everyone else can ignore it. */
export function TechNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <details className={cn("mt-1 text-xs", className)}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 font-medium underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden">
        <Terminal className="size-3.5" aria-hidden /> For your technical person
      </summary>
      <div className="mt-1.5 leading-relaxed [&_code]:font-mono">{children}</div>
    </details>
  );
}
