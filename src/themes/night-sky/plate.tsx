import { msg, uiLocale } from "@/i18n";
import Link from "next/link";
import { CollectedTime } from "@/components/collected-time";
import { PlateValue } from "./plate-value";
import { DeltaLabel, Sparkline, type Stat } from "@/components/charts/stat-tile";
import { formatValue, type ValueFormat } from "@/lib/format";
import type { PageHeaderProps, RankingProps, SectionProps, ThemeKit } from "../types";

// Whole counts in full, without the long decimal tail an average or an hours total carries.
const exactNumber = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 0 });
const exactDollars = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD" });

export function printed(value: number, format: ValueFormat) {
  if (!Number.isFinite(value)) return "–";
  if (format === "usd") return exactDollars.format(value / 100);
  if (format === "number") return exactNumber.format(value);
  if (format === "hours") return `${exactNumber.format(value)} h`;
  return formatValue(value, format);
}

export function PageHeader({ title, period, collectedAt, demo, filters }: PageHeaderProps) {
  return <header>
    {demo && <p className="nightAtlas-demo">{msg("Demo data · Connect a source on the")}{" "}<Link href="/sources">{msg("Sources page")}</Link>.</p>}
    <div className="nightAtlas-heading">
      <div>
        <h1>{title}</h1>
        <p className="nightAtlas-meta">{period}{collectedAt && <CollectedTime timestamp={collectedAt} />}</p>
      </div>
      <div className="nightAtlas-filters">{filters}</div>
    </div>
  </header>;
}

export function Stats({ stats, comparison }: { stats: Stat[]; comparison: string }) {
  return <dl className="nightAtlas-stats">
    {stats.map(({ label, value, format, previous, upIsGood, trend, note }) => (
      <div key={label}>
        <dt>{label}</dt>
        <dd className="nightAtlas-statValue">
          <strong title={printed(value, format ?? "number")}><PlateValue value={value} format={format} /></strong>
          {trend && <Sparkline values={trend} />}
        </dd>
        <dd className="nightAtlas-meta">
          <DeltaLabel current={value} previous={previous} upIsGood={upIsGood} />
          {previous !== undefined && previous !== 0 && <> {comparison}</>}
          {note && <div>{note}</div>}
        </dd>
      </div>
    ))}
  </dl>;
}

export function Ranking({ title, measure, items, format = "number", empty = msg("No data in this period.") }: RankingProps) {
  const maximum = Math.max(0, ...items.map(({ value }) => Math.abs(value)));
  return <section className="nightAtlas-section nightAtlas-ranking">
    <h2>{title}</h2>
    {measure && <p className="nightAtlas-meta">{measure}</p>}
    {items.length ? <ol>
      {items.map(({ key, label, value, href }) => {
        const diameter = maximum ? 20 * Math.sqrt(Math.abs(value) / maximum) : 0;
        return <li key={key}>
          <span className="nightAtlas-magnitude" aria-hidden="true"><i style={{ width: diameter, height: diameter }} /></span>
          {href ? <a href={href} target="_blank" rel="noreferrer">{label} <span aria-hidden="true">↗</span></a> : <span>{label}</span>}
          <strong>{printed(value, format)}</strong>
        </li>;
      })}
    </ol> : <p className="nightAtlas-meta">{empty}</p>}
  </section>;
}

export function Section({ title, description, detail, aside, children }: SectionProps) {
  return <section className="nightAtlas-section">
    <header>
      <div>
        <h2>{title}</h2>
        {description && <p className="nightAtlas-meta">{description}</p>}
        {detail}
      </div>
      {aside}
    </header>
    {children}
  </section>;
}

export const NotConnected: NonNullable<ThemeKit["NotConnected"]> = ({ source, children }) =>
  <section className="nightAtlas-section nightAtlas-empty">
    <h2>{msg("{source} is not connected yet", { source })}</h2>
    <div>{children}</div>
    <Link href="/sources">{msg("See what each source needs")}</Link>
  </section>;

export const Skeleton: NonNullable<ThemeKit["Skeleton"]> = ({ variant }) =>
  <div className="nightAtlas-skeleton" aria-busy="true" aria-label={msg("Loading")}>
    <div />
    <div />
    <div data-management={variant === "sources" || variant === "account"} />
  </div>;
