import { msg } from "@/i18n";
import Link from "next/link";
import type { ComponentProps } from "react";
import { CollectedTime } from "@/components/collected-time";
import { AnimatedValue } from "@/components/charts/animated-value";
import { DeltaLabel, Sparkline, type StatGrid } from "@/components/charts/stat-tile";
import { TrendCard, type TrendCardProps } from "@/components/charts/trend-card";
import type { NotConnected as SharedNotice, PageSkeleton } from "@/components/page";
import { formatValue } from "@/lib/format";
import type { PageHeaderProps, RankingProps, SectionProps } from "../types";

export function PageHeader({ title, period, collectedAt, demo, filters }: PageHeaderProps) {
  return (
    <header className="briefing-edition">
      <h1>{title}</h1>
      <div className="briefing-toolbar">
        <p className="briefing-date">
          {period}{collectedAt && <CollectedTime timestamp={collectedAt} />}
          {demo && <> · <Link href="/sources">{msg("Demo data")}</Link></>}
        </p>
        <div className="briefing-filters">{filters}</div>
      </div>
    </header>
  );
}

export function Stats({ stats, comparison }: ComponentProps<typeof StatGrid>) {
  return (
    <dl className="briefing-stats">
      {stats.map(({ label, value, previous, format, trend, note, upIsGood }) => (
        <div className="briefing-stat" key={label}>
          <dt>{label}</dt>
          <dd className="briefing-stat-value" data-format={format}>
            <AnimatedValue value={value} format={format} />
            {trend && <Sparkline values={trend} />}
          </dd>
          <dd className="briefing-stat-note">
            <DeltaLabel current={value} previous={previous} upIsGood={upIsGood} />
            {previous !== undefined && previous !== 0 && <span>{comparison}</span>}
            {note && <span>{note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Trend(props: TrendCardProps) {
  const series = props.series.length === 1
    ? props.series.map((entry) => ({ ...entry, color: `var(--edition, ${entry.color})` }))
    : props.series;
  return <div className="briefing-block briefing-plot"><TrendCard {...props} series={series} /></div>;
}

export function Ranking({ title, measure, items, format, empty = msg("No data in this period.") }: RankingProps) {
  return (
    <section className="briefing-block">
      <div className="briefing-sectionHead"><h2>{title}</h2>{measure && <span className="briefing-legend">{measure}</span>}</div>
      {items.length ? (
        <ol className="briefing-ranking">
          {items.map(({ key, label, value, href }, index) => (
            <li key={key}>
              <span className="briefing-position" aria-hidden="true">{index + 1}</span>
              {href ? <a href={href} target="_blank" rel="noreferrer">{label} <span aria-hidden="true">↗</span></a> : <span>{label}</span>}
              <strong>{formatValue(value, format)}</strong>
            </li>
          ))}
        </ol>
      ) : <p className="briefing-legend">{empty}</p>}
    </section>
  );
}

export function Section({ title, description, detail, aside, children }: SectionProps) {
  return (
    <section className="briefing-block briefing-form">
      <div className="briefing-sectionHead">
        <div className="min-w-0">
          <h2>{title}</h2>
          {description && <p className="briefing-legend mt-2">{description}</p>}
          {detail}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function NotConnected({ source, children }: ComponentProps<typeof SharedNotice>) {
  return (
    <section className="briefing-block">
      <div className="briefing-sectionHead"><h2>{msg("{source} is not connected yet", { source })}</h2></div>
      <p className="briefing-legend">{children}</p>
      <Link className="briefing-notice-link" href="/sources">{msg("See what each source needs")}</Link>
    </section>
  );
}

const skeletonLabel = {
  overview: msg("Overview"), books: msg("Books"), websites: msg("Websites"), search: msg("Search"),
  youtube: msg("YouTube"), facebook: msg("Facebook"), app: msg("app metrics"), shop: msg("Shop"),
  infographic: msg("Infographic"), account: msg("Account"), sources: msg("Sources"),
};

export function Skeleton({ variant }: ComponentProps<typeof PageSkeleton>) {
  return (
    <div className="briefing-loading" role="status" aria-busy="true">
      <p>{msg("Loading {section}…", { section: skeletonLabel[variant] })}</p>
      <div aria-hidden="true"><i /><i /><i /></div>
    </div>
  );
}
