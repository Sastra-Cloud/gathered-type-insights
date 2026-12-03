import { msg, uiLocale } from "@/i18n";
import Link from "next/link";
import { ArrowUpRight, Plug } from "lucide-react";
import type { ComponentProps } from "react";
import { AnimatedValue } from "@/components/charts/animated-value";
import { DeltaLabel, Sparkline, type StatGrid } from "@/components/charts/stat-tile";
import type { NotConnected as SharedEmpty, PageSkeleton } from "@/components/page";
import { formatValue } from "@/lib/format";
import type { PageHeaderProps, RankingProps, SectionProps } from "../types";

const collectedDate = new Intl.DateTimeFormat(uiLocale, {
  dateStyle: "medium",
  timeZone: "Asia/Phnom_Penh",
});

export function PageHeader({ title, period, collectedAt, demo, filters }: PageHeaderProps) {
  return (
    <header className="confluence-heading">
      <div>
        <p className="confluence-period">{period}{demo && <span>{msg("Demo data")}</span>}</p>
        <h1><i aria-hidden="true" />{title}</h1>
        {collectedAt && <p className="confluence-collected">{msg("Collected")}{" "}<time dateTime={collectedAt}>{collectedDate.format(new Date(collectedAt))}</time></p>}
      </div>
      <div className="confluence-filters">{filters}</div>
    </header>
  );
}

export function Stats({ stats, comparison }: ComponentProps<typeof StatGrid>) {
  return (
    <dl className="confluence-stats">
      {stats.map(({ label, value, format, previous, upIsGood, trend, note }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="confluence-statValue">
            <AnimatedValue value={value} format={format} />
            {trend && <Sparkline values={trend} className="confluence-statSpark" />}
          </dd>
          <dd className="confluence-meta">
            <DeltaLabel current={value} previous={previous} upIsGood={upIsGood} />
            {previous !== undefined && previous !== 0 && <span>{comparison}</span>}
          </dd>
          {note && <dd className="confluence-meta">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Ranking({ title, measure, items, format, empty = msg("No data in this period.") }: RankingProps) {
  const peak = Math.max(1, ...items.map(({ value }) => Math.abs(value)));
  return (
    <section className="confluence-bank confluence-ranking">
      <div className="confluence-bankTitle"><h2>{title}</h2>{measure && <p>{measure}</p>}</div>
      {items.length ? (
        <ol>{items.map(({ key, label, value, href }) => (
          <li key={key}>
            <span className="confluence-rankFlow" aria-hidden="true" style={{ scale: `${Math.abs(value) / peak} 1` }} />
            {href ? (
              <a href={href} target="_blank" rel="noreferrer" title={label}><span>{label}</span><ArrowUpRight size={15} aria-hidden="true" /></a>
            ) : <span className="confluence-rankLabel" title={label}>{label}</span>}
            <b>{formatValue(value, format)}</b>
          </li>
        ))}</ol>
      ) : <p className="confluence-meta py-3">{empty}</p>}
    </section>
  );
}

export function Section({ title, description, detail, aside, children }: SectionProps) {
  return (
    <section className="confluence-bank">
      <div className="confluence-bankTitle">
        <div><h2>{title}</h2>{description && <p>{description}</p>}{detail}</div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function NotConnected({ source, children }: ComponentProps<typeof SharedEmpty>) {
  return (
    <div className="confluence-bank confluence-empty">
      <Plug size={22} aria-hidden="true" />
      <h2>{msg("{source} is not connected yet", { source })}</h2>
      <p>{children}</p>
      <Link href="/sources">{msg("See what each source needs")}{" "}<ArrowUpRight size={15} aria-hidden="true" /></Link>
    </div>
  );
}

export function Skeleton({ variant }: ComponentProps<typeof PageSkeleton>) {
  const management = variant === "account" || variant === "sources";
  return (
    <div className="confluence-loading" aria-busy="true" aria-label={msg("Loading")}>
      <span />
      <div className="confluence-stats">
        {Array.from({ length: management ? 1 : 4 }, (_, index) => <div key={index}><span /><span /></div>)}
      </div>
      <div className="confluence-bank"><span /><span /><span /></div>
    </div>
  );
}
