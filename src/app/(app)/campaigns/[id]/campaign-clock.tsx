"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

export function CampaignClock({ lastSend, simulated, target, live, checked, timezone }: {
  lastSend: number | null; simulated: boolean; target: number | null; live: boolean; checked: number; timezone: string;
}) {
  const router = useRouter();
  const [now, setNow] = useState<number | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const initial = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    const refresh = () => {
      if (live && !document.hidden) start(() => router.refresh());
    };
    const poll = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [live, router]);
  const seconds = target && now ? Math.max(0, Math.ceil((target - now) / 1000)) : 0;
  const countdown = seconds >= 86400 ? Math.floor(seconds / 86400) + "d " + Math.floor(seconds / 3600 % 24) + "h"
    : seconds >= 3600 ? Math.floor(seconds / 3600) + "h " + Math.floor(seconds / 60 % 60) + "m"
    : Math.floor(seconds / 60) + "m " + seconds % 60 + "s";
  return (
    <div className="space-y-1 text-sm">
      {target && now && (
        <>
          <p className="text-lg font-semibold">{new Date(target).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })} · your time</p>
          {live && <p className="font-medium tabular-nums">{seconds ? "Eligible in " + countdown : "Eligible now · waiting for the next status update"}</p>}
        </>
      )}
      {now && lastSend && <p className="text-sm">{simulated ? "Last simulation" : "Last email sent"} · {new Date(lastSend).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "medium" })} (your time)</p>}
      {now && <p className="text-xs text-muted-foreground">Your clock · {new Date(now).toLocaleTimeString()} ({Intl.DateTimeFormat().resolvedOptions().timeZone})</p>}
      {target && now && timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone && (
        <p className="text-xs text-muted-foreground">Campaign time · {new Date(target).toLocaleString("en-US", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" })} ({timezone})</p>
      )}
      <button type="button" disabled={pending} className="inline-flex items-center gap-1.5 pt-1 text-xs font-medium hover:underline" onClick={() => start(() => router.refresh())}>
        <RefreshCw className={pending ? "size-3 animate-spin" : "size-3"} />
        {pending ? "Refreshing…" : "Refresh"} {now && "· checked " + new Date(checked).toLocaleTimeString()}
      </button>
    </div>
  );
}
