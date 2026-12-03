"use client";

import { msg, uiLocale } from "@/i18n";
import { useEffect, useState } from "react";

export function CollectedTime({ timestamp }: { timestamp: string }) {
  const [now, setNow] = useState<number>();

  useEffect(() => {
    const update = () => setNow(Date.now());
    const initial = setTimeout(update, 0);
    const interval = setInterval(update, 60_000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, []);

  if (now === undefined) return null;
  const minutes = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60_000));
  const formatter = new Intl.RelativeTimeFormat(uiLocale, { numeric: "always" });
  const relative = minutes < 1 ? "just now"
    : minutes < 60 ? formatter.format(-minutes, "minute")
    : minutes < 1440 ? formatter.format(-Math.floor(minutes / 60), "hour")
    : formatter.format(-Math.floor(minutes / 1440), "day");

  return <> · <time dateTime={timestamp}>{msg("Collected")}{" "}{relative}</time></>;
}
