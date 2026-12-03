"use client";

import { msg } from "@/i18n";
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from "react";
import { CHANNEL_INKS } from "@/config/channels";
import type { Fact, InfographicData } from "@/data/infographic-types";
import { cn } from "@/lib/utils";
import { changeText, FORMATS, type FormatId, type LookId, type Mode } from "./model";
import { infographicFonts } from "./fonts";

type Views = InfographicData["views"];

/** The element's content box, measured after layout and whenever it changes. */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/** One line of text that shrinks to fit its column instead of overflowing it, like a long exact number. */
export function Fit({ text, className }: { text: string; className?: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const line = inner.current;
    if (!box || !line) return;
    const fit = () => {
      line.style.fontSize = "";
      const needed = line.scrollWidth;
      const available = box.clientWidth;
      if (needed > available && needed > 0) {
        line.style.fontSize = `${(parseFloat(getComputedStyle(line).fontSize) * available * 0.98) / needed}px`;
      }
    };
    fit();
    void document.fonts?.ready.then(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span ref={outer} className={cn("ig-fit", className)}>
      <span ref={inner}>{text}</span>
    </span>
  );
}

function Arrow({ direction }: { direction: "up" | "down" | "flat" }) {
  if (direction === "flat") return null;
  return (
    <svg viewBox="0 0 12 12" className="ig-arrow" aria-hidden="true">
      <path d={direction === "up" ? "M6 2 L10.5 8.5 H1.5 Z" : "M6 10 L10.5 3.5 H1.5 Z"} fill="currentColor" />
    </svg>
  );
}

/** "+12%" beside a figure, or nothing without a comparison. `words` reads "Up 12%". */
export function Change({ fact, words = false, className }: { fact: Fact; words?: boolean; className?: string }) {
  const change = changeText(fact);
  if (!change) return null;
  const amount = change.text.replace(/^[+−]/, "");
  const text = words ? (change.direction === "up" ? msg("Up {amount}", { amount }) : change.direction === "down" ? msg("Down {amount}", { amount }) : msg("No change")) : change.text;
  return (
    <span className={cn("ig-change", className)} data-direction={change.direction}>
      <Arrow direction={change.direction} />
      {text}
    </span>
  );
}

/** A channel's dot in its fixed color, or the look's own ink for a figure across channels. */
export function Swatch({ fact, mode, className }: { fact: Pick<Fact, "channel">; mode: Mode; className?: string }) {
  return <i className={cn("ig-swatch", className)} data-channel={fact.channel ?? "all"} style={fact.channel ? { background: CHANNEL_INKS[fact.channel][mode] } : undefined} aria-hidden="true" />;
}

/* ---------- Views by channel ---------- */

interface Share {
  id: Views["channels"][number]["id"];
  label: string;
  value: number;
  share: number;
  /** Whole percents that add up to 100. */
  percent: number;
}

/** Each channel's share of views, with percents rounded so they add up to 100 (largest remainder). */
export function shares(views: Views): Share[] {
  const present = views.channels.filter((channel) => channel.value > 0);
  const total = present.reduce((sum, channel) => sum + channel.value, 0);
  if (!total) return [];
  const exact = present.map((channel) => (channel.value / total) * 100);
  const percents = exact.map(Math.floor);
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest);
  const missing = 100 - percents.reduce((sum, value) => sum + value, 0);
  for (let index = 0; index < missing; index++) percents[order[index % order.length].index]++;
  return present.map((channel, index) => ({ id: channel.id, label: channel.label, value: channel.value, share: channel.value / total, percent: percents[index] }));
}

export type SplitVariant = "bar" | "ledger" | "waffle" | "ring" | "circles";

