"use client";

import { msg, uiLocale } from "@/i18n";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import NumberFlow from "@number-flow/react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useState, type CSSProperties } from "react";
import { delta } from "@/lib/format";
import type { ProtoChannel, ProtoTopItem, VariantProps } from "@/data/overview-types";
import "./briefing.css";
import { PeriodBar } from "@/components/period-bar";
import { yesterday } from "@/lib/dates";
import { showRangeInUrl } from "../overview-period";
import { Freshness } from "@/components/overview/freshness";
import { keyStats } from "@/components/overview/key-numbers";
import { Stats } from "./edition";

const headlines: Record<ProtoTopItem["kind"], string> = {
  page: msg("Most read page"),
  video: msg("Most watched video"),
  book: msg("Most opened book"),
  post: msg("Most engaging post"),
  product: msg("Best seller"),
  search: msg("Top search"),
};

const easing = [0.23, 1, 0.32, 1] as const;
const roll = { duration: 280, easing: "cubic-bezier(0.23, 1, 0.32, 1)" };

function Figure({ value, money = false }: { value: number; money?: boolean }) {
  return <NumberFlow value={money ? value / 100 : value} locales={uiLocale} format={
    money
      ? { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" }
      : Math.abs(value) >= 10_000
        ? { notation: "compact", maximumFractionDigits: 1 }
        : { maximumFractionDigits: 0 }
  } spinTiming={roll} transformTiming={roll} respectMotionPreference />;
}

function RewriteWord({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const blur = reduced ? "none" : "blur(2px)";
  return (
    <motion.span className={present ? undefined : "briefing-exiting"} aria-hidden={!present}
      initial={{ opacity: 0, filter: blur }} animate={{ opacity: 1, filter: "none" }}
      exit={{ opacity: 0, filter: blur }} transition={{ duration: 0.19, ease: easing }}>
      {text}
    </motion.span>
  );
}

function Rewrite({ text }: { text: string }) {
  return (
    <span className="briefing-rewrite">
      <AnimatePresence initial={false}><RewriteWord key={text} text={text} /></AnimatePresence>
    </span>
  );
}

function hue(channel: ProtoChannel) {
  return { "--hue-light": channel.color.light, "--hue-dark": channel.color.dark } as CSSProperties;
}

function Trend({ series, previous, range }: { series: number[]; previous?: number[] | null; range: string }) {
  const low = Math.min(...series, ...(previous ?? []));
  const span = Math.max(...series, ...(previous ?? [])) - low;
  function path(values: number[]) {
    return values.map((value, index) => {
      const x = values.length === 1 ? 54 : 1 + 106 * index / Math.max(1, values.length - 1);
      const y = span ? 26 - 24 * (value - low) / span : 14;
      return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}${values.length === 1 ? "h1" : ""}`;
    }).join(" ");
  }
  return (
    <svg className="briefing-trend" viewBox="0 0 108 28" aria-hidden="true">
      {previous?.length ? <path className="briefing-previous" d={path(previous)} /> : null}
      <path key={range} className="briefing-trace" d={path(series)} pathLength={1} />
    </svg>
  );
}

function changeWords(current: number, previous: number | null) {
  const change = delta(current, previous ?? undefined);
  if (change.change === null) return "";
  return change.direction === "flat"
    ? msg("flat · 0%")
    : change.direction === "up"
      ? msg("up {percent}", { percent: change.text.slice(1) })
      : msg("down {percent}", { percent: change.text.slice(1) });
}

export default function Briefing({ data }: VariantProps) {
  const [id, setId] = useState(data.defaultRange);
  const [hasChanged, setHasChanged] = useState(false);
  const range = data.ranges[id];
  const comparison = changeWords(range.totalViews, range.previousTotalViews);
  const top = range.top.filter((item, index) => range.top.findIndex(first => first.kind === item.kind) === index);
  return (
    <div data-updated={hasChanged || undefined}>
      <section aria-labelledby="briefing-lead">
        <div className="briefing-toolbar">
          <p className="briefing-date">{range.periodText}{data.demo && <span>{" "}{msg("· Demo data")}</span>} · <Freshness collectedAt={data.collectedAt} className="briefing-fresh" /></p>
          <PeriodBar value={id} from={data.activeRange.from} to={data.activeRange.to} latest={yesterday()} onSelect={option => {
            if (!(option in data.ranges)) return false;
            setId(option as typeof id); setHasChanged(true); showRangeInUrl(option);
            return true;
          }} />
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h1 id="briefing-lead" className="briefing-lead">
            <Rewrite text={range.during + ","} />{" "}{msg("your content was viewed")}{" "}
            <strong><Figure value={range.totalViews} /></strong>{" "}{msg("times")}{comparison ? <>
              {", "}<strong><Rewrite text={comparison} /></strong>{" "}{msg("on")}{" "}<Rewrite text={range.previousText + "."} />
            </> : "."}
          </h1>
          {range.summary && <p className="briefing-summary">{range.summary}</p>}
        </div>
      </section>

      <section className="briefing-section" aria-labelledby="briefing-channels">
        <div className="briefing-sectionHead">
          <h2 id="briefing-channels">{msg("By channel")}</h2>
          {range.previousTotalViews !== null && <span className="briefing-legend">{msg("Faint line · previous period")}</span>}
        </div>
        <ul className="briefing-list">
          {data.channels.map(channel => {
            const period = range.channels[channel.id];
            const missing = period.coverage === "none" || period.coverage === "off";
            return <li key={channel.id}>
              <Link className="briefing-channel" href={`${channel.href}?${range.query}`} style={hue(channel)}>
                <span className="briefing-name"><i className="briefing-mark" />{channel.label}{period.note && <small className="briefing-coverage" data-coverage={period.coverage}>{period.note}</small>}</span>
                <span className="briefing-metric"><strong>{missing ? msg("No data") : <Figure value={period.value} money={channel.format === "usd"} />}</strong><span>{channel.measure}</span></span>
                <Trend series={period.series} previous={period.previous === null ? null : period.previousSeries} range={id} />
                <span className="briefing-change">{changeWords(period.value, period.previous)}</span>
                <ArrowUpRight className="briefing-arrow" size={15} aria-hidden="true" />
              </Link>
            </li>;
          })}
        </ul>
      </section>

      {range.keyNumbers.map(group => (
        <section key={group.id} className="briefing-section" aria-labelledby={`briefing-key-${group.id}`}>
          <div className="briefing-sectionHead"><h2 id={`briefing-key-${group.id}`}>{group.title}</h2></div>
          <Stats stats={keyStats(group)} comparison={range.comparisonText} />
        </section>
      ))}

      {top.length > 0 && <section className="briefing-section" aria-labelledby="briefing-top">
        <div className="briefing-sectionHead"><h2 id="briefing-top">{msg("What stood out")}</h2></div>
        <ul className="briefing-list">
          {top.map(item => {
            const channel = data.channels.find(channel => channel.id === item.channel);
            return <li className="briefing-highlight" key={item.kind} style={channel && hue(channel)}>
              <span className="briefing-kind">{headlines[item.kind]}</span>
              <span className="briefing-title"><Rewrite text={item.label} /></span>
              <span className="briefing-metric"><strong><Figure value={item.value} /></strong><span>{item.measure}</span></span>
              <Trend series={item.series} range={id} />
            </li>;
          })}
        </ul>
      </section>}
    </div>
  );
}
