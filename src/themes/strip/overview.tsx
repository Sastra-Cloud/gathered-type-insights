"use client";

import { msg, uiDirection, uiLocale } from "@/i18n";
import { useState, type CSSProperties, type FocusEvent } from "react";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { AnimatedValue } from "@/components/charts/animated-value";
import { Sparkline } from "@/components/charts/stat-tile";
import { Freshness } from "@/components/overview/freshness";
import { delta, formatValue } from "@/lib/format";
import type { ProtoChannel, ProtoChannelId, ProtoChannelPeriod, ProtoRangeId, VariantProps } from "@/data/overview-types";
import { Trend } from "./trend";
import { PeriodBar } from "@/components/period-bar";
import { yesterday } from "@/lib/dates";
import { showRangeInUrl } from "../overview-period";

const kinds = { page: msg("Pages"), video: msg("Videos"), book: msg("Books"), post: msg("Posts"), product: msg("Products"), search: msg("Searches") };
const number = new Intl.NumberFormat(uiLocale);
const wholePercent = new Intl.NumberFormat(uiLocale, { style: "percent" });
function colors(channel: ProtoChannel | undefined) {
  return channel ? { "--light": channel.color.light, "--dark": channel.color.dark } as CSSProperties : undefined;
}

/** "▲ 12%" in the up color, "▼ 6%" in the down color: the shape carries the direction as well as the hue. */
function Change({ value, previous }: { value: number; previous: number | null }) {
  const change = delta(value, previous ?? undefined);
  if (change.change === null) return null;
  const amount = change.text.replace(/^[+−]/, "");
  const word = change.direction === "up" ? msg("up") : change.direction === "down" ? msg("down") : msg("no change,");
  return (
    <span className="ov-strip-change" data-direction={change.direction}>
      <span aria-hidden>{change.direction === "up" ? "▲ " : change.direction === "down" ? "▼ " : ""}</span>
      <span className="sr-only">{word} </span>{amount}
    </span>
  );
}

const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase(uiLocale) + text.slice(1);
const missing = (period: ProtoChannelPeriod) => period.coverage === "none" || period.coverage === "off";

