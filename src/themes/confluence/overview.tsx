"use client";

import { msg, uiLocale } from "@/i18n";
import Link from "next/link";
import NumberFlow from "@number-flow/react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useId, useMemo, useState, type CSSProperties } from "react";
import { delta, formatValue } from "@/lib/format";
import type { ProtoChannel, ProtoChannelId, ProtoRange, VariantProps } from "@/data/overview-types";
import { PeriodBar } from "@/components/period-bar";
import { yesterday } from "@/lib/dates";
import { showRangeInUrl } from "../overview-period";
import { Freshness } from "@/components/overview/freshness";
import { keyStats } from "@/components/overview/key-numbers";
import type { ProtoChannelPeriod } from "@/data/overview-types";
import { Stats } from "./banks";

const missing = (period: ProtoChannelPeriod) => period.coverage === "none" || period.coverage === "off";

/** A channel's figure, or "No data" when nothing was collected, with what's missing under it. */
function Reading({ channel, period }: { channel: ProtoChannel; period: ProtoChannelPeriod }) {
  return <>
    <span className="confluence-metric">{missing(period) ? <span className="confluence-noData">{msg("No data")}</span> : amount(period.value, channel)} <small>{channel.measure}</small></span>
    {period.note && <small className="confluence-coverage" data-coverage={period.coverage}>{period.note}</small>}
  </>;
}

const integers = new Intl.NumberFormat(uiLocale);
const dollars = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" });
const samples = 64;
const plottedLength = 630;
const width = 720;
const center = 120;

function amount(value: number, channel: ProtoChannel) {
  return channel.format === "usd" ? dollars.format(value / 100) : integers.format(value);
}

function hue(channel: ProtoChannel) {
  return { "--day": channel.color.light, "--night": channel.color.dark } as CSSProperties;
}

function Change({ current, previous }: { current: number; previous: number | null }) {
  const change = delta(current, previous ?? undefined);
  return <span className="confluence-change" data-direction={change.direction}>{change.text}</span>;
}

type Point = [number, number];

function curve(points: Point[]) {
  return points.slice(1).map(([x, y], index) => {
    const [lastX, lastY] = points[index];
    const middle = (lastX + x) / 2;
    return `C ${middle} ${lastY} ${middle} ${y} ${x} ${y}`;
  }).join(" ");
}

function riverPaths(channels: ProtoChannel[], range: ProtoRange) {
  const series = channels.map(channel => range.channels[channel.id].series);
  const lengths = range.bucketLabels.length;
  const peak = Math.max(1, ...range.bucketLabels.map((_, index) =>
    series.reduce((total, values) => total + (values[index] ?? 0), 0)));
  const banks = channels.map(() => ({ upper: [] as Point[], lower: [] as Point[] }));
  for (let index = 0; index <= samples; index++) {
    const fraction = index / samples;
    const position = fraction * Math.max(0, lengths - 1);
    const left = Math.floor(position);
    const weights = series.map(values => {
      const from = values[left] ?? 0;
      return from + ((values[left + 1] ?? from) - from) * (position - left);
    });
    const total = weights.reduce((sum, value) => sum + value, 0);
    let edge = center - total * 94 / peak;
    weights.forEach((weight, channel) => {
      banks[channel].upper.push([fraction * plottedLength, edge]);
      edge += weight * 188 / peak;
      banks[channel].lower.push([fraction * plottedLength, edge]);
    });
  }
  return banks.map(({ upper, lower }) => {
    // The extension past the date axis forms the outlet. It carries no time buckets.
    for (const bank of [upper, lower]) {
      bank.push([width, center + (bank[samples][1] - center) * 0.24]);
    }
    const tail = lower.reverse();
    return `M ${upper[0].join(" ")} ${curve(upper)} L ${tail[0].join(" ")} ${curve(tail)} Z`;
  });
}

