import type { Collector } from "@/collectors/types";

export function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Days a backfill reads, ending yesterday: COLLECT_BACKFILL_DAYS (400) or as far as the source's API still serves. */
export function backfillDays(collector: Pick<Collector, "maxHistoryDays">, env: Record<string, string | undefined> = process.env) {
  return Math.min(positiveInt(env.COLLECT_BACKFILL_DAYS, 400), collector.maxHistoryDays);
}
