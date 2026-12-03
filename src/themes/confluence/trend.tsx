"use client";

import { msg, uiLocale } from "@/i18n";
import { useState, useSyncExternalStore } from "react";
import { chartTicks } from "@/lib/chart-ticks";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatValue, type ValueFormat } from "@/lib/format";

import { roundedBars, type TrendSeries, type TrendCardProps } from "@/components/charts/trend-card";

const exactNumber = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 0 });
const exactDollars = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD" });

function readValue(value: number, format: ValueFormat) {
  if (!Number.isFinite(value)) return formatValue(value, format);
  if (format === "number") return exactNumber.format(value);
  if (format === "usd") return exactDollars.format(value / 100);
  return formatValue(value, format);
}

interface TooltipEntry {
  dataKey?: string | number;
  value?: number | string;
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
    .map((entry, index) => ({ entry, color: index === 0 ? "var(--hue)" : entry.color, value: Number(payload.find((item) => item.dataKey === entry.key)?.value ?? 0) }))
    .reverse();
  return (
    <div className="confluence-tooltip">
      <div className="text-muted-foreground mb-1.5">{label}</div>
      <div className="flex flex-col gap-1">
        {rows.map(({ entry, color, value }) => (
          <div key={entry.key} className="flex items-center gap-2">
            <span className="h-0.5 w-3 rounded-full" style={{ background: color }} />
            <span className="text-foreground font-semibold tabular-nums">{readValue(value, format)}</span>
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
  // "line" means the series are separate measures (sessions and page views), not parts of one
  // total, so they overlap from a shared baseline instead of piling on top of each other.
  const stacked = kind !== "line";
  const values = data.flatMap((row) => {
    const points = series.map(({ key }) => Number(row[key] ?? 0));
    if (!stacked) return points;
    return [
      points.reduce((total, value) => total + Math.max(0, value), 0),
      points.reduce((total, value) => total + Math.min(0, value), 0),
    ];
  });
  const scale = format === "percent" ? 100 : format === "usd" ? 0.01 : 1;
  const ticks = chartTicks(Math.min(0, ...values) * scale, Math.max(0, ...values) * scale)
    .map((tick) => tick / scale);
  const config: ChartConfig = Object.fromEntries(series.map((entry) => [entry.key, { label: entry.label, color: entry.color }]));
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--grid)" />
      <XAxis dataKey="label" tick={{ fill: "var(--confluence-muted)" }} tickLine={false} axisLine={{ stroke: "var(--grid)" }} tickMargin={8} minTickGap={40} interval="preserveStartEnd" />
      <YAxis tick={{ fill: "var(--confluence-muted)" }} ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} interval={0} tickLine={false} axisLine={false} width={format === "usd" ? 72 : 44} tickMargin={4} tickFormatter={(value: number) => formatValue(value, format)} />
      <ChartTooltip
        isAnimationActive={false}
        cursor={kind === "bars" ? { fill: "var(--muted)", opacity: 0.6 } : { stroke: "var(--muted-foreground)", strokeWidth: 1 }}
        content={<TrendTooltip series={series} format={format} />}
      />
    </>
  );
  const margin = { top: 8, right: 8, bottom: 0, left: 0 };
  const className = "confluence-plotFrame aspect-auto h-[300px] w-full [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-axis-tick_text]:tabular-nums";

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
              fill={index === 0 ? "var(--hue)" : entry.color}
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

  return (
    <ChartContainer config={config} className={className}>
      <AreaChart data={data} margin={margin} accessibilityLayer stackOffset="sign">
        {axes}
        {series.map((entry, index) => (
          <Area key={entry.key} dataKey={entry.key} stackId={stacked ? "current" : undefined} type="monotone"
            fill={index === 0 ? "var(--hue)" : entry.color} fillOpacity={stacked ? 0.92 : 0.26}
            stroke={stacked ? "var(--paper)" : index === 0 ? "var(--hue)" : entry.color} strokeWidth={stacked ? 1.5 : 2}
            dot={data.length === 1} activeDot={{ r: 4, fill: index === 0 ? "var(--hue)" : entry.color, stroke: "var(--paper)", strokeWidth: 2 }}
            {...animation} />
        ))}
      </AreaChart>
    </ChartContainer>
  );
}

/** A time-series chart with a table twin, so every value is readable without hovering. */
export function Trend({ title, description, kind, series, data, format = "number" }: TrendCardProps) {
  return (
    <Tabs defaultValue="chart" className="confluence-bank confluence-trend">
      <div className="confluence-bankTitle">
        <div className="min-w-0">
          <h2 className="text-base leading-snug font-semibold">{title}</h2>
          {description ? <p className="text-muted-foreground mt-0.5 text-[13px]">{description}</p> : null}
        </div>
        <TabsList aria-label={msg("{title} view", { title })} className="confluence-trendTabs">
          {["chart", "table"].map((view) => (
            <TabsTab
              key={view}
              value={view}
              className="confluence-trendTab"
            >
              {view === "chart" ? msg("Chart") : msg("Table")}
            </TabsTab>
          ))}
        </TabsList>
      </div>

      {series.length > 1 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]" aria-label={kind === "line" ? msg("Legend") : msg("Legend, stacked series")}>
          {series.map((entry, index) => (
            <li key={entry.key} className="text-ink-2 flex items-center gap-1.5">
              <span className={kind === "bars" ? "size-2.5 rounded-[3px]" : "h-0.5 w-3 rounded-full"} style={{ background: index === 0 ? "var(--hue)" : entry.color }} />
              {entry.label}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="trend-panels grid min-h-[300px]">
        <TabsPanel value="chart">
          <Plot kind={kind} series={series} data={data} format={format} />
        </TabsPanel>
        <TabsPanel value="table">
          <div className="max-h-[300px] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-card text-muted-foreground sticky top-0">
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
                        {readValue(Number(row[entry.key] ?? 0), format)}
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
