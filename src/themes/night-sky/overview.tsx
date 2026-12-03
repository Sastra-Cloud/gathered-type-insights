"use client";

import { msg, uiLocale } from "@/i18n";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { delta, formatValue } from "@/lib/format";
import type { ProtoChannel, ProtoTopItem, VariantProps } from "@/data/overview-types";
import { StarLabels } from "./star-labels";
import { PeriodBar } from "@/components/period-bar";
import { yesterday } from "@/lib/dates";
import { showRangeInUrl } from "../overview-period";
import { Freshness } from "@/components/overview/freshness";
import { keyStats } from "@/components/overview/key-numbers";
import { Stats } from "./plate";

const s = {
  axis: "nightAtlas-axis",
  band: "nightAtlas-band",
  bandName: "nightAtlas-bandName",
  caption: "nightAtlas-caption",
  change: "nightAtlas-change",
  channel: "nightAtlas-channel",
  channelValues: "nightAtlas-channelValues",
  chart: "nightAtlas-chart",
  compare: "nightAtlas-compare",
  field: "nightAtlas-field",
  gridline: "nightAtlas-gridline",
  guide: "nightAtlas-guide",
  heading: "nightAtlas-heading",
  index: "nightAtlas-index",
  indexGrid: "nightAtlas-indexGrid",
  instrument: "nightAtlas-instrument",
  key: "nightAtlas-key",
  lines: "nightAtlas-lines",
  meta: "nightAtlas-meta",
  mid: "nightAtlas-mid",
  note: "nightAtlas-note",
  plate: "nightAtlas-plate",
  plot: "nightAtlas-plot",
  star: "nightAtlas-star",
  total: "nightAtlas-total",
};

const number = new Intl.NumberFormat(uiLocale);
const dollars = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" });
function identify(items: ProtoTopItem[]) {
  const occurrences = new Map<string, number>();
  return items.map((item) => {
    const label = JSON.stringify([item.channel, item.kind, item.label]);
    const occurrence = occurrences.get(label) ?? 0;
    occurrences.set(label, occurrence + 1);
    return { item, key: `${label}:${occurrence}` };
  });
}
const byValue = (a: ProtoTopItem, b: ProtoTopItem) => b.value - a.value;
const hue = (channel: ProtoChannel) => ({
  "--hue-light": channel.color.light,
  "--hue-dark": channel.color.dark,
}) as CSSProperties;

