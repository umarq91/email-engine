"use client";

import { Bar, BarChart, Cell, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

const config = {
  sent: { label: "Sent", color: "var(--chart-1)" },
  simulated: { label: "Simulated (test)", color: "var(--chart-2)" },
} satisfies ChartConfig;

type Row = { day: string; sent: number; simulated: number };

/** Pill-shaped bars: the busiest day is solid green, others light, empty days are hatched stubs. */
export function SendsChart({ data, height = 200 }: { data: Row[]; height?: number }) {
  const rows = data.map((d) => ({
    ...d,
    total: d.sent + d.simulated,
    label: new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
    short: new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric" }),
  }));
  const peak = Math.max(0, ...rows.map((r) => r.total));
  // Empty days keep a visible stub so the rhythm of the chart stays readable.
  const stub = Math.max(peak * 0.12, 0.6);
  const chartRows = rows.map((r) => ({ ...r, plot: r.total || stub }));
  return (
    <ChartContainer config={config} className="w-full" style={{ height }}>
      <BarChart data={chartRows} margin={{ left: 0, right: 0, top: 18, bottom: 0 }} barCategoryGap="14%">
        <defs>
          <pattern id="ee-hatch-bars" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: "var(--muted-foreground)" }} strokeOpacity={0.5} strokeWidth={1.5} />
          </pattern>
        </defs>
        <XAxis dataKey="short" tickLine={false} axisLine={false} tickMargin={10} interval={0} fontSize={12} />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              hideIndicator
              labelFormatter={(_, p) => p?.[0]?.payload?.label}
              formatter={(_, __, item) => {
                const r = item.payload as (typeof chartRows)[number];
                return (
                  <span className="tabular">
                    <span className="font-semibold">{r.sent}</span> sent{r.simulated ? <span className="text-muted-foreground"> · +{r.simulated} simulated</span> : null}
                  </span>
                );
              }}
            />
          }
        />
        <Bar dataKey="plot" radius={999} maxBarSize={34} isAnimationActive animationDuration={650} animationEasing="ease-out">
          {chartRows.map((r) => (
            <Cell
              key={r.day}
              fill={r.total === 0 ? "url(#ee-hatch-bars)" : r.total === peak ? "var(--chart-1)" : "var(--chart-2)"}
              stroke={r.total === 0 ? "var(--border)" : "none"}
            />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
