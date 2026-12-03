import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { collectors } from "@/collectors";
import { errorMessage } from "@/collectors/http";
import type { Collector, Source } from "@/collectors/types";
import { db, pool } from "@/db/client";
import { collectionRuns } from "@/db/schema";
import { addDays, chunkRange, today, yesterday, type Day } from "@/lib/dates";
import { positiveInt } from "./settings";
import { storeCollected } from "./store";

export interface RunOptions {
  trigger: "schedule" | "manual" | "cli";
  /** Limit the run to these sources. */
  sources?: Source[];
  /**
   * Days to collect, ending yesterday. Without it: a first run backfills, later runs re-read the
   * recent days and reach back to any older day no successful run has covered yet.
   */
  days?: number;
  from?: Day;
  to?: Day;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  now?: Date;
}

export interface SourceResult {
  source: Source;
  status: "ok" | "partial" | "error" | "skipped";
  from?: Day;
  to?: Day;
  properties: number;
  rows: number;
  warnings: string[];
  error?: string;
}

const LOCK_KEY = 4_815_162_342;

export interface DayRange {
  from: Day;
  to: Day;
}

export interface PlanState {
  /** Ranges that earlier successful (`ok` or `partial`) runs of this source collected. */
  covered: DayRange[];
  lookbackDays: number;
  backfillDays: number;
  now: Date;
}

/** The oldest day in `from`..`to` that none of `covered` includes, or null when every day is covered. */
export function firstUncoveredDay(from: Day, to: Day, covered: DayRange[]): Day | null {
  let next = from;
  for (const range of [...covered].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    if (range.from > next) break;
    if (range.to >= next) next = addDays(range.to, 1);
    if (next > to) return null;
  }
  return next <= to ? next : null;
}

/**
 * The inclusive range to collect for one source, clamped to what its API still serves.
 *
 * A first run backfills. Later runs re-read the last `lookbackDays`, and also reach back to the
 * oldest day in the backfill window that no successful run has covered, so days lost to a failed
 * run, an outage or a newly configured source fill in on the next run without a manual backfill.
 */
export function planRange(
  collector: Pick<Collector, "maxHistoryDays">,
  options: Pick<RunOptions, "days" | "from" | "to">,
  state: PlanState,
): DayRange {
  const to = options.to ?? yesterday(state.now);
  const oldest = addDays(today(state.now), -collector.maxHistoryDays);
  const clamp = (day: Day): DayRange => ({ from: day < oldest ? oldest : day, to });

  if (options.from) return clamp(options.from);
  if (options.days) return clamp(addDays(to, -(Math.max(options.days, 1) - 1)));

  const window = clamp(addDays(to, -(state.backfillDays - 1)));
  if (state.covered.length === 0) return window;
  const recent = clamp(addDays(to, -(state.lookbackDays - 1)));
  const gap = firstUncoveredDay(window.from, to, state.covered);
  return gap && gap < recent.from ? { from: gap, to } : recent;
}

/** The day ranges that this source's successful runs collected, as far back as `since`. */
export async function coveredRanges(source: Source, since: Day): Promise<DayRange[]> {
  const rows = await db()
    .select({ from: collectionRuns.fromDay, to: collectionRuns.toDay })
    .from(collectionRuns)
    .where(
      and(
        eq(collectionRuns.source, source),
        inArray(collectionRuns.status, ["ok", "partial"]),
        isNotNull(collectionRuns.fromDay),
        isNotNull(collectionRuns.toDay),
        gte(collectionRuns.toDay, since),
      ),
    );
  return rows.flatMap((row) => (row.from && row.to ? [{ from: row.from, to: row.to }] : []));
}

async function collectSource(collector: Collector, options: RunOptions, env: Record<string, string | undefined>, now: Date): Promise<SourceResult> {
  const source = collector.source;
  if (!collector.configured(env)) return { source, status: "skipped", properties: 0, rows: 0, warnings: [] };

  const lookbackDays = positiveInt(env.COLLECT_LOOKBACK_DAYS, 10);
  const backfillDays = positiveInt(env.COLLECT_BACKFILL_DAYS, 400);
  const since = addDays(yesterday(now), -Math.max(backfillDays, collector.maxHistoryDays));
  const range = planRange(collector, options, { covered: await coveredRanges(source, since), lookbackDays, backfillDays, now });
  const [run] = await db()
    .insert(collectionRuns)
    .values({ source, status: "running", trigger: options.trigger, fromDay: range.from, toDay: range.to })
    .returning({ id: collectionRuns.id });

  const result: SourceResult = { source, status: "ok", ...range, properties: 0, rows: 0, warnings: [] };
  try {
    for (const chunk of chunkRange(range.from, range.to, collector.maxRangeDays)) {
      const collected = await collector.collect({ ...chunk, env, fetch: options.fetch ?? fetch, now });
      const stored = await storeCollected(collected);
      result.properties = Math.max(result.properties, stored.properties);
      result.rows += stored.rows;
      for (const warning of collected.warnings) if (!result.warnings.includes(warning)) result.warnings.push(warning);
    }
    if (result.warnings.length) result.status = "partial";
  } catch (error) {
    result.status = "error";
    result.error = errorMessage(error);
  }

  await db()
    .update(collectionRuns)
    .set({
      status: result.status,
      properties: result.properties,
      rows: result.rows,
      warnings: result.warnings.slice(0, 50),
      error: result.error ?? null,
      finishedAt: new Date(),
    })
    .where(eq(collectionRuns.id, run.id));
  return result;
}

/**
 * Collects every configured source, one after another. A Postgres advisory lock makes a second
 * concurrent run return immediately instead of doubling API calls.
 */
export async function runCollection(options: RunOptions): Promise<{ locked: boolean; results: SourceResult[] }> {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const client = await pool().connect();
  try {
    const lock = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [LOCK_KEY]);
    if (!lock.rows[0]?.locked) return { locked: true, results: [] };
    try {
      // A run that died mid-flight would otherwise show as running forever.
      await db()
        .update(collectionRuns)
        .set({ status: "error", error: "Interrupted before finishing", finishedAt: sql`now()` })
        .where(eq(collectionRuns.status, "running"));

      const results: SourceResult[] = [];
      for (const collector of collectors) {
        if (options.sources?.length && !options.sources.includes(collector.source)) continue;
        results.push(await collectSource(collector, options, env, now));
      }
      return { locked: false, results };
    } finally {
      await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}
