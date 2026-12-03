import { msg, uiLocale } from "@/i18n";
export type ValueFormat = "number" | "hours" | "duration" | "percent" | "position" | "usd";

const compact = new Intl.NumberFormat(uiLocale, { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" });
const compactUsd = new Intl.NumberFormat(uiLocale, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const isEnglish = uiLocale === "en" || uiLocale === "en-US";
const wholePercent = new Intl.NumberFormat(uiLocale, { style: "percent" });
const precisePercent = new Intl.NumberFormat(uiLocale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat(uiLocale, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
const full = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 0 });

/** 1,284 below ten thousand, 12.9K above. */
export function formatNumber(value: number) {
  if (!Number.isFinite(value)) return "–";
  return Math.abs(value) < 10_000 ? full.format(value) : compact.format(value);
}

/** "12 seconds a view" under a minute, "2.4 minutes a view" from there. */
export function perView(minutes: number, views: number) {
  const each = minutes / views;
  return each < 1 ? msg("{count} seconds a view", { count: full.format(Math.round(each * 60)) })
    : msg("{count} minutes a view", { count: isEnglish ? each.toFixed(1) : decimal.format(each) });
}

export function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return msg("{seconds}s", { seconds: full.format(0) });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return msg("{seconds}s", { seconds: full.format(Math.round(seconds)) });
  if (minutes < 60) return msg("{minutes}m {seconds}s", { minutes: full.format(minutes), seconds: full.format(Math.round(seconds % 60)) });
  return msg("{hours}h {minutes}m", { hours: Math.floor(minutes / 60).toLocaleString(uiLocale, { useGrouping: false }), minutes: full.format(minutes % 60) });
}

export function formatValue(value: number, format: ValueFormat = "number") {
  if (!Number.isFinite(value)) return "–";
  switch (format) {
    case "usd": {
      const dollars = value / 100;
      return (Math.abs(dollars) < 10_000 ? usd : compactUsd).format(dollars);
    }
    case "hours":
      return msg("{hours} h", { hours: formatNumber(value) });
    case "duration":
      return formatDuration(value);
    case "percent":
      return isEnglish ? `${(value * 100).toFixed(1)}%` : precisePercent.format(value);
    case "position":
      return isEnglish ? value.toFixed(1) : decimal.format(value);
    default:
      return formatNumber(value);
  }
}

export interface Delta {
  /** Fractional change against the previous period; null when there is nothing to compare with. */
  change: number | null;
  direction: "up" | "down" | "flat";
  text: string;
}

export function delta(current: number, previous: number | undefined): Delta {
  if (previous === undefined || !Number.isFinite(previous) || previous === 0) {
    return { change: null, direction: "flat", text: msg("Not enough history") };
  }
  const change = (current - previous) / Math.abs(previous);
  if (Math.abs(change) < 0.0005) return { change: 0, direction: "flat", text: wholePercent.format(0) };
  const absolute = Math.abs(change);
  const percent = absolute >= 10
    ? msg(">{percent}", { percent: wholePercent.format(9.99) })
    : isEnglish
      ? `${(absolute * 100).toFixed(absolute < 0.1 ? 1 : 0)}%`
      : (absolute < 0.1 ? precisePercent : wholePercent).format(absolute);
  return { change, direction: change > 0 ? "up" : "down", text: `${change > 0 ? "+" : "−"}${percent}` };
}

export function hostOf(url: string | null | undefined) {
  if (!url) return null;
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}
