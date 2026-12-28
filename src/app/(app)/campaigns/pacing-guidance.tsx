"use client";

import { ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { formatNumber, pluralize } from "@/lib/format";
import { evaluatePace, matchPreset, PACE_PRESETS, recommendedPreset, type PaceInput, type PaceLevel } from "@/lib/pacing";
import { cn } from "@/lib/utils";

const LEVEL = {
  good: { icon: ShieldCheck, title: "This pace looks safe", box: "border-success/30 bg-success/8", icon_: "text-success" },
  caution: { icon: TriangleAlert, title: "Worth a second look", box: "border-warning/40 bg-warning/10", icon_: "text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning" },
  risky: { icon: ShieldAlert, title: "This is too fast for your email account", box: "border-destructive/30 bg-destructive/8", icon_: "text-destructive" },
} satisfies Record<PaceLevel, { icon: React.ComponentType<{ className?: string }>; title: string; box: string; icon_: string }>;

/**
 * Pace presets and a live safety check. Mail is sent from ordinary Gmail accounts, so the pace decides whether
 * Gmail keeps trusting the sender. This only advises; the person always decides.
 */
export function PacingGuidance({
  input,
  onPreset,
}: {
  input: PaceInput;
  onPreset: (p: { dailyLimit: number; intervalSeconds: number }) => void;
}) {
  const result = evaluatePace(input);
  const current = matchPreset(input.dailyLimit, input.intervalSeconds);
  const recommended = recommendedPreset(input.accounts);
  const L = LEVEL[result.level];

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Sending pace" className="grid gap-2 sm:grid-cols-3">
        {PACE_PRESETS.map((p) => {
          const on = current === p.id;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onPreset({ dailyLimit: p.dailyLimit, intervalSeconds: p.intervalSeconds })}
              className={cn(
                "flex flex-col gap-1 rounded-2xl border p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                on ? "border-primary bg-brand-muted/50" : "hover:bg-muted/50",
              )}
            >
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {p.label}
                {recommended === p.id && <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">Recommended</span>}
              </span>
              <span className="tabular text-xs font-medium">
                {p.dailyLimit} a day · every {p.intervalSeconds / 60} min
              </span>
              <span className="text-xs text-muted-foreground">{p.blurb}</span>
            </button>
          );
        })}
      </div>

      <div role="status" className={cn("space-y-2 rounded-2xl border p-4", L.box)}>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <L.icon className={cn("size-4", L.icon_)} aria-hidden />
          {L.title}
        </p>
        <ul className="space-y-1 text-sm text-muted-foreground">
          {result.findings.map((f, i) => (
            <li key={i} className="flex gap-2">
              <span aria-hidden className={cn("mt-2 size-1.5 shrink-0 rounded-full", f.level === "good" ? "bg-success" : f.level === "caution" ? "bg-warning" : "bg-destructive")} />
              <span>{f.text}</span>
            </li>
          ))}
        </ul>
        {result.calendarDays > 0 && (
          <p className="border-t pt-2 text-sm">
            <span className="font-medium">{pluralize(input.leadCount, "lead")}</span> at {formatNumber(result.perDay)} a day takes about{" "}
            <span className="font-medium">{pluralize(result.sendingDays, "sending day")}</span>
            {result.calendarDays > result.sendingDays ? ` (around ${pluralize(result.calendarDays, "calendar day")} on your schedule)` : ""}.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Never sent this kind of email from this address? Start around 20 to 25 a day for the first week and raise it slowly. This is guidance, not a guarantee: replies, returned emails and spam reports matter as much as the pace.
        </p>
      </div>
    </div>
  );
}
