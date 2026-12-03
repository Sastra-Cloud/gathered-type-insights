"use client";

import { msg, uiLocale } from "@/i18n";
import { useId, useState, type CSSProperties, type MouseEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { TrendCardProps } from "@/components/charts/trend-card";
import { chartTicks } from "@/lib/chart-ticks";
import { formatValue } from "@/lib/format";

const number = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 3 });
const dollars = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD" });

export function Trend({ title, description, kind, series, data, format = "number", previousKey }: TrendCardProps & { previousKey?: string }) {
  const [table, setTable] = useState(false);
  const [point, setPoint] = useState<number | null>(null);
  const reduced = useReducedMotion();
  const heading = useId();
  const count = data.length;
  const active = point === null || !count ? null : Math.min(point, count - 1);
  const values = data.map(row => series.map(entry => Number(row[entry.key] ?? 0)));
  const bounds = kind === "bars"
    ? values.flatMap(row => [row.reduce((sum, value) => sum + Math.min(0, value), 0), row.reduce((sum, value) => sum + Math.max(0, value), 0)])
    : values.flat();
  const ticks = chartTicks(Math.min(0, ...bounds), Math.max(0, ...bounds));
  const bottom = ticks[0];
  const top = ticks[ticks.length - 1];
  const y = (value: number) => 240 * (top - value) / (top - bottom);
  const x = (index: number) => kind === "bars" ? 1000 * (index + .5) / count : count === 1 ? 500 : 1000 * index / (count - 1);
  const exact = (value: number) => format === "usd" ? dollars.format(value / 100) : format === "number" ? number.format(value) : formatValue(value, format);
  const transition = { duration: reduced ? 0 : .24, ease: [.32, .72, 0, 1] as const };
  const timeline = [...new Set([0, Math.floor((count - 1) / 2), count - 1])];
  const barWidth = Math.min(30, 650 / count);

  function selectPoint(event: MouseEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    setPoint(kind === "bars" ? Math.min(count - 1, Math.floor(fraction * count)) : Math.round(fraction * (count - 1)));
  }

  function path(seriesIndex: number) {
    // Sample a fixed number of points so the paths can interpolate when the bucket count changes.
    return Array.from({ length: 181 }, (_, i) => {
      const position = i / 180 * (count - 1);
      const left = Math.floor(position);
      const value = values[left][seriesIndex];
      const next = values[left + 1]?.[seriesIndex] ?? value;
      return `${i ? "L" : "M"} ${i / 180 * 1000} ${y(value + (next - value) * (position - left))}`;
    }).join(" ");
  }

  return <section className="ov-strip-trend strip-trend" aria-labelledby={heading}>
    <div className="ov-strip-trendHead">
      <div><h2 id={heading}>{title}</h2>{description && <p>{description}</p>}</div>
      <div className="ov-strip-switch" role="group" aria-label={msg("Trend display")}>
        <button aria-pressed={!table} onClick={() => { setPoint(null); setTable(false); }}>{msg("Chart")}</button>
        <button aria-pressed={table} onClick={() => { setPoint(null); setTable(true); }}>{msg("Table")}</button>
      </div>
    </div>
    {!count ? <p className="ov-strip-measure py-8">{msg("No data in this period.")}</p> : table
      ? <div className="ov-strip-tableWrap"><table>
          <thead><tr><th scope="col">{msg("Period")}</th>{series.map(entry => <th key={entry.key} scope="col">{entry.label}</th>)}</tr></thead>
          <tbody>{data.map((row, index) => <tr key={index}>
            <th scope="row">{row.label}</th>
            {series.map((entry, i) => <td key={entry.key}>{exact(values[index][i])}</td>)}
          </tr>)}</tbody>
        </table></div>
      : <>
        <div className="ov-strip-graph" data-format={format}>
          <div className="ov-strip-axis">{ticks.map(tick => <span key={tick} style={{ top: `${y(tick) / 2.4}%` }}>{formatValue(tick, format)}</span>)}</div>
          <div className="ov-strip-plot" tabIndex={0} role="group" aria-label={msg("Trend chart. Use left and right arrow keys to read values.")}
            onFocus={() => setPoint(0)} onBlur={() => setPoint(null)}
            onPointerLeave={() => setPoint(null)} onPointerMove={event => { if (event.pointerType !== "touch") selectPoint(event); }}
            onClick={selectPoint}
            onKeyDown={event => {
              if (event.key === "Escape") setPoint(null);
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const direction = event.key === "ArrowLeft" ? -1 : 1;
                setPoint(Math.min(count - 1, Math.max(0, (active ?? 0) + direction)));
              }
            }}>
            <svg viewBox="0 0 1000 240" preserveAspectRatio="none" aria-hidden="true">
              {ticks.map(tick => <line key={tick} x2="1000" y1={y(tick)} y2={y(tick)} className="ov-strip-gridline" />)}
              {kind === "bars" ? values.map((row, index) => {
                let positive = 0;
                let negative = 0;
                return <g key={index}>{row.map((value, i) => {
                  const base = value < 0 ? negative : positive;
                  if (value < 0) negative += value;
                  else positive += value;
                  return <motion.rect key={series[i].key} fill={series[i].color} initial={false}
                    animate={{ x: x(index) - barWidth / 2, y: y(Math.max(base, base + value)), width: barWidth, height: Math.abs(y(base) - y(base + value)) }} transition={transition} />;
                })}</g>;
              }) : series.map((entry, i) => {
                const line = path(i);
                const previous = entry.key === previousKey;
                return <g key={entry.key} style={{ "--hue": entry.color } as CSSProperties}>
                  {kind === "area" && !previous && <motion.path className="ov-strip-area" initial={false} animate={{ d: `${line} L 1000 ${y(0)} L 0 ${y(0)} Z` }} transition={transition} />}
                  <motion.path className={previous ? "ov-strip-ghost" : "ov-strip-line"} initial={false}
                    animate={{ d: line, opacity: previous ? .55 : 1 }} transition={transition} />
                </g>;
              })}
            </svg>
            {active !== null && <div className="ov-strip-cursor" style={{ left: `${x(active) / 10}%` }}>
              {kind !== "bars" && series.map((entry, i) => <span key={entry.key} className="ov-strip-marker"
                style={{ "--hue": entry.color, top: `${y(values[active][i]) / 2.4}%` } as CSSProperties} />)}
              <div className="ov-strip-tooltip strip-tooltip" data-side={x(active) > 500 ? "left" : "right"} role="status">
                <strong>{data[active].label}</strong>
                {series.map((entry, i) => <div key={entry.key}><span><i style={{ background: entry.color }} />{entry.label}</span><b>{exact(values[active][i])}</b></div>)}
              </div>
            </div>}
            <div className="ov-strip-timeline">{timeline.map(i => <span key={i}>{data[i].label}</span>)}</div>
          </div>
        </div>
        <div className="ov-strip-legend strip-legend" aria-label={msg("Legend")}>
          {series.map(entry => <span key={entry.key}><i data-previous={entry.key === previousKey} style={{ borderColor: entry.color }} />{entry.label}</span>)}
          {previousKey && !series.some(entry => entry.key === previousKey) && <span>{msg("Not enough history to compare")}</span>}
        </div>
      </>}
  </section>;
}
