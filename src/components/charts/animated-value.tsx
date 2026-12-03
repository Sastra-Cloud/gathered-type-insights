"use client";

import { uiLocale } from "@/i18n";
import NumberFlow from "@number-flow/react";
import { formatValue, type ValueFormat } from "@/lib/format";

const timing = { duration: 380, easing: "ease-out" };

export function AnimatedValue({ value, format = "number" }: { value: number; format?: ValueFormat }) {
  if (!Number.isFinite(value) || format === "duration") return formatValue(value, format);
  const scaled = format === "usd" ? value / 100 : value;
  const compact = Math.abs(scaled) >= 10_000;
  let options: Intl.NumberFormatOptions & { notation?: "standard" | "compact" } = compact
    ? { notation: "compact", maximumFractionDigits: 1 }
    : { maximumFractionDigits: 0 };
  if (format === "usd") {
    options = compact
      ? { ...options, style: "currency", currency: "USD" }
      : { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" };
  }
  if (format === "position" || format === "percent") {
    options = { style: format === "percent" ? "percent" : "decimal", minimumFractionDigits: 1, maximumFractionDigits: 1 };
  }
  return (
    <NumberFlow
      className="tabular-nums"
      value={scaled}
      locales={uiLocale}
      format={options}
      suffix={format === "hours" ? " h" : undefined}
      transformTiming={timing}
      spinTiming={timing}
      opacityTiming={{ duration: 180, easing: "ease-out" }}
      respectMotionPreference
    />
  );
}
