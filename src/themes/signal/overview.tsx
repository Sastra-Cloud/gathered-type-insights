"use client";

import { msg, uiLocale } from "@/i18n";
import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import NumberFlow from "@number-flow/react";
import { delta, formatValue } from "@/lib/format";
import type { ProtoChannel, ProtoChannelPeriod, ProtoRangeId, VariantProps } from "@/data/overview-types";
import { PeriodBar } from "@/components/period-bar";
import { yesterday } from "@/lib/dates";
import { showRangeInUrl } from "../overview-period";
import { Freshness } from "@/components/overview/freshness";
import { keyStats } from "@/components/overview/key-numbers";
import { Stats } from "./panels";

function hue(channel: ProtoChannel) {
  return { "--night": channel.color.dark, "--day": channel.color.light } as CSSProperties;
}

const meterLevel = new Intl.NumberFormat(uiLocale, { style: "percent" });

function Change({ current, previous }: { current: number; previous: number | null }) {
  const change = delta(current, previous ?? undefined);
  return <span className="change" data-direction={change.direction}>{change.text}</span>;
}

function Trend({ current, previous }: { current: number[]; previous: number[] | null }) {
  const points = [...current, ...(previous ?? [])];
  const min = Math.min(0, ...points);
  const spread = Math.max(...points, 0) - min || 1;
  const line = (values: number[]) => values.map((value, i) =>
    `${i * 100 / Math.max(1, values.length - 1)},${29 - (value - min) * 26 / spread}`
  ).join(" ");
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      {previous && <polyline className="previousTrend" points={line(previous)} />}
      <polyline points={line(current)} />
    </svg>
  );
}

