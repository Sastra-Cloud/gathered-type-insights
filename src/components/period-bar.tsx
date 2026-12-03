"use client";

import { msg, uiLocale } from "@/i18n";
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/react/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useFilterTransition } from "@/components/filter-transition";
import { DEFAULT_RANGE, MORE_RANGES, QUICK_RANGES, formatDay, resolveRange, type PresetId, type RangeId } from "@/data/range";


const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const isQuick = (id: string) => QUICK_RANGES.some((preset) => preset.id === id);

/** "Oct 1–10", "Oct 28 – Nov 3", "Dec 30, 2025 – Jan 4": short enough for the bar on a phone. */
function shortRange(from: string, to: string) {
  if (uiLocale !== "en") {
    const date = (day: string) => new Date(day + "T00:00:00Z");
    const fmt = new Intl.DateTimeFormat(uiLocale, {
      month: "short", day: "numeric", year: from.slice(0, 4) !== to.slice(0, 4) ? "numeric" : undefined, timeZone: "UTC",
    });
    return fmt.formatRange(date(from), date(to));
  }
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (from === to) return `${MONTHS[fm - 1]} ${fd}`;
  if (fy !== ty) return `${MONTHS[fm - 1]} ${fd}, ${fy} – ${MONTHS[tm - 1]} ${td}`;
  if (fm === tm) return `${MONTHS[fm - 1]} ${fd}–${td}`;
  return `${MONTHS[fm - 1]} ${fd} – ${MONTHS[tm - 1]} ${td}`;
}

/** The month before `day`'s, so a two-month calendar ends on the latest day. */
function previousMonth(day: string) {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

const wideQuery = "(min-width: 40rem)";
function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(wideQuery);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(wideQuery).matches,
    () => true,
  );
}

export interface PeriodBarProps {
  /** The active range. `from` and `to` are needed for a custom range. */
  value: RangeId;
  from?: string;
  to?: string;
  /** The last day that can be chosen (yesterday: today is not collected yet). */
  latest: string;
  /** Adds the theme's range-control class, so the bar takes the theme's look. */
  className?: string;
  /**
   * Called before navigating. Return true when the page shows the range itself (the Overview
   * switches between ranges it already loaded); the bar then leaves the URL to the page.
   */
  onSelect?: (id: PresetId) => boolean | void;
}

/**
 * The period picker on every dashboard page: the four rolling windows one click each, and "More"
 * for calendar periods, all time and a custom range. The choice lives in the URL, so a view can be
 * bookmarked and shared.
 */
export function PeriodBar({ value, from, to, latest, className, onSelect }: PeriodBarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useFilterTransition();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const wide = useWide();
  const custom = value === "custom" && from && to;
  const more = !isQuick(value);

  const navigate = (values: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [name, v] of Object.entries(values)) {
      if (v === null || (name === "range" && v === DEFAULT_RANGE)) next.delete(name);
      else next.set(name, v);
    }
    const query = next.toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  };

  const choose = (id: PresetId) => {
    setOpen(false);
    if (id === value) return;
    if (onSelect?.(id)) return;
    navigate({ range: id, from: null, to: null });
  };

  // What each menu entry covers, worked out the same way the server will.
  const hints = useMemo(() => {
    const now = new Date(`${latest}T12:00:00Z`);
    now.setUTCDate(now.getUTCDate() + 1);
    return Object.fromEntries(
      MORE_RANGES.map((preset) => {
        if (preset.id === "all") return [preset.id, "Since the first day of data"];
        const range = resolveRange(preset.id, { now });
        return [preset.id, preset.id === "lm" || preset.id === "ly" ? range.during.replace(/^In /, "") : `${formatDay(range.from)} – ${formatDay(range.to)}`];
      }),
    ) as Record<string, string>;
  }, [latest]);

  const moreLabel = custom ? shortRange(from, to) : (MORE_RANGES.find((preset) => preset.id === value)?.label ?? "More");

  return (
    <div role="group" aria-label={msg("Period")} data-slot="period-bar" data-pending={pending || undefined} className={className ? `period-bar ${className}` : "period-bar"}>
      {QUICK_RANGES.map((preset) => (
        <button key={preset.id} type="button" aria-pressed={value === preset.id} onClick={() => choose(preset.id)}>
          {preset.label}
        </button>
      ))}
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setPicking(value === "custom");
        }}
      >
        <PopoverTrigger
          type="button"
          data-slot="period-more"
          data-selected={more || undefined}
          aria-label={more ? msg("More periods, showing {period}", { period: custom ? msg("{first} to {last}", { first: formatDay(from, true), last: formatDay(to, true) }) : moreLabel }) : msg("More periods")}
        >
          <span>{moreLabel}</span>
          <ChevronDown aria-hidden="true" className="period-bar-chevron" />
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="period-menu" data-picking={picking || undefined}>
          {picking ? (
            <Calendar
              locale={uiLocale}
              mode="range"
              months={wide ? 2 : 1}
              pageBy="page"
              monthFormat="short"
              max={latest}
              defaultMonth={custom ? from.slice(0, 7) : wide ? previousMonth(latest) : latest.slice(0, 7)}
              defaultValue={custom ? [from, to] : undefined}
              onValueChange={(next) => {
                if (Array.isArray(next) && next[0] && next[1]) {
                  setOpen(false);
                  navigate({ range: "custom", from: next[0], to: next[1] });
                }
              }}
              className="period-calendar"
            >
              <div className="period-calendar-header">
                <button type="button" className="period-menu-back" onClick={() => setPicking(false)}>
                  <ChevronLeft aria-hidden="true" />{msg("Periods")}</button>
                <div className="period-calendar-steps">
                  <CalendarPrevious aria-label={msg("Previous month")}>
                    <ChevronLeft aria-hidden="true" />
                  </CalendarPrevious>
                  <CalendarHeading />
                  <CalendarNext aria-label={msg("Next month")}>
                    <ChevronRight aria-hidden="true" />
                  </CalendarNext>
                </div>
              </div>
              <div className="period-calendar-months">
                {(wide ? [0, 1] : [0]).map((offset) => (
                  <CalendarGrid key={offset} offset={offset}>
                    <CalendarWeekdays>{(index) => <CalendarWeekday index={index} />}</CalendarWeekdays>
                    <CalendarWeeks>{(cell) => <CalendarDay value={cell.date} />}</CalendarWeeks>
                  </CalendarGrid>
                ))}
              </div>
              <p className="period-menu-note">{msg("Pick the first day, then the last. It is compared with the same number of days before it.")}</p>
            </Calendar>
          ) : (
            <div role="group" aria-label={msg("More periods")} className="period-menu-list">
              {MORE_RANGES.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={value === preset.id}
                  className="period-menu-item"
                  onClick={() => choose(preset.id)}
                >
                  <span className="period-menu-label">{preset.label}</span>
                  <span className="period-menu-hint">{hints[preset.id]}</span>
                  <Check aria-hidden="true" className="period-menu-check" />
                </button>
              ))}
              <div role="separator" className="period-menu-separator" />
              <button type="button" aria-pressed={value === "custom"} className="period-menu-item" onClick={() => setPicking(true)}>
                <span className="period-menu-label">{msg("Custom range")}</span>
                <span className="period-menu-hint">{custom ? `${formatDay(from)} – ${formatDay(to, true)}` : msg("Choose dates on a calendar")}</span>
                <ChevronRight aria-hidden="true" className="period-menu-check" />
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