export default function NightSky({ data }: VariantProps) {
  const [rangeId, setRangeId] = useState(data.defaultRange);
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const reduce = useReducedMotion();
  const range = data.ranges[rangeId];
  const maxByKind = new Map<ProtoTopItem["kind"], number>();
  for (const item of range.top) {
    maxByKind.set(item.kind, Math.max(item.value, maxByKind.get(item.kind) ?? 0));
  }
  const active = hover ?? focus ?? selected;
  const ticks = [...new Set([0, Math.floor((range.bucketLabels.length - 1) / 2), range.bucketLabels.length - 1])];
  const position = (index: number) => 7 + 86 * index / Math.max(1, range.bucketLabels.length - 1);
  const drift = { duration: reduce ? 0 : 0.28, ease: [0.77, 0, 0.175, 1] as const };
  const fade = { duration: 0.23, ease: [0.23, 1, 0.32, 1] as const };

  return (
    <div onKeyDown={(event) => {
      if (event.key === "Escape") {
        setSelected(undefined);
        setHover(undefined);
        setFocus(undefined);
      }
    }}>
        <div className={s.heading}>
          <div><h1>{msg("Content atlas")}</h1><p className={s.meta}>{range.periodText}{data.demo && <> · {msg("Demo data")}</>} · <Freshness collectedAt={data.collectedAt} className="nightAtlas-fresh" /></p></div>
          <PeriodBar value={rangeId} from={data.activeRange.from} to={data.activeRange.to} latest={yesterday()} onSelect={(id) => {
            if (!(id in data.ranges)) return false;
            setRangeId(id as typeof rangeId);
            setSelected(undefined);
            showRangeInUrl(id);
            return true;
          }} />
        </div>

        <div className={s.plate}>
          <section className={s.chart} aria-label={msg("Content star chart")}>
            <div className={s.instrument}>
              <div>
                <p className={s.caption}>{msg("Views across every channel")}</p>
                <p className={s.total}>{number.format(range.totalViews)}</p>
              </div>
              <div className={s.compare} aria-live="polite">
                <strong>{delta(range.totalViews, range.previousTotalViews ?? undefined).text}</strong>
                {range.previousTotalViews !== null && <span> {range.comparisonText}</span>}
                {range.summary && <p>{range.summary}</p>}
              </div>
            </div>
            <div className={s.plot} dir="ltr">
              <div className={s.axis}>
                {ticks.map((tick, index) => <span className={index === 1 ? s.mid : undefined} key={tick} style={{ left: `${position(tick)}%` }}>{range.bucketLabels[tick]}</span>)}
              </div>
              {data.channels.map((channel) => {
                const stars = identify(range.top.filter((item) => item.channel === channel.id).sort(byValue)).map(({ item, key }, rank) => {
                  const peak = item.series.indexOf(Math.max(...item.series));
                  const x = position(Math.max(0, peak));
                  const y = [16, 43, 70, 29, 57, 86, 18, 77][rank % 8];
                  const ratio = Math.max(0, item.value) / (maxByKind.get(item.kind) || 1);
                  return { item, key, rank, x, y, peak, ratio };
                });
                const path = [...stars].sort((a, b) => a.x - b.x);
                const points = path.map(({ x, y }) => `${x},${y}`).join(" ");
                return (
                  <div className={s.band} key={channel.id} style={hue(channel)}>
                    <span className={s.bandName}>{channel.label}</span>
                    <div className={s.field}>
                      {ticks.map((tick) => <i key={tick} className={s.gridline} style={{ left: `${position(tick)}%` }} />)}
                      <svg className={s.lines} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                        <AnimatePresence initial={false}>
                          <motion.polyline key={rangeId} points={points} vectorEffect="non-scaling-stroke"
                            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }} transition={fade} />
                        </AnimatePresence>
                      </svg>
                      <StarLabels key={rangeId} stars={path} />
                      <AnimatePresence initial={false}>
                        {stars.map(({ item, key, x, y, peak, ratio }) => {
                          const shown = active === key;
                          return (
                            <motion.div key={key} className={s.star} data-active={shown}
                              initial={{ opacity: 0 }} animate={{ transform: `translate(${x}cqw, ${y}cqh)`, opacity: 1 }} exit={{ opacity: 0 }}
                              transition={{ transform: drift, opacity: fade }}>
                              <button type="button" aria-label={`${item.label}, ${number.format(item.value)} ${item.measure}, ${channel.label}`}
                                aria-pressed={selected === key}
                                onPointerEnter={(event) => { if (event.pointerType !== "touch") setHover(key); }}
                                onPointerLeave={() => setHover(undefined)}
                                onFocus={() => setFocus(key)} onBlur={() => setFocus(undefined)}
                                onClick={() => setSelected(selected === key ? undefined : key)}>
                                <motion.svg viewBox="0 0 24 24" aria-hidden="true" width="24" height="24">
                                  <motion.circle cx="12" cy="12" r="9" initial={false}
                                    animate={{ scale: Math.sqrt(ratio), opacity: 0.42 + 0.58 * ratio }}
                                    transition={{ scale: drift, opacity: fade }} />
                                </motion.svg>
                              </button>
                              {shown && <div role="tooltip" className={s.note} data-left={x > 50}>
                                <strong>{item.label}</strong>
                                <span>{number.format(item.value)} {item.measure}</span>
                                <small>{channel.label}{range.bucketLabels[peak] && ` · ${msg("Peak {date}", { date: range.bucketLabels[peak] })}`}</small>
                              </div>}
                            </motion.div>
                          );
                        })}
                      </AnimatePresence>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className={s.guide}>{msg("Position marks peak activity. Star area is proportional to the total within each content type.")}</p>
          </section>

          <nav className={s.key} aria-label={msg("Channels")}>
            <h2>{msg("Constellation key")}</h2>
            <p className={s.meta}>{data.channels.some(({ id }) => range.channels[id].previous !== null) ? msg("Compared with {period}", { period: range.previousText }) : msg("Period totals")}</p>
            {data.channels.map((channel) => {
              const { value, previous, coverage, note } = range.channels[channel.id];
              const missing = coverage === "none" || coverage === "off";
              return <Link key={channel.id} href={channel.href} style={hue(channel)}>
                <span className={s.channel}><i />{channel.label}<span aria-hidden="true">↗</span></span>
                <span className={s.channelValues}>
                  <span><strong>{missing ? msg("No data") : channel.format === "usd" ? dollars.format(value / 100) : formatValue(value)}</strong> {channel.measure}</span>
                  {previous !== null && <span className={s.change}>{delta(value, previous).text}</span>}
                </span>
                {note && <span className="nightAtlas-coverage" data-coverage={coverage}>{note}</span>}
              </Link>;
            })}
          </nav>
        </div>

        {range.keyNumbers.map((group) => (
          <section key={group.id} className="nightAtlas-keys" aria-labelledby={`atlas-key-${group.id}`}>
            <h2 id={`atlas-key-${group.id}`}>{group.title}</h2>
            <Stats stats={keyStats(group)} comparison={range.comparisonText} />
          </section>
        ))}

        <section className={s.index}>
          <h2>{msg("Content index")}</h2>
          <p className={s.meta}>{msg("Highest totals first within each content type.")}</p>
          <div className={s.indexGrid}>
            {data.channels.map((channel) => {
              const items = range.top.filter((item) => item.channel === channel.id).sort((a, b) => a.kind.localeCompare(b.kind) || byValue(a, b));
              if (!items.length) return null;
              return <table key={channel.id} style={hue(channel)}>
                <caption><i />{channel.label}</caption>
                <thead><tr><th scope="col">{msg("Content")}</th><th scope="col">{msg("Period total")}</th></tr></thead>
                <tbody>{identify(items).map(({ item, key }) => <tr key={key}>
                  <th scope="row">{item.label}</th>
                  <td><strong>{number.format(item.value)}</strong><small>{item.measure}</small></td>
                </tr>)}</tbody>
              </table>;
            })}
          </div>
        </section>
    </div>
  );
}