function Strip({ channel, period }: { channel: ProtoChannel; period: ProtoChannelPeriod }) {
  const reduce = useReducedMotion();
  const spring = { type: "spring", stiffness: 240, damping: 25 } as const;
  return (
    <Link href={channel.href} className="strip" style={hue(channel)}>
      <span className="channel"><i />{channel.label}<ArrowUpRight size={14} aria-hidden /></span>
      <div className="meter" role="img" aria-label={period.previousLevel === null
        ? msg("{current} of best comparable period", { current: meterLevel.format(period.level) })
        : msg("{current} of best comparable period, previous period {previous}", { current: meterLevel.format(period.level), previous: meterLevel.format(period.previousLevel) })}>
        <div className="track">
          <motion.div className="fill" initial={false} animate={{ y: `${(1 - period.level) * 100}%` }} transition={reduce ? { duration: 0 } : spring} />
        </div>
        {period.previousLevel !== null && (
          <motion.div className="marker" initial={false} animate={{ y: `${(1 - period.previousLevel) * 100}%` }} transition={reduce ? { duration: 0 } : { ...spring, delay: 0.12 }} />
        )}
      </div>
      {period.coverage === "none" || period.coverage === "off"
        ? <span className="reading noData">{msg("No data")}</span>
        : <NumberFlow className="reading" value={channel.format === "usd" ? period.value / 100 : period.value}
            locales={uiLocale} format={channel.format === "usd" ? { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" } : { maximumFractionDigits: 0 }} />}
      <span className="measure">{channel.measure}</span>
      {period.note && <span className="coverage" data-coverage={period.coverage}>{period.note}</span>}
      <Change current={period.value} previous={period.previous} />
      <div className="trend" aria-hidden="true">
        <div><Trend current={period.series} previous={null} /></div>
        <div><Trend current={period.series} previous={period.previousSeries} /></div>
      </div>
      <span className="comparison">
        {period.previous === null ? msg("No previous period") : msg("Previous {value}", { value: formatValue(period.previous, channel.format) })}
      </span>
    </Link>
  );
}

export default function Signal({ data }: VariantProps) {
  const [rangeId, setRangeId] = useState<ProtoRangeId>(data.defaultRange);
  const [point, setPoint] = useState<number | null>(null);
  const range = data.ranges[rangeId];
  const views = data.channels.filter(channel => channel.countsAsViews);
  const totals = range.bucketLabels.map((_, i) => views.reduce((sum, channel) => sum + range.channels[channel.id].series[i], 0));
  const high = Math.max(1, ...totals);
  const active = point ?? totals.length - 1;
  return (
    <div>
        <div className="toolbar">
          <div className="signal-title"><h1>{msg("Overview")}</h1><Freshness className="signal-fresh" collectedAt={data.collectedAt} /></div>
          <PeriodBar value={rangeId} from={data.activeRange.from} to={data.activeRange.to} latest={yesterday()} onSelect={id => {
            if (!(id in data.ranges)) return false;
            setRangeId(id as ProtoRangeId); setPoint(null); showRangeInUrl(id);
            return true;
          }} />
        </div>
        <section className="hero" aria-label={msg("Total views")}>
          <div className="period">{range.periodText}</div>
          <div className="totalLine">
            <NumberFlow className="total" value={range.totalViews} locales={uiLocale} />
            <div className="totalDetail">
              <strong>{msg("Views across every channel")}</strong>
              <div><Change current={range.totalViews} previous={range.previousTotalViews} />{range.previousTotalViews !== null && <span> {range.comparisonText}</span>}</div>
            </div>
          </div>
          <p>{range.summary}</p>
        </section>
        <section aria-labelledby="signal-channels">
          <div className="sectionHead"><h2 id="signal-channels">{msg("Channel levels")}</h2>{data.demo && <span>{msg("Demo data")}</span>}</div>
          <div className="desk">
            {data.channels.map(channel => <Strip key={channel.id} channel={channel} period={range.channels[channel.id]} />)}
          </div>
          <p className="legend"><span />{" "}{msg("Bars show each channel against its best period of this length in the last year. The line marks the previous period.")}</p>
        </section>
        {range.keyNumbers.map(group => (
          <section key={group.id} className="signal-keys" aria-labelledby={`signal-key-${group.id}`}>
            <div className="sectionHead"><h2 id={`signal-key-${group.id}`}>{group.title}</h2></div>
            <Stats stats={keyStats(group)} comparison={range.comparisonText} />
          </section>
        ))}
        <section className="tape" aria-labelledby="signal-tape">
          <div className="sectionHead"><h2 id="signal-tape">{msg("Views over time")}</h2><span>{range.bucketLabels[active]} · {msg("{count} views", { count: formatValue(totals[active]) })}</span></div>
          <div className="chart" dir="ltr" onPointerMove={event => {
            if (event.pointerType !== "mouse") return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const index = Math.floor((event.clientX - bounds.left) * totals.length / bounds.width);
            setPoint(Math.max(0, Math.min(totals.length - 1, index)));
          }}>
            {range.bucketLabels.map((label, index) => (
              <div key={label} className="bucket" aria-hidden="true" data-active={active === index}>
                {views.map(channel => <span key={channel.id} style={{ ...hue(channel), height: `${range.channels[channel.id].series[index] * 100 / high}%` }} />)}
              </div>
            ))}
            <input type="range" min={0} max={totals.length - 1} value={active}
              aria-label={msg("Inspect views over time")}
              aria-valuetext={msg("{date}, {count} views", { date: range.bucketLabels[active], count: formatValue(totals[active]) })}
              onChange={event => setPoint(event.currentTarget.valueAsNumber)} />
          </div>
          <div className="tapeReadout">{views.map(channel => <span key={channel.id} style={hue(channel)}><i />{channel.label} <strong>{formatValue(range.channels[channel.id].series[active])}</strong></span>)}</div>
        </section>
        <section className="cues" aria-labelledby="signal-cues">
          <div className="sectionHead"><h2 id="signal-cues">{msg("Standout content")}</h2></div>
          {data.channels.map(channel => {
            const items = range.top.filter(item => item.channel === channel.id);
            if (!items.length) return null;
            return (
              <details className="cue" key={channel.id} style={hue(channel)}>
                <summary><i /><b>{channel.label}</b><span title={items[0].label}>{items[0].label}</span><strong>{formatValue(items[0].value)} <small>{items[0].measure}</small></strong></summary>
                <ol>{items.map((item, index) => <li key={`${item.kind}-${index}`}><span title={item.label}>{item.label}</span><strong>{formatValue(item.value)} <small>{item.measure}</small></strong></li>)}</ol>
              </details>
            );
          })}
        </section>
        {data.collectedAt && <p className="collected">{msg("Collected")}{" "}{new Intl.DateTimeFormat(uiLocale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(data.collectedAt))}</p>}
    </div>
  );
}
