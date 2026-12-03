import { msg } from "@/i18n";
import Link from "next/link";
import { ExternalLink, Plug } from "lucide-react";
import { AnimatedValue } from "@/components/charts/animated-value";
import { Sparkline, type Stat } from "@/components/charts/stat-tile";
import { CollectedTime } from "@/components/collected-time";
import { delta, formatValue } from "@/lib/format";
import type { ThemeKit, PageHeaderProps, RankingProps, SectionProps } from "../types";
import type { ComponentProps, CSSProperties } from "react";

export function PageHeader({ title, period, collectedAt, demo, filters }: PageHeaderProps) {
  return <header className="strip-pageHeader">
    <div>
      <div className="ov-strip-heading ov-strip-headingLabel"><h1>{title}</h1>
        {demo && <span title={msg("These numbers are invented.")}><Link href="/sources">{msg("Demo data")}</Link></span>}
      </div>
      <p>{period}{collectedAt && <CollectedTime timestamp={collectedAt} />}</p>
    </div>
    <div className="strip-filters">{filters}</div>
  </header>;
}

export function Stats({ stats, comparison }: { stats: Stat[]; comparison: string }) {
  return <dl className="ov-strip-surface strip-stats" data-dense={stats.length > 6 || undefined} style={{ "--cells": stats.length } as CSSProperties}>
    {stats.map((stat) => {
      const change = delta(stat.value, stat.previous);
      const tone = change.direction === "flat" ? "flat" : (change.direction === "up") === (stat.upIsGood ?? true) ? "up" : "down";
      return <div key={stat.label} className="strip-stat">
        <dt>{stat.label}</dt>
        <dd className="ov-strip-metricValue"><AnimatedValue value={stat.value} format={stat.format} /></dd>
        {stat.note && <dd className="ov-strip-measure">{stat.note}</dd>}
        {change.change !== null && <dd className="strip-statChange">
          <span className="ov-strip-change" data-direction={tone}>{change.text}</span> {comparison}
        </dd>}
        {stat.trend && <dd className="strip-spark"><Sparkline values={stat.trend} /></dd>}
      </div>;
    })}
  </dl>;
}

export function Ranking({ title, measure, items, format, empty = "No data in this period." }: RankingProps) {
  const max = Math.max(1, ...items.map(item => item.value));
  return <section className="ov-strip-panel strip-ranking">
    <div className="strip-rankingHead"><h2>{title}</h2>{measure && <span>{measure}</span>}</div>
    {items.length ? <ol className="ov-strip-ranking">
      {items.map(item => <li key={item.key}>
        <span className="ov-strip-rowBar" style={{ width: `${Math.max(0, item.value / max) * 100}%` }} aria-hidden />
        {item.href
          ? <a className="strip-rowLink" href={item.href} target="_blank" rel="noreferrer" title={item.label}>
              <span className="ov-strip-rowLabel">{item.label}</span><ExternalLink size={13} aria-hidden />
            </a>
          : <span className="ov-strip-rowLabel" title={item.label}>{item.label}</span>}
        <b>{formatValue(item.value, format)}</b>
      </li>)}
    </ol> : <p className="ov-strip-measure">{empty}</p>}
  </section>;
}

export function Section({ title, description, detail, aside, children }: SectionProps) {
  return <section className="ov-strip-panel strip-section">
    <div className="strip-sectionHead">
      <div><h2>{title}</h2>{description && <p>{description}</p>}{detail}</div>
      {aside}
    </div>
    {children}
  </section>;
}

export function NotConnected({ source, children }: ComponentProps<NonNullable<ThemeKit["NotConnected"]>>) {
  return <section className="ov-strip-panel strip-empty">
    <Plug size={21} aria-hidden />
    <h2>{source}{" "}{msg("is not connected yet")}</h2>
    <div>{children}</div>
    <Link href="/sources">{msg("See what each source needs")}</Link>
  </section>;
}

export function Skeleton({ variant }: ComponentProps<NonNullable<ThemeKit["Skeleton"]>>) {
  const management = variant === "sources" || variant === "account";
  return <div role="status" className="strip-skeleton">
    <span className="sr-only">{msg("Loading")}</span>
    <div className="strip-skeletonTitle" aria-hidden />
    {!management && <div className="ov-strip-surface strip-stats" aria-hidden>
      {Array.from({ length: variant === "overview" ? 6 : variant === "facebook" ? 5 : 4 }, (_, index) =>
        <div key={index} className="strip-stat"><span /><span /></div>)}
    </div>}
    <div className="ov-strip-panel strip-skeletonPlot" aria-hidden />
  </div>;
}
