"use client";

import { Cell, Pie, PieChart } from "recharts";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";

const config = { v: { label: "Messages" } } satisfies ChartConfig;

export type GaugeData = { delivered: number; queued: number; review: number; failed: number };

/** Half-donut: delivered (solid), in the queue (light), awaiting review (hatched), failed (red). */
export function DeliveryGauge({ data }: { data: GaugeData }) {
  const total = data.delivered + data.queued + data.review + data.failed;
  const slices = [
    { key: "delivered", value: data.delivered, fill: "var(--chart-1)" },
    { key: "queued", value: data.queued, fill: "var(--chart-2)" },
    { key: "failed", value: data.failed, fill: "var(--chart-4)" },
    { key: "review", value: data.review, fill: "url(#ee-hatch-gauge)" },
  ].filter((s) => s.value > 0);
  const shown = total ? slices : [{ key: "empty", value: 1, fill: "url(#ee-hatch-gauge)" }];
  const pct = total ? Math.round((data.delivered / total) * 100) : 0;
  return (
    <div className="relative mx-auto w-full max-w-[260px]">
      <ChartContainer config={config} className="aspect-[2/1] w-full">
        <PieChart margin={{ top: 0, bottom: 0, left: 0, right: 0 }}>
          <defs>
            <pattern id="ee-hatch-gauge" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" style={{ stroke: "var(--muted-foreground)" }} strokeOpacity={0.5} strokeWidth={1.5} />
            </pattern>
          </defs>
          <Pie
            data={shown}
            dataKey="value"
            nameKey="key"
            startAngle={180}
            endAngle={0}
            cx="50%"
            cy="100%"
            innerRadius="68%"
            outerRadius="100%"
            paddingAngle={shown.length > 1 ? 2 : 0}
            cornerRadius={14}
            stroke="none"
            isAnimationActive
            animationDuration={800}
            animationEasing="ease-out"
          >
            {shown.map((s) => (
              <Cell key={s.key} fill={s.fill} />
            ))}
          </Pie>
        </PieChart>
      </ChartContainer>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center">
        <div className="text-4xl leading-none font-semibold tracking-tight tabular">{pct}%</div>
        <div className="mt-1 text-xs text-muted-foreground">Delivered</div>
      </div>
    </div>
  );
}
