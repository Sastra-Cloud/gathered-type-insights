"use client";

import { msg } from "@/i18n";
import { useState, useSyncExternalStore } from "react";
import { chartTicks } from "@/lib/chart-ticks";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatValue, type ValueFormat } from "@/lib/format";

import { roundedBars, type TrendCardProps, type TrendSeries } from "@/components/charts/trend-card";
import { printed } from "./plate";

interface TooltipEntry {
  dataKey?: string | number;
  value?: number | string;
  color?: string;
}

function TrendTooltip({
  active,
  payload,
  label,
  series,
  format,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  series: TrendSeries[];
  format: ValueFormat;
}) {
  if (!active || !payload?.length) return null;
  const rows = series
    .map((entry) => ({ entry, value: Number(payload.find((item) => item.dataKey === entry.key)?.value ?? 0) }))
    .reverse();

  return (
    <div className="nightAtlas-readout min-w-40 px-3 py-2 text-xs">
      <div className="text-muted-foreground mb-1.5">{label}</div>
      <div className="flex flex-col gap-1">
        {rows.map(({ entry, value }) => (
          <div key={entry.key} className="flex items-center gap-2">
            <span className="h-0.5 w-3 rounded-full" style={{ background: entry.color }} />
            <span className="text-foreground font-semibold tabular-nums">{printed(value, format)}</span>
            <span className="text-muted-foreground">{entry.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const reduceMotion = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(callback: () => void) {
  const query = window.matchMedia(reduceMotion);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function Plot({ kind, series, data, format = "number" }: Omit<TrendCardProps, "title" | "description">) {
  const [initialData] = useState(() => data);
  const reduced = useSyncExternalStore(subscribeToMotion, () => window.matchMedia(reduceMotion).matches, () => true);
  const animation = { isAnimationActive: !reduced && data !== initialData, animationDuration: 260, animationEasing: "ease-out" as const };
  const values = data.flatMap((row) => {
    const points = series.map(({ key }) => Number(row[key] ?? 0));
    if (kind !== "bars") return points;
    return [
      points.reduce((total, value) => total + Math.max(0, value), 0),
      points.reduce((total, value) => total + Math.min(0, value), 0),
    ];
  });
  const axisScale = format === "percent" ? 100 : 1;
  const ticks = chartTicks(Math.min(0, ...values) * axisScale, Math.max(0, ...values) * axisScale)
    .map((tick) => tick / axisScale);
  const config: ChartConfig = Object.fromEntries(series.map((entry) => [entry.key, { label: entry.label, color: entry.color }]));
  const axes = (
    <>
      <CartesianGrid vertical stroke="var(--grid)" />
      <XAxis tick={{ fill: "var(--atlas-muted)" }} dataKey="label" tickLine={false} axisLine={{ stroke: "var(--grid)" }} tickMargin={8} minTickGap={40} interval="preserveStartEnd" />
      <YAxis tick={{ fill: "var(--atlas-muted)" }} ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} interval={0} tickLine={false} axisLine={false} width={format === "usd" ? 72 : 44} tickMargin={4} tickFormatter={(value: number) => formatValue(value, format === "usd" || format === "percent" ? format : "number")} allowDecimals={false} />
      <ChartTooltip
        cursor={kind === "bars" ? { fill: "var(--muted)", opacity: 0.6 } : { stroke: "var(--amber)", strokeWidth: 1 }}
        content={<TrendTooltip series={series} format={format} />}
      />
    </>
  );
  const margin = { top: 8, right: 8, bottom: 0, left: 0 };
  const className = "aspect-auto h-[260px] w-full [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-axis-tick_text]:tabular-nums";

  if (kind === "bars") {
    const radius = roundedBars(series, data);
    return (
      <ChartContainer config={config} className={className}>
        <BarChart data={data} margin={margin} accessibilityLayer stackOffset="sign">
          {axes}
          {series.map((entry, index) => (
            <Bar
              key={entry.key}
              dataKey={entry.key}
              stackId="stack"
              fill={entry.color}
              maxBarSize={24}
              activeBar={{ stroke: "var(--amber)", strokeWidth: 1 }}
              // A surface-colored outline is the 2px gap between stacked segments.
              stroke="var(--paper)"
              strokeWidth={2}
              radius={radius[index]}
              {...animation}
            />
          ))}
        </BarChart>
      </ChartContainer>
    );
  }

  if (kind === "area") {
    return (
      <ChartContainer config={config} className={className}>
        <AreaChart data={data} margin={margin} accessibilityLayer>
          {axes}
          {series.map((entry) => (
            <Area
              key={entry.key}
              dataKey={entry.key}
              type="linear"
              stroke={entry.color}
              strokeWidth={2}
              fill={entry.color}
              fillOpacity={0.1}
              dot={{ r: 2, fill: "var(--star)", strokeWidth: 0 }}
              activeDot={{ r: 4, fill: "var(--amber)", stroke: "var(--paper)", strokeWidth: 2 }}
              {...animation}
            />
          ))}
        </AreaChart>
      </ChartContainer>
    );
  }

  return (
    <ChartContainer config={config} className={className}>
      <LineChart data={data} margin={margin} accessibilityLayer>
        {axes}
        {series.map((entry) => (
          <Line
            key={entry.key}
            dataKey={entry.key}
            type="linear"
            stroke={entry.color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            dot={{ r: 2, fill: "var(--star)", strokeWidth: 0 }}
            activeDot={{ r: 4, fill: "var(--amber)", stroke: "var(--paper)", strokeWidth: 2 }}
            {...animation}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}

/** A time-series chart with a table twin, so every value is readable without hovering. */
export function Trend({ title, description, kind, series, data, format = "number" }: TrendCardProps) {
  return (
    <Tabs defaultValue="chart" className="nightAtlas-trend flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base leading-snug font-semibold">{title}</h2>
          {description ? <p className="text-muted-foreground mt-0.5 text-[13px]">{description}</p> : null}
        </div>
        <TabsList aria-label={msg("{title} view", { title })} className="nightAtlas-tabs flex gap-0.5">
          {["chart", "table"].map((view) => (
            <TabsTab
              key={view}
              value={view}
              className="min-h-10 cursor-pointer px-3 text-[13px]"
            >
              {view === "chart" ? msg("Chart") : msg("Observations")}
            </TabsTab>
          ))}
        </TabsList>
      </div>

      {series.length > 1 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]" aria-label={msg("Legend")}>
          {series.map((entry) => (
            <li key={entry.key} className="text-ink-2 flex items-center gap-1.5">
              <span className={kind === "bars" ? "size-2.5 rounded-[3px]" : "h-0.5 w-3 rounded-full"} style={{ background: entry.color }} />
              {entry.label}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="trend-panels min-w-0 min-h-[260px]">
        <TabsPanel value="chart">
          <Plot kind={kind} series={series} data={data} format={format} />
        </TabsPanel>
        <TabsPanel value="table">
          <div className="max-h-[260px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="nightAtlas-tableHead sticky top-0">
                <tr>
                  <th className="py-1.5 pe-3 text-start font-medium">{msg("Period")}</th>
                  {series.map((entry) => (
                    <th key={entry.key} className="py-1.5 ps-3 text-end font-medium">
                      {entry.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...data].reverse().map((row) => (
                  <tr key={row.label} className="border-border border-t">
                    <td className="py-1.5 pe-3 whitespace-nowrap">{row.label}</td>
                    {series.map((entry) => (
                      <td key={entry.key} className="py-1.5 ps-3 text-end tabular-nums">
                        {printed(Number(row[entry.key] ?? 0), format)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsPanel>
      </div>
    </Tabs>
  );
}
