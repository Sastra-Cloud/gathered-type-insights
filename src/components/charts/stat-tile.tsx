import { msg } from "@/i18n";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus } from "lucide-react";
import Link from "next/link";
import { AnimatedValue } from "./animated-value";
import { delta, type ValueFormat } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface Stat {
  label: string;
  value: number;
  /** The same measure over the previous period. Omit when there is nothing to compare. */
  previous?: number;
  format?: ValueFormat;
  /** Points for the sparkline, oldest first. */
  trend?: number[];
  /** False for measures where a drop is the good news, like search position. */
  upIsGood?: boolean;
  /** A short qualifier under the value, e.g. "rolling 28 days". */
  note?: string;
}

/** A tiny trend line: the shape in a quiet gray, the latest point in the accent. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const width = 96;
  const height = 28;
  const pad = 3;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = pad + (index / (values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const [lastX, lastY] = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={cn("shrink-0", className)} aria-hidden="true">
      <polyline
        points={points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}
        fill="none"
        stroke="var(--muted-foreground)"
        strokeOpacity={0.55}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={lastX} cy={lastY} r={2.5} fill="var(--chart-1)" stroke="var(--surface)" strokeWidth={1.5} />
    </svg>
  );
}

export function DeltaLabel({ current, previous, upIsGood = true, className }: { current: number; previous?: number; upIsGood?: boolean; className?: string }) {
  const change = delta(current, previous);
  if (change.change === null) return <span className={cn("text-muted-foreground text-xs", className)}>{change.text}</span>;
  const good = change.direction === "flat" ? null : (change.direction === "up") === upIsGood;
  const Icon = change.direction === "up" ? ArrowUpRight : change.direction === "down" ? ArrowDownRight : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
        good === null ? "text-muted-foreground" : good ? "text-good" : "text-bad",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {change.text}
      <span className="sr-only">{change.direction === "up" ? msg(" increase") : change.direction === "down" ? msg(" decrease") : ""}</span>
    </span>
  );
}

export function StatTile({ stat, comparison, href }: { stat: Stat; comparison: string; href?: string }) {
  const className = "bg-card elevation-panel relative flex flex-col gap-2 rounded-xl p-4";
  const content = (
    <>
      <div className="text-ink-2 text-[13px] leading-tight">{stat.label}</div>
      <div className="flex items-end justify-between gap-3">
        <div className="text-[26px] leading-none font-semibold tracking-tight"><AnimatedValue value={stat.value} format={stat.format} /></div>
        {stat.trend ? <Sparkline values={stat.trend} /> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 text-xs">
        <DeltaLabel current={stat.value} previous={stat.previous} upIsGood={stat.upIsGood} />
        {stat.previous !== undefined && stat.previous !== 0 ? <span className="text-muted-foreground">{comparison}</span> : null}
        {stat.note ? <span className="text-muted-foreground">· {stat.note}</span> : null}
      </div>
    </>
  );

  return href ? (
    <Link href={href} transitionTypes={["dashboard-navigation"]} className={cn(className, "group hover:bg-muted/50 active:bg-muted transition-colors duration-150")}>
      {content}
      <ArrowRight aria-hidden="true" className="text-muted-foreground absolute right-4 top-3.5 size-4 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
    </Link>
  ) : <div className={className}>{content}</div>;
}

export function StatGrid({ stats, comparison }: { stats: Stat[]; comparison: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {stats.map((stat) => (
        <StatTile key={stat.label} stat={stat} comparison={comparison} />
      ))}
    </div>
  );
}