function Sparkline({ values }: { values: number[] }) {
  const maximum = Math.max(0, ...values);
  const minimum = Math.min(...values, maximum);
  const points = values.map((value, index) =>
    `${index * 128 / Math.max(1, values.length - 1)},${33 - (value - minimum) * 29 / (maximum - minimum || 1)}`);
  return <svg className="confluence-spark" viewBox="0 0 128 36" aria-hidden="true"><polyline points={points.join(" ")} /></svg>;
}

export default function Variant({ data }: VariantProps) {
  const [selected, setSelected] = useState(data.defaultRange);
  const [bucket, setBucket] = useState<number | null>(null);
  const [active, setActive] = useState<ProtoChannelId | null>(null);
  const reduce = useReducedMotion();
  const chartId = useId();
  const range = data.ranges[selected];
  const views = useMemo(() => data.channels.filter(channel => channel.countsAsViews), [data.channels]);
  const side = data.channels.filter(channel => !channel.countsAsViews);
  const paths = useMemo(() => riverPaths(views, range), [views, range]);
  const lastBucket = Math.max(0, range.bucketLabels.length - 1);
  const marker = lastBucket ? (bucket ?? 0) * plottedLength / lastBucket : 0;
  const ticks = [...new Set([0, Math.round(lastBucket / 2), lastBucket])];
  const channelLink = (channel: ProtoChannel) => `${channel.href}?${data.ranges[selected].query}`;

  return (
    <>
        <div className="confluence-heading">
          <div><div className="confluence-period">{range.periodText}{data.demo && <span>{msg("Demo data")}</span>}<Freshness className="confluence-fresh" collectedAt={data.collectedAt} /></div><h1>{msg("Overview")}</h1></div>
          <PeriodBar value={selected} from={data.activeRange.from} to={data.activeRange.to} latest={yesterday()} onSelect={id => {
            if (!(id in data.ranges)) return false;
            setSelected(id as typeof selected); setBucket(null); showRangeInUrl(id);
            return true;
          }} />
        </div>
        <section aria-label={msg("Views across channels")} className="confluence-hero">
          <div className="confluence-water">
            <div className="confluence-chartTitle"><span>{msg("Views over time")}</span><span>{msg("Width scaled within this period")}</span></div>
            <div className="confluence-plot" dir="ltr"
              onPointerMove={(event) => {
                if (event.pointerType !== "mouse") return;
                const rect = event.currentTarget.getBoundingClientRect();
                const vertical = getComputedStyle(event.currentTarget).getPropertyValue("--vertical").trim() === "1";
                const position = vertical ? (event.clientY - rect.top) / rect.height : (event.clientX - rect.left) / rect.width;
                setBucket(Math.min(lastBucket, Math.max(0, Math.round(position * width / plottedLength * lastBucket))));
              }}
              onPointerLeave={() => setBucket(null)}
            >
              <svg className="confluence-river" viewBox={`0 0 ${width} 240`} preserveAspectRatio="none" aria-hidden="true">
                <g>
                  {paths.map((path, index) => <motion.path
                    key={views[index].id}
                    style={hue(views[index])}
                    className="confluence-current"
                    data-muted={active !== null && active !== views[index].id}
                    data-active={active === views[index].id}
                    initial={false}
                    d={path}
                    animate={{ d: path }}
                    transition={{ duration: reduce ? 0 : 0.28, ease: [0.65, 0, 0.35, 1] }}
                    onPointerEnter={(event) => { if (event.pointerType === "mouse") setActive(views[index].id); }}
                    onPointerLeave={() => setActive(null)}
                  />)}
                  {bucket !== null && <line className="confluence-marker" x1={marker} x2={marker} y1={16} y2={224} />}
                </g>
              </svg>
              <div className="confluence-hitArea">
                <input type="range" min={0} max={lastBucket} value={bucket ?? 0}
                  aria-label={msg("Inspect views by date")} aria-describedby={chartId}
                  aria-valuetext={range.bucketLabels[bucket ?? 0]}
                  onFocus={() => setBucket(current => current ?? 0)}
                  onBlur={() => setBucket(null)}
                  onChange={event => setBucket(Number(event.target.value))}
                />
              </div>
              <div className="confluence-ticks" aria-hidden="true" key={selected}>
                {ticks.map(index => <span key={index}>{range.bucketLabels[index]}</span>)}
              </div>
            </div>
            <div className="confluence-readout" id={chartId}>
              {bucket === null ? <span>{msg("Explore the river by date")}</span> : <>
                <strong>{range.bucketLabels[bucket]}</strong>
                {views.map(channel => <span key={channel.id} style={hue(channel)}><i />{channel.label} <b>{amount(range.channels[channel.id].series[bucket] ?? 0, channel)}</b><span className="sr-only"> {channel.measure}</span></span>)}
              </>}
            </div>
          </div>
          <div className="confluence-outlet">
            <span className="confluence-totalLabel">{msg("Total views")}</span>
            <div className="confluence-total"><NumberFlow value={range.totalViews} locales={uiLocale} respectMotionPreference transformTiming={{ duration: 280, easing: "ease-out" }} spinTiming={{ duration: 280, easing: "ease-out" }} /></div>
            <div className="confluence-comparison"><Change current={range.totalViews} previous={range.previousTotalViews} />{range.previousTotalViews !== null && <span>{range.comparisonText}</span>}</div>
            {range.summary && <p>{range.summary}</p>}
          </div>
        </section>
        <div className="confluence-ledger" aria-label={msg("View channel totals")}>
          {views.map(channel => {
            const period = range.channels[channel.id];
            return <Link key={channel.id} href={channelLink(channel)} style={hue(channel)}
              onFocus={() => setActive(channel.id)} onBlur={() => setActive(null)}
              onPointerEnter={event => { if (event.pointerType === "mouse") setActive(channel.id); }} onPointerLeave={() => setActive(null)}>
              <span className="confluence-channel"><i />{channel.label}<ArrowUpRight size={15} aria-hidden="true" /></span>
              <Reading channel={channel} period={period} />
              <span className="confluence-meta">{range.totalViews ? msg("{percent} of views", { percent: formatValue(period.value / range.totalViews, "percent") }) : "—"} <Change current={period.value} previous={period.previous} /></span>
            </Link>;
          })}
        </div>
        <section className="confluence-side" aria-labelledby="side-channels">
          <h2 id="side-channels">{msg("Beyond views")}</h2>
          {side.map(channel => {
            const period = range.channels[channel.id];
            return <Link key={channel.id} href={channelLink(channel)} style={hue(channel)}>
              <div><span className="confluence-channel"><i />{channel.label}<ArrowUpRight size={15} aria-hidden="true" /></span>
                <Reading channel={channel} period={period} />
                <Change current={period.value} previous={period.previous} />
              </div>
              <Sparkline values={period.series} />
            </Link>;
          })}
        </section>
        {range.keyNumbers.map(group => (
          <section key={group.id} className="confluence-keys" aria-labelledby={`confluence-key-${group.id}`}>
            <h2 id={`confluence-key-${group.id}`}>{group.title}</h2>
            <Stats stats={keyStats(group)} comparison={range.comparisonText} />
          </section>
        ))}
        <section className="confluence-banks">
          <h2>{msg("Standout content")}</h2>
          <div className="confluence-bankGrid">
            {data.channels.map(channel => {
              const items = range.top.filter(item => item.channel === channel.id).slice(0, 3);
              if (!items.length) return null;
              return <section key={channel.id} style={hue(channel)}>
                <h3><Link className="confluence-channel" href={channelLink(channel)}><i />{channel.label}<ArrowDownRight size={15} aria-hidden="true" /></Link></h3>
                <ul>{items.map((item, index) => <li key={index}>
                  <span title={item.label}>{item.label}</span><span><b>{integers.format(item.value)}</b> {item.measure}</span>
                </li>)}</ul>
              </section>;
            })}
          </div>
        </section>
        {data.collectedAt && <footer className="confluence-period">{msg("Collected")}{" "}{new Intl.DateTimeFormat(uiLocale, { dateStyle: "medium", timeZone: "Asia/Phnom_Penh" }).format(new Date(data.collectedAt))}</footer>}
    </>
  );
}
