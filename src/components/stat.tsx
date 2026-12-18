import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Lift, SegmentBar } from "@/components/motion";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";

/** Metric card. `feature` gives the deep-green hero treatment; `href` adds the arrow button. */
export function Stat({
  label,
  value,
  hint,
  tone,
  feature,
  href,
  className,
}: {
  label: string;
  value: number | string;
  hint?: React.ReactNode;
  tone?: "danger" | "success" | "brand";
  feature?: boolean;
  href?: string;
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className={cn("text-sm font-medium", feature ? "opacity-90" : "text-foreground/80")}>{label}</div>
        {href && (
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors",
              feature ? "border-white/40 group-hover/stat:bg-white/15" : "border-foreground/25 group-hover/stat:bg-foreground group-hover/stat:text-background",
            )}
          >
            <ArrowUpRight className="size-4" />
          </span>
        )}
      </div>
      <div
        className={cn(
          "mt-3 text-4xl leading-none font-semibold tracking-tight tabular",
          !feature && tone === "danger" && "text-destructive",
          !feature && tone === "success" && "text-success",
        )}
      >
        {typeof value === "number" ? formatNumber(value) : value}
      </div>
      {hint && (
        <div className={cn("mt-3 text-xs", feature ? "opacity-80" : "text-muted-foreground")}>
          {hint}
        </div>
      )}
    </>
  );
  const cls = cn("group/stat relative block overflow-hidden rounded-2xl p-5", feature ? "card-feature" : "bg-card ring-1 ring-border", className);
  // The link stays still; only the card face lifts, so the pointer target never slides out from under the cursor.
  return href ? (
    <Link href={href} className="block rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <Lift>
        <div className={cls}>{body}</div>
      </Lift>
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Stacked progress: delivered / in flight / remaining (hatched). */
export function SendProgress({ sent, inFlight, remaining, className }: { sent: number; inFlight: number; remaining: number; className?: string }) {
  return (
    <SegmentBar
      className={className}
      label="Send progress"
      segments={[
        { value: sent, className: "rounded-full bg-primary" },
        { value: inFlight, className: "bg-brand-soft" },
        { value: remaining, className: "hatch" },
      ]}
    />
  );
}
