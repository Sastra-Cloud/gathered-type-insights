"use client";

import { uiLocale } from "@/i18n";
import NumberFlow from "@number-flow/react";
import { formatValue, type ValueFormat } from "@/lib/format";

const timing = { duration: 260, easing: "ease-out" };

export function PlateValue({ value, format = "number" }: { value: number; format?: ValueFormat }) {
  if (!Number.isFinite(value) || format === "duration") return formatValue(value, format);

  let options: Intl.NumberFormatOptions & { notation?: "standard" } = { maximumFractionDigits: 0 };
  if (format === "usd") options = { style: "currency", currency: "USD" };
  if (format === "position") options = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  if (format === "percent") options = { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 };

  return <NumberFlow value={format === "usd" ? value / 100 : value} locales={uiLocale}
    format={options} suffix={format === "hours" ? " h" : undefined}
    transformTiming={timing} spinTiming={timing} respectMotionPreference />;
}
