import Link from "next/link";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Link-based segmented control; keeps other query params and resets pagination. */
export function FilterTabs({
  items,
  param,
  current,
  baseParams,
  pathname,
}: {
  items: { value: string; label: string; count?: number }[];
  param: string;
  current: string;
  baseParams: Record<string, string | undefined>;
  pathname: string;
}) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-full bg-card p-1 text-sm ring-1 ring-border">
      {items.map((it) => {
        const p = new URLSearchParams(Object.entries(baseParams).filter(([, v]) => v) as [string, string][]);
        p.delete("page");
        if (it.value === "all") p.delete(param);
        else p.set(param, it.value);
        return (
          <Link
            key={it.value}
            href={`${pathname}?${p}`}
            scroll={false}
            className={cn(
              "rounded-full px-3.5 py-1.5 whitespace-nowrap transition-colors",
              current === it.value ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {it.label}
            {it.count !== undefined && <span className="ml-1.5 text-xs text-muted-foreground tabular">{formatNumber(it.count)}</span>}
          </Link>
        );
      })}
    </div>
  );
}
