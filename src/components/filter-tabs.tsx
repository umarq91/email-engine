"use client";

import Link from "next/link";
import { usePendingHref } from "@/components/navigation-feedback";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Link-based segmented control; keeps other query params and resets pagination. The clicked tab lights up at once. */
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
  const pending = usePendingHref();
  const links = items.map((it) => {
    const p = new URLSearchParams(Object.entries(baseParams).filter(([, v]) => v) as [string, string][]);
    p.delete("page");
    if (it.value === "all") p.delete(param);
    else p.set(param, it.value);
    const query = p.toString();
    return { ...it, href: query ? `${pathname}?${query}` : pathname };
  });
  const active = links.find((l) => l.href === pending)?.value ?? current;
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-full bg-card p-1 text-sm ring-1 ring-border">
      {links.map((it) => {
        const on = active === it.value;
        return (
          <Link
            key={it.value}
            href={it.href}
            aria-current={on ? "page" : undefined}
            scroll={false}
            className={cn(
              "rounded-full px-3.5 py-1.5 whitespace-nowrap transition-colors",
              on ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {it.label}
            {it.count !== undefined && <span className={cn("ml-1.5 text-xs tabular", on ? "opacity-80" : "text-muted-foreground")}>{formatNumber(it.count)}</span>}
          </Link>
        );
      })}
    </div>
  );
}