function keepVisible(event: FocusEvent<HTMLElement>) {
  event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export default function Strip({ data }: VariantProps) {
  const [rangeId, setRange] = useState(data.defaultRange);
  const [channelId, setChannel] = useState(data.channels[0].id);
  const [kind, setKind] = useState("page");
  const range = data.ranges[rangeId];
  const channel = data.channels.find(item => item.id === channelId)!;
  const channelOf = (id: ProtoChannelId | null) => data.channels.find(item => item.id === id);
  const viewChannels = data.channels.filter(item => item.countsAsViews);
  const share = (value: number) => range.totalViews ? value / range.totalViews * 100 : 0;
  const top = range.top.filter(item => item.kind === kind);
  const largestCountry = range.countries[0]?.share ?? 1;

  const period = range.channels[channel.id];
  return <>
      <div className="ov-strip-heading">
        <div className="ov-strip-headingLabel"><h1>{msg("Overview")}</h1>{data.demo && <span>{msg("Demo data")}</span>}<Freshness className="ov-strip-fresh" collectedAt={data.collectedAt} /></div>
        <PeriodBar value={rangeId} from={data.activeRange.from} to={data.activeRange.to} latest={yesterday()} onSelect={id => {
          if (!(id in data.ranges)) return false;
          setRange(id as ProtoRangeId); showRangeInUrl(id);
          return true;
        }} /></div>
      <div className="ov-strip-headline">
        <div>
          <div className="ov-strip-headlineLabel">{msg("Views across every channel")}</div>
          <div className="ov-strip-heroNumber"><AnimatedValue value={range.totalViews} /><Change value={range.totalViews} previous={range.previousTotalViews} /></div>
        </div>
        <div className="ov-strip-summary" aria-live="polite">
          <strong>{range.periodText}{range.previousTotalViews !== null && <span className="ov-strip-comparison">{range.comparisonText}</span>}</strong>
          {range.changes.length ? (
            <ul className="ov-strip-changes" aria-label={msg("What changed")}>
              {range.changes.map(change => <li key={change.text} data-direction={change.direction}><span aria-hidden>{change.direction === "up" ? "▲" : "▼"}</span>{change.text}</li>)}
            </ul>
          ) : <p>{range.movement ?? (range.comparisonText ? msg("Not enough history to compare.") : msg("All time has nothing to compare with."))}</p>}
          {range.gaps.length > 0 && (
            <p className="ov-strip-gaps">
              <TriangleAlert size={14} aria-hidden />
              <span>{msg("Incomplete: {details}.", { details: range.gaps.map((gap) => msg("{channel}, {note}", { channel: gap.label, note: gap.text })).join("; ") })} <Link href="/sources">{msg("Check Sources")}</Link></span>
            </p>
          )}
        </div>
      </div>
      <div className="ov-strip-surface ov-strip-overviewPlot" style={colors(channel)}>
        <Tabs activation="automatic" value={channelId} onValueChange={value => setChannel(value as ProtoChannelId)}>
          <TabsList className="ov-strip-strip" aria-label={msg("Channel trends")} onFocus={keepVisible}>
            <div className="ov-strip-indicator" aria-hidden style={{ ...colors(channel), transform: `translateX(${data.channels.indexOf(channel) * (uiDirection === "rtl" ? -100 : 100)}%)` }} />
            {data.channels.map(item => {
              const period = range.channels[item.id];
              return <TabsTab key={item.id} value={item.id} className="ov-strip-metric" style={colors(item)} data-coverage={period.coverage}>
                <span className="ov-strip-metricName"><i />{item.label}</span>
                <span className="ov-strip-metricValue">{missing(period) ? <span className="ov-strip-noData">{msg("No data")}</span> : <AnimatedValue value={period.value} format={item.format} />}</span>
                <span className="ov-strip-measure">{item.measure}</span>
                {period.note && <span className="ov-strip-note">{period.note}</span>}
                <span className="ov-strip-metricChange"><Change value={period.value} previous={period.previous} /></span>
                {!missing(period) && <span className="ov-strip-tileSpark" aria-hidden><Sparkline values={period.series} /></span>}
              </TabsTab>;
            })}
          </TabsList>
          <TabsPanel value={channelId}>{missing(period) ? (
            <div className="ov-strip-noTrend">
              <h2>{channel.label}</h2>
              <p>{period.coverage === "off" ? msg("{channel} isn't connected.", { channel: channel.label }) : period.note
                ? msg("Nothing was collected for {channel} in this period ({note}).", { channel: channel.label, note: lowerFirst(period.note) })
                : msg("Nothing was collected for {channel} in this period.", { channel: channel.label })} <Link href="/sources">{msg("Check Sources")}</Link></p>
            </div>
          ) : <Trend
            title={channel.label}
            description={`${channel.measure}${period.note ? ` · ${lowerFirst(period.note)}` : ""} · ${range.granularity === "day" ? "Daily" : range.granularity === "week" ? "Weekly" : "Monthly"}`}
            format={channel.format}
            kind="area"
            series={[
              { key: "current", label: msg("This period"), color: "var(--overview-hue)" },
              ...(period.previousSeries ? [{ key: "previous", label: msg("Previous period"), color: "var(--overview-hue)" }] : []),
            ]}
            data={range.bucketLabels.map((label, i) => ({
              label, current: period.series[i], previous: period.previousSeries?.[i] ?? 0,
            }))}
            previousKey="previous"
          />}</TabsPanel>
        </Tabs>
      </div>
      {range.keyNumbers.length > 0 && (
        <div className="ov-strip-keys" style={{ "--key-columns": range.keyNumbers.length === 4 ? 2 : Math.min(3, range.keyNumbers.length) } as CSSProperties}>
          {range.keyNumbers.map(group => (
            <section key={group.id} className="ov-strip-panel ov-strip-keyGroup" aria-labelledby={`strip-key-${group.id}`}>
              <h2 id={`strip-key-${group.id}`}>{group.title}</h2>
              <dl>
                {group.figures.map(figure => (
                  <div key={figure.id} className="ov-strip-keyRow" style={colors(channelOf(figure.channel))} data-channel={figure.channel ?? "all"}>
                    <dt><span><i />{figure.label}</span>{figure.note && <small>{figure.note}</small>}</dt>
                    <dd><b><AnimatedValue value={figure.value} format={figure.format === "percent" ? "percent" : "number"} /></b><Change value={figure.value} previous={figure.previous} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      )}
      <div className="ov-strip-lower">
        <section className="ov-strip-panel" aria-labelledby="strip-top">
          <h2 id="strip-top">{msg("Top content")}</h2>
          <Tabs activation="automatic" value={kind} onValueChange={value => setKind(String(value))}>
            <TabsList className="ov-strip-contentTabs" aria-label={msg("Content type")} onFocus={keepVisible}>
              {Object.entries(kinds).map(([key, label]) => <TabsTab key={key} value={key}>{label}</TabsTab>)}
            </TabsList>
            <TabsPanel value={kind}>
              {top.length ? <><p className="ov-strip-listMeasure">{top[0].measure}</p><ol className="ov-strip-ranking">{top.map((item, i) => <li key={i} style={colors(channelOf(item.channel))}>
                <span className="ov-strip-rowBar" aria-hidden style={{ width: `${top[0].value ? item.value / top[0].value * 100 : 0}%` }} />
                <span className="ov-strip-rowLabel" title={item.label}>{item.label}</span><b>{number.format(item.value)}</b>
              </li>)}</ol></> : <p className="ov-strip-listMeasure">{msg("No content in this period.")}</p>}
            </TabsPanel>
          </Tabs>
        </section>
        <div className="ov-strip-side">
          <section className="ov-strip-panel" aria-labelledby="strip-share">
            <h2 id="strip-share">{msg("Share of views")}</h2>
            <div className="ov-strip-shareBar" aria-hidden>{viewChannels.map(item => <span key={item.id} style={{ ...colors(item), flexBasis: `${share(range.channels[item.id].value)}%` }} />)}</div>
            <ul className="ov-strip-shares">{viewChannels.map(item => <li key={item.id} style={colors(item)}><span><i />{item.label}</span><b>{missing(range.channels[item.id]) ? msg("No data") : formatValue(share(range.channels[item.id].value) / 100, "percent")}</b></li>)}</ul>
          </section>
          {range.countries.length > 1 && (
            <section className="ov-strip-panel" aria-labelledby="strip-countries" style={colors(channelOf("web"))}>
              <h2 id="strip-countries">{msg("Where website visits came from")}</h2>
              <ol className="ov-strip-ranking ov-strip-countries">{range.countries.map(country => <li key={country.name}>
                <span className="ov-strip-rowBar" aria-hidden style={{ width: `${country.share / largestCountry * 100}%` }} />
                <span className="ov-strip-rowLabel">{country.name}</span><b>{country.share < 0.01 ? msg("<{percent}", { percent: wholePercent.format(0.01) }) : wholePercent.format(country.share)}</b>
              </li>)}</ol>
            </section>
          )}
        </div>
      </div>
  </>;
}