export function Split({ views, variant, mode, title }: { views: Views; variant: SplitVariant; mode: Mode; title: ReactNode }) {
  const parts = shares(views);
  const ink = (id: Share["id"]) => CHANNEL_INKS[id][mode];
  const legend = (
    <ul className="ig-legend">
      {parts.map((part) => (
        <li key={part.id}>
          <i className="ig-swatch" style={{ background: ink(part.id) }} aria-hidden="true" />
          <span className="ig-legend-label">{part.label}</span>
          <span className="ig-legend-value">{part.percent}%</span>
        </li>
      ))}
    </ul>
  );

  let chart: ReactNode = null;
  if (variant === "bar") {
    chart = (
      <div className="ig-split-bar">
        {parts.map((part) => <span key={part.id} style={{ flexGrow: part.share, background: ink(part.id) }} />)}
      </div>
    );
  } else if (variant === "waffle") {
    const cells = parts.flatMap((part) => Array.from({ length: part.percent }, () => part.id));
    chart = (
      <div className="ig-waffle">
        {cells.map((id, index) => <span key={index} style={{ background: ink(id) }} />)}
      </div>
    );
  } else if (variant === "ring") {
    const radius = 42;
    const circumference = 2 * Math.PI * radius;
    const starts = parts.map((_, index) => parts.slice(0, index).reduce((sum, part) => sum + part.share * circumference, 0));
    chart = (
      <svg className="ig-ring" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" className="ig-ring-track" strokeWidth="11" />
        {parts.map((part, index) => {
          const length = part.share * circumference;
          const gap = parts.length > 1 ? Math.min(1.6, length / 3) : 0;
          return (
            <circle key={part.id} cx="50" cy="50" r={radius} fill="none" stroke={ink(part.id)} strokeWidth="11"
              strokeDasharray={`${Math.max(0, length - gap)} ${circumference}`} strokeDashoffset={-starts[index]} transform="rotate(-90 50 50)" />
          );
        })}
      </svg>
    );
  } else if (variant === "circles") {
    // Areas follow the shares; neighbours overlap like two inks printed over each other.
    const largest = Math.max(...parts.map((part) => part.share));
    const diameters = parts.map((part) => 100 * Math.sqrt(part.share / largest));
    chart = (
      <div className="ig-circles">
        {parts.map((part, index) => (
          <figure key={part.id} style={{ "--d": diameters[index], "--ink": ink(part.id) } as CSSProperties}>
            <span className="ig-circle" />
            <figcaption>{part.percent}%</figcaption>
          </figure>
        ))}
      </div>
    );
  }

  return (
    <section className="ig-block ig-split" data-variant={variant}>
      <h3 className="ig-block-title">{title}</h3>
      {variant === "ledger" ? (
        <ul className="ig-ledger">
          {parts.map((part) => (
            <li key={part.id}>
              <i className="ig-swatch" style={{ background: ink(part.id) }} aria-hidden="true" />
              <span>{part.label}</span>
              <b className="ig-leader" aria-hidden="true" />
              <span className="ig-ledger-value">{part.percent}%</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="ig-split-body">
          {chart}
          {legend}
        </div>
      )}
    </section>
  );
}

/* ---------- Views over time ---------- */

type Point = [number, number];

/** A smooth line through the points that never overshoots them (monotone cubic). */
function monotone(points: Point[]) {
  if (points.length < 3) return points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const slopes = points.slice(1).map(([x, y], index) => (y - points[index][1]) / (x - points[index][0]));
  const tangents = points.map((_, index) => {
    if (index === 0) return slopes[0];
    if (index === points.length - 1) return slopes[slopes.length - 1];
    const [before, after] = [slopes[index - 1], slopes[index]];
    return before * after <= 0 ? 0 : (3 * before * after) / (Math.max(before, after) * 2 + Math.min(before, after));
  });
  let path = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let index = 0; index < points.length - 1; index++) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];
    const third = (x1 - x0) / 3;
    path += ` C${(x0 + third).toFixed(1)} ${(y0 + tangents[index] * third).toFixed(1)} ${(x1 - third).toFixed(1)} ${(y1 - tangents[index + 1] * third).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return path;
}

export type TrendVariant = "area" | "bars" | "ticks" | "halftone" | "glow";

export function Trend({ views, variant, mode, title, ink }: { views: Views; variant: TrendVariant; mode: Mode; title: ReactNode; ink: string }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  // Views per day in each point: the first and last months of a long period are often partial.
  const channels = views.channels
    .filter((channel) => channel.value > 0)
    .map((channel) => ({ ...channel, series: channel.series.map((value, index) => value / (views.days[index] || 1)) }));
  const count = views.labels.length;
  const totals = views.labels.map((_, index) => channels.reduce((sum, channel) => sum + (channel.series[index] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const top = 10;
  const y = (value: number) => height - (value / max) * (height - top);
  const color = (channel: (typeof channels)[number]) => CHANNEL_INKS[channel.id][mode];

  // Each channel's band sits on the ones before it, in the fixed channel order.
  const bands = channels.map((channel, band) => ({
    channel,
    lower: views.labels.map((_, index) => channels.slice(0, band).reduce((sum, below) => sum + (below.series[index] ?? 0), 0)),
    upper: views.labels.map((_, index) => channels.slice(0, band + 1).reduce((sum, below) => sum + (below.series[index] ?? 0), 0)),
  }));

  let marks: ReactNode = null;
  if (width > 0 && height > 0 && count > 1) {
    if (variant === "bars" || variant === "ticks") {
      const slot = width / count;
      const barWidth = variant === "bars" ? Math.max(2, slot * 0.72) : Math.max(2, Math.min(6, slot * 0.3));
      const radius = variant === "bars" ? Math.min(barWidth / 2, 10) : 0;
      marks = (
        <>
          <defs>
            {variant === "bars" ? totals.map((total, index) => (
              <clipPath key={index} id={`${id}-bar-${index}`}>
                <rect x={index * slot + (slot - barWidth) / 2} y={y(total)} width={barWidth} height={height - y(total) + radius} rx={radius} />
              </clipPath>
            )) : null}
          </defs>
          {totals.map((_, index) => (
            <g key={index} clipPath={variant === "bars" ? `url(#${id}-bar-${index})` : undefined}>
              {bands.map(({ channel, lower, upper }) => (
                <rect key={channel.id} x={index * slot + (slot - barWidth) / 2} y={y(upper[index])} width={barWidth}
                  height={Math.max(0, y(lower[index]) - y(upper[index]))} fill={color(channel)} />
              ))}
            </g>
          ))}
        </>
      );
    } else {
      const x = (index: number) => (index / (count - 1)) * width;
      const area = (lower: number[], upper: number[]) => {
        const upperLine = monotone(upper.map((value, index) => [x(index), y(value)]));
        const lowerLine = monotone(lower.map((value, index) => [x(index), y(value)] as Point).reverse()).replace(/^M/, "L");
        return `${upperLine} ${lowerLine} Z`;
      };
      const totalLine = monotone(totals.map((value, index) => [x(index), y(value)]));
      marks = (
        <>
          <defs>
            {bands.map(({ channel }) => (
              variant === "halftone" ? (
                <pattern key={channel.id} id={`${id}-${channel.id}`} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
                  <circle cx="4.5" cy="4.5" r="3.3" fill={color(channel)} />
                </pattern>
              ) : variant === "glow" ? (
                <linearGradient key={channel.id} id={`${id}-${channel.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={color(channel)} stopOpacity="0.85" />
                  <stop offset="1" stopColor={color(channel)} stopOpacity="0.12" />
                </linearGradient>
              ) : null
            ))}
            {variant === "glow" ? (
              <filter id={`${id}-glow`} x="-10%" y="-40%" width="120%" height="180%">
                <feGaussianBlur stdDeviation="7" result="blur" />
                <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            ) : null}
          </defs>
          {bands.map(({ channel, lower, upper }) => (
            <path key={channel.id} d={area(lower, upper)}
              fill={variant === "area" ? color(channel) : `url(#${id}-${channel.id})`}
              fillOpacity={variant === "area" ? 0.9 : 1} />
          ))}
          {variant === "halftone" ? <path d={totalLine} fill="none" stroke={ink} strokeWidth="3" transform="translate(3 2)" strokeLinejoin="round" /> : null}
          {variant === "area" ? <path d={totalLine} fill="none" stroke={ink} strokeWidth="2.5" strokeLinejoin="round" /> : null}
          {variant === "glow" ? <path d={totalLine} fill="none" stroke={ink} strokeWidth="3" filter={`url(#${id}-glow)`} strokeLinejoin="round" /> : null}
        </>
      );
    }
  }

  return (
    <section className="ig-block ig-trend" data-variant={variant}>
      <h3 className="ig-block-title">{title}</h3>
      <div ref={ref} className="ig-trend-plot">
        {marks ? <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">{marks}</svg> : null}
      </div>
      <div className="ig-axis">
        <span>{views.labels[0]}</span>
        <span>{views.labels[count - 1]}</span>
      </div>
    </section>
  );
}

/* ---------- Countries ---------- */

export function Countries({ countries, title }: { countries: InfographicData["countries"]; title: ReactNode }) {
  const largest = countries[0]?.share ?? 1;
  return (
    <section className="ig-block ig-countries">
      <h3 className="ig-block-title">{title}</h3>
      <ol>
        {countries.map((country) => (
          <li key={country.name}>
            <span className="ig-country-name">{country.name}</span>
            <span className="ig-country-bar"><span style={{ width: `${(country.share / largest) * 100}%` }} /></span>
            <span className="ig-country-value">{country.share < 0.01 ? "<1%" : `${Math.round(country.share * 100)}%`}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------- Texture ---------- */

let grain: string | null = null;

/**
 * A tile of paper grain, drawn once in the browser. A PNG survives export where an SVG filter may
 * not. Most of the tile is blank and only scattered specks carry tone, so exported PNGs compress
 * well: full noise on every pixel made a story image several megabytes.
 */
function grainUrl() {
  if (grain || typeof document === "undefined") return grain;
  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(size, size);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let index = 0; index < image.data.length; index += 4) {
    const speck = random() < 0.16;
    const tone = speck ? Math.round(random() * 3) * 48 + 40 : 255;
    image.data[index] = image.data[index + 1] = image.data[index + 2] = tone;
    image.data[index + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  grain = `url(${canvas.toDataURL("image/png")})`;
  return grain;
}

const noChange = () => () => {};

export function Grain({ className }: { className?: string }) {
  const url = useSyncExternalStore(noChange, grainUrl, () => null);
  return <div className={cn("ig-grain", className)} style={url ? { backgroundImage: url } : undefined} aria-hidden="true" />;
}

/* ---------- The canvas ---------- */

export interface CanvasSlots {
  head: ReactNode;
  hero: ReactNode;
  facts: ReactNode;
  blocks: ReactNode;
  message: ReactNode;
  foot: ReactNode;
  /** Background layers behind everything. */
  decor?: ReactNode;
}

/**
 * The image itself, at the exact pixel size of its format. Tall formats stack the parts; the wide
 * one puts the headline on the left and the figures on the right.
 */
export function Canvas({ look, format, mode, demo, blockCount, factCount, attributes, canvasRef, ...slots }: CanvasSlots & {
  look: LookId;
  format: FormatId;
  mode: Mode;
  demo: boolean;
  blockCount: number;
  factCount: number;
  /** `data-*` choices a look styles itself by, like the Custom look's typeface. */
  attributes?: Record<`data-${string}`, string>;
  canvasRef?: Ref<HTMLDivElement>;
}) {
  const { width, height } = FORMATS[format];
  return (
    <div ref={canvasRef} className={cn("ig", `ig-${look}`, infographicFonts)} data-format={format} data-mode={mode} data-hero={slots.hero ? "true" : "false"}
      data-blocks={blockCount} data-facts={factCount} {...attributes} style={{ width, height }}>
      {slots.decor}
      {format === "wide" ? (
        slots.hero ? (
          <>
            <div className="ig-col ig-col-a">{slots.head}{slots.hero}{slots.message}</div>
            <div className="ig-col ig-col-b">{slots.facts}{slots.blocks}</div>
            {slots.foot}
          </>
        ) : (
          // Without a main figure the figures take the right column and the panels sit under the title.
          <>
            <div className="ig-col ig-col-a">{slots.head}{slots.blocks}{slots.message}</div>
            <div className="ig-col ig-col-b">{slots.facts}</div>
            {slots.foot}
          </>
        )
      ) : (
        <>{slots.head}{slots.hero}{slots.facts}{slots.blocks}{slots.message}{slots.foot}</>
      )}
      {demo ? <div className="ig-demo" aria-hidden="true"><span>{msg("Demo data · not real numbers")}</span></div> : null}
    </div>
  );
}
