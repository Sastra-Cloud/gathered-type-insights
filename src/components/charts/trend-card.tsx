"use client";

import { msg } from "@/i18n";
import { useState, useSyncExternalStore } from "react";
import { chartTicks } from "@/lib/chart-ticks";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatValue, type ValueFormat } from "@/lib/format";

export interface TrendSeries {
  key: string;
  label: string;
  /** A theme color variable, e.g. "var(--chart-1)". Fixed per entity, never per rank. */
  color: string;
}

export interface TrendCardProps {
  title: string;
  description?: string;
  kind: "area" | "line" | "bars";
  series: TrendSeries[];
  /** One row per bucket: `label` plus a number for each series key. */
  data: Array<{ label: string } & Record<string, number | string>>;
  format?: ValueFormat;
}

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
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return (
    <div className="chart-tooltip bg-popover text-popover-foreground min-w-40 rounded-lg px-3 py-2 text-xs elevation-raised">
      <div className="text-muted-foreground mb-1.5">{label}</div>
      <div className="flex flex-col gap-1">
        {rows.map(({ entry, value }) => (
          <div key={entry.key} className="flex items-center gap-2">
            <span className="h-0.5 w-3 rounded-full" style={{ background: entry.color }} />
            <span className="text-foreground font-semibold tabular-nums">{formatValue(value, format)}</span>
            <span className="text-muted-foreground">{entry.label}</span>
          </div>
        ))}
        {rows.length > 1 ? (
          <div className="border-border mt-1 flex items-center gap-2 border-t pt-1.5">
            <span className="w-3" />
            <span className="text-foreground font-semibold tabular-nums">{formatValue(total, format)}</span>
            <span className="text-muted-foreground">{msg("Total")}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Which stacked series get rounded corners: the outermost above zero and the outermost below it,
 * such as unfollows drawn under follows. Recharts turns a negative bar's corners to face down.
 */
export function roundedBars(series: TrendSeries[], data: TrendCardProps["data"]) {
  const below = series.map(({ key }) => data.some((row) => Number(row[key] ?? 0) < 0) && data.every((row) => Number(row[key] ?? 0) <= 0));
  const outer = new Set([below.lastIndexOf(false), below.lastIndexOf(true)]);
  return series.map((_, index): [number, number, number, number] | number => (outer.has(index) ? [4, 4, 0, 0] : 0));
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
  const animation = { isAnimationActive: !reduced && data !== initialData, animationDuration: 400, animationEasing: "ease-out" as const };
  const values = data.flatMap((row) => {
    const points = series.map(({ key }) => Number(row[key] ?? 0));
    if (kind !== "bars") return points;
    return [
      points.reduce((total, value) => total + Math.max(0, value), 0),
      points.reduce((total, value) => total + Math.min(0, value), 0),
    ];
  });
  const ticks = chartTicks(Math.min(0, ...values), Math.max(0, ...values));
  const config: ChartConfig = Object.fromEntries(series.map((entry) => [entry.key, { label: entry.label, color: entry.color }]));
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--grid)" />
      <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--grid)" }} tickMargin={8} minTickGap={40} interval="preserveStartEnd" />
      <YAxis ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} interval={0} tickLine={false} axisLine={false} width={format === "usd" ? 72 : 44} tickMargin={4} tickFormatter={(value: number) => formatValue(value, format === "usd" ? "usd" : "number")} allowDecimals={false} />
      <ChartTooltip
        cursor={kind === "bars" ? { fill: "var(--muted)", opacity: 0.6 } : { stroke: "var(--muted-foreground)", strokeWidth: 1 }}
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
              activeBar={{ stroke: "var(--foreground)", strokeWidth: 1 }}
              // A surface-colored outline is the 2px gap between stacked segments.
              stroke="var(--surface)"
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
              type="monotone"
              stroke={entry.color}
              strokeWidth={2}
              fill={entry.color}
              fillOpacity={0.1}
              dot={false}
              activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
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
            type="monotone"
            stroke={entry.color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            dot={false}
            activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
            {...animation}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}

/** A time-series chart with a table twin, so every value is readable without hovering. */
export function TrendCard({ title, description, kind, series, data, format = "number" }: TrendCardProps) {
  return (
    <Tabs defaultValue="chart" className="bg-card flex flex-col gap-4 rounded-xl p-4 elevation-panel sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base leading-snug font-semibold">{title}</h2>
          {description ? <p className="text-muted-foreground mt-0.5 text-[13px]">{description}</p> : null}
        </div>
        <TabsList aria-label={msg("{title} view", { title })} className="bg-muted flex gap-0.5 rounded-lg p-0.5">
          {["chart", "table"].map((view) => (
            <TabsTab
              key={view}
              value={view}
              className="text-muted-foreground data-selected:bg-surface data-selected:text-foreground h-7 cursor-pointer rounded-md px-2.5 text-[13px] font-medium capitalize data-selected:shadow-sm"
            >
              {view}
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

      <div className="trend-panels grid min-h-[260px]">
        <TabsPanel value="chart">
          <Plot kind={kind} series={series} data={data} format={format} />
        </TabsPanel>
        <TabsPanel value="table">
          <div className="max-h-[260px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-card text-muted-foreground sticky top-0">
                <tr>
                  <th className="py-1.5 pr-3 text-left font-medium">{msg("Period")}</th>
                  {series.map((entry) => (
                    <th key={entry.key} className="py-1.5 pl-3 text-right font-medium">
                      {entry.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...data].reverse().map((row) => (
                  <tr key={row.label} className="border-border border-t">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{row.label}</td>
                    {series.map((entry) => (
                      <td key={entry.key} className="py-1.5 pl-3 text-right tabular-nums">
                        {formatValue(Number(row[entry.key] ?? 0), format)}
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
