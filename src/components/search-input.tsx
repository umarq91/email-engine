"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import { useBeginNavigation } from "@/components/navigation-feedback";
import { Input } from "@/components/ui/input";

/** Debounced search box that writes `?q=` and resets pagination. */
export function SearchInput({ placeholder = "Search…", param = "q" }: { placeholder?: string; param?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [value, setValue] = useState(sp.get(param) ?? "");
  const [pending, start] = useTransition();
  const begin = useBeginNavigation();

  useEffect(() => {
    const current = sp.get(param) ?? "";
    if (value === current) return;
    const t = setTimeout(() => {
      const next = new URLSearchParams(sp);
      if (value) next.set(param, value);
      else next.delete(param);
      next.delete("page");
      begin(`${pathname}?${next}`);
      start(() => router.replace(`${pathname}?${next}`));
    }, 300);
    return () => clearTimeout(t);
  }, [value, sp, param, pathname, router, begin]);

  return (
    <div className="relative w-full sm:w-80">
      {pending ? (
        <Loader2 className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
      ) : (
        <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
      )}
      <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} className="rounded-full pl-10" />
    </div>
  );
}
