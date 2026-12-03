"use client";

import { msg, uiLocale } from "@/i18n";
import { useEffect, useState } from "react";

/** Collections run once a day, so data older than this means a run was missed. */
const STALE_HOURS = 36;

/**
 * How fresh the numbers are: "Updated 3 hours ago", or a warning once a daily collection has been
 * missed. It renders after mounting, so the time is the reader's and the server's markup matches.
 */
export function Freshness({ collectedAt, className }: { collectedAt: string | null; className?: string }) {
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

  if (!collectedAt) return <span className={className} data-state="stale">{msg("Nothing collected yet")}</span>;
  if (now === undefined) return null;
  const minutes = Math.max(0, Math.floor((now - Date.parse(collectedAt)) / 60_000));
  const relative = new Intl.RelativeTimeFormat(uiLocale, { numeric: "always" });
  const ago = minutes < 1 ? msg("just now")
    : minutes < 60 ? relative.format(-minutes, "minute")
    : minutes < 1440 ? relative.format(-Math.floor(minutes / 60), "hour")
    : relative.format(-Math.floor(minutes / 1440), "day");
  const stale = minutes > STALE_HOURS * 60;
  return (
    <span className={className} data-state={stale ? "stale" : "fresh"} title={new Date(collectedAt).toLocaleString(uiLocale, { dateStyle: "medium", timeStyle: "short" })}>
      <time dateTime={collectedAt}>{stale ? msg("Last updated {ago}", { ago }) : msg("Updated {ago}", { ago })}</time>
    </span>
  );
}
