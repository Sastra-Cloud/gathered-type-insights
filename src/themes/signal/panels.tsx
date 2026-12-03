import { msg } from "@/i18n";
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { AnimatedValue } from "@/components/charts/animated-value";
import { DeltaLabel, Sparkline, type StatGrid } from "@/components/charts/stat-tile";
import { TrendCard, type TrendCardProps } from "@/components/charts/trend-card";
import { CollectedTime } from "@/components/collected-time";
import type { PageSkeleton } from "@/components/page";
import { formatValue } from "@/lib/format";
import type { PageHeaderProps, RankingProps, SectionProps } from "../types";

export function PageHeader({ title, period, collectedAt, demo, filters }: PageHeaderProps) {
  return (
    <header className="signal-page-head">
      <div className="signal-page-heading">
        <h1><i aria-hidden />{title}</h1>
        <p>{period}{collectedAt && <CollectedTime timestamp={collectedAt} />}</p>
      </div>
      <div className="signal-filters">{filters}</div>
      {demo && <p className="signal-demo">{msg("Demo data ·")}{" "}<Link href="/sources">{msg("Connect a source")}</Link>.</p>}
    </header>
  );
}

export function Stats({ stats, comparison }: ComponentProps<typeof StatGrid>) {
  return (
    <dl className="instruments">
      {stats.map(({ label, value, previous, trend, format, upIsGood, note }) => {
        const extent = Math.max(value, previous ?? 0, 0);
        const level = extent ? Math.max(0, value) / extent : 0;
        return (
          <div className="instrument" key={label}>
            <dt>{label}</dt>
            <dd className="instrument-value"><AnimatedValue value={value} format={format} /></dd>
            <dd className="instrument-detail"><DeltaLabel current={value} previous={previous} upIsGood={upIsGood} />
              {previous !== undefined && previous !== 0 && <> {comparison}</>}
            </dd>
            {note && <dd className="instrument-detail">{note}</dd>}
            {previous !== undefined && value >= 0 && previous >= 0 && (
              <dd className="instrument-meter" title={msg("Previous {value}", { value: formatValue(previous, format) })}>
                <span className="sr-only">{msg("Previous {value}", { value: formatValue(previous, format) })}</span>
                <span aria-hidden className="track"><span className="fill" style={{ transform: `translateY(${(1 - level) * 100}%)` }} /></span>
                <span aria-hidden className="marker" style={{ transform: `translateY(${extent ? (1 - previous / extent) * 100 : 100}%)` }} />
              </dd>
            )}
            {trend && trend.length > 1 && <dd className="instrument-scope"><Sparkline values={trend} /></dd>}
          </div>
        );
      })}
    </dl>
  );
}

export function Trend(props: TrendCardProps) {
  const series = props.series.length === 1 ? props.series.map(entry => ({ ...entry, color: "var(--signal-light)" })) : props.series;
  return <div className="signal-scope"><TrendCard {...props} series={series} /></div>;
}

export function Ranking({ title, measure, items, format, empty = msg("No data in this period.") }: RankingProps) {
  const max = Math.max(1, ...items.map(item => Math.abs(item.value)));
  return (
    <section className="signal-panel signal-ranking">
      <div className="sectionHead"><h2>{title}</h2>{measure && <span>{measure}</span>}</div>
      {items.length ? <ol>
        {items.map((item, index) => (
          <li key={item.key}>
            <span className="cue-number" aria-hidden>{String(index + 1).padStart(2, "0")}</span>
            {item.href ? <a href={item.href} target="_blank" rel="noreferrer" title={item.label}>
              <span>{item.label}</span><ArrowUpRight size={14} aria-hidden />
            </a> : <span className="cue-title" title={item.label}>{item.label}</span>}
            <strong>{formatValue(item.value, format)}</strong>
            <span className="cue-level" aria-hidden><span style={{ transform: `scaleX(${Math.abs(item.value) / max})` }} /></span>
          </li>
        ))}
      </ol> : <p className="instrument-detail">{empty}</p>}
    </section>
  );
}

export function Section({ title, description, detail, aside, children }: SectionProps) {
  return (
    <section className="signal-panel signal-section">
      <div className="sectionHead"><div><h2>{title}</h2>{description && <p>{description}</p>}{detail}</div>{aside}</div>
      {children}
    </section>
  );
}

export function NotConnected({ source, children }: { source: string; children: ReactNode }) {
  return (
    <section className="signal-panel signal-disconnected">
      <h2><i aria-hidden />{msg("{source} is not connected yet", { source })}</h2>
      <p>{children}</p>
      <Link href="/sources">{msg("See what each source needs")}{" "}<ArrowUpRight size={14} aria-hidden /></Link>
    </section>
  );
}

export function Skeleton({ variant }: ComponentProps<typeof PageSkeleton>) {
  const management = variant === "sources" || variant === "account";
  return (
    <div className="signal-loading" aria-busy="true" aria-label={msg("Loading")}>
      <div className="loading-title" />
      <div className="loading-bank">{Array.from({ length: variant === "overview" ? 6 : 4 }, (_, index) =>
        <div className="loading-meter" key={index} />)}</div>
      <div className={management ? "loading-lines" : "loading-scope"} />
    </div>
  );
}
