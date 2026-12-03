import "server-only";
import type { Source } from "@/collectors/types";
import { pool } from "@/db/client";
import type { Day } from "@/lib/dates";

export interface PropertyRow {
  id: string;
  source: Source;
  name: string;
  url: string | null;
  brand: string | null;
  demo: boolean;
}

export async function listProperties(): Promise<PropertyRow[]> {
  const { rows } = await pool().query<PropertyRow>(
    "select id, source, name, url, brand, demo from properties order by source, name",
  );
  return rows;
}

/** Sum of each metric over the range, across the given properties. */
export async function totals(ids: string[], metrics: string[], from: Day, to: Day): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const { rows } = await pool().query<{ metric: string; value: number }>(
    `select metric, sum(value)::float8 as value from metrics_daily
     where property_id = any($1) and metric = any($2) and day between $3 and $4
     group by metric`,
    [ids, metrics, from, to],
  );
  return Object.fromEntries(rows.map((row) => [row.metric, row.value]));
}

/** Daily values of each metric, summed across the given properties. */
export async function dailySeries(ids: string[], metrics: string[], from: Day, to: Day): Promise<Map<string, Map<Day, number>>> {
  const result = new Map<string, Map<Day, number>>();
  if (!ids.length) return result;
  const { rows } = await pool().query<{ metric: string; day: Day; value: number }>(
    `select metric, day::text as day, sum(value)::float8 as value from metrics_daily
     where property_id = any($1) and metric = any($2) and day between $3 and $4
     group by metric, day`,
    [ids, metrics, from, to],
  );
  for (const row of rows) {
    if (!result.has(row.metric)) result.set(row.metric, new Map());
    result.get(row.metric)!.set(row.day, row.value);
  }
  return result;
}

/** Daily values of one metric for each property separately. */
export async function dailySeriesByProperty(ids: string[], metric: string, from: Day, to: Day): Promise<Map<string, Map<Day, number>>> {
  const result = new Map<string, Map<Day, number>>();
  if (!ids.length) return result;
  const { rows } = await pool().query<{ property_id: string; day: Day; value: number }>(
    `select property_id, day::text as day, value::float8 as value from metrics_daily
     where property_id = any($1) and metric = $2 and day between $3 and $4`,
    [ids, metric, from, to],
  );
  for (const row of rows) {
    if (!result.has(row.property_id)) result.set(row.property_id, new Map());
    result.get(row.property_id)!.set(row.day, row.value);
  }
  return result;
}

/**
 * Latest reading of running totals such as subscribers, as of a day. Each property contributes its
 * most recent value from the 45 days before, so a source that missed a day still counts.
 */
export async function snapshots(ids: string[], metrics: string[], asOf: Day | null): Promise<Record<string, number>> {
  if (!ids.length || !asOf) return {};
  const { rows } = await pool().query<{ metric: string; value: number }>(
    `select metric, sum(value)::float8 as value from (
       select distinct on (property_id, metric) metric, value from metrics_daily
       where property_id = any($1) and metric = any($2) and day <= $3 and day >= $3::date - 45
       order by property_id, metric, day desc
     ) latest group by metric`,
    [ids, metrics, asOf],
  );
  return Object.fromEntries(rows.map((row) => [row.metric, row.value]));
}

/** Sum of each metric over the range, for each property separately. */
export async function totalsByProperty(ids: string[], metrics: string[], from: Day, to: Day): Promise<Map<string, Record<string, number>>> {
  const result = new Map<string, Record<string, number>>();
  if (!ids.length) return result;
  const { rows } = await pool().query<{ property_id: string; metric: string; value: number }>(
    `select property_id, metric, sum(value)::float8 as value from metrics_daily
     where property_id = any($1) and metric = any($2) and day between $3 and $4
     group by property_id, metric`,
    [ids, metrics, from, to],
  );
  for (const row of rows) result.set(row.property_id, { ...result.get(row.property_id), [row.metric]: row.value });
  return result;
}

/** Like `snapshots`, for each property separately. */
export async function snapshotsByProperty(ids: string[], metrics: string[], asOf: Day | null): Promise<Map<string, Record<string, number>>> {
  const result = new Map<string, Record<string, number>>();
  if (!ids.length || !asOf) return result;
  const { rows } = await pool().query<{ property_id: string; metric: string; value: number }>(
    `select distinct on (property_id, metric) property_id, metric, value::float8 as value from metrics_daily
     where property_id = any($1) and metric = any($2) and day <= $3 and day >= $3::date - 45
     order by property_id, metric, day desc`,
    [ids, metrics, asOf],
  );
  for (const row of rows) result.set(row.property_id, { ...result.get(row.property_id), [row.metric]: row.value });
  return result;
}

/** Like `firstDays`, for each property separately. */
export async function firstDaysByProperty(ids: string[], metrics: string[]): Promise<Map<string, Record<string, Day>>> {
  const result = new Map<string, Record<string, Day>>();
  if (!ids.length) return result;
  const { rows } = await pool().query<{ property_id: string; metric: string; day: Day }>(
    `select property_id, metric, min(day)::text as day from metrics_daily
     where property_id = any($1) and metric = any($2) group by property_id, metric`,
    [ids, metrics],
  );
  for (const row of rows) result.set(row.property_id, { ...result.get(row.property_id), [row.metric]: row.day });
  return result;
}

/** How many keys of one breakdown each property has in the range: the posts each Page published. */
export async function keyCounts(ids: string[], dimension: string, metric: string, from: Day, to: Day): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { rows } = await pool().query<{ property_id: string; count: number }>(
    `select property_id, count(distinct key)::int as count from breakdowns_daily
     where property_id = any($1) and dimension = $2 and metric = $3 and day between $4 and $5
     group by property_id`,
    [ids, dimension, metric, from, to],
  );
  return new Map(rows.map((row) => [row.property_id, row.count]));
}

/** Sum of each metric of one breakdown over the range, across every key and property. */
export async function breakdownTotals(ids: string[], dimension: string, metrics: string[], from: Day, to: Day): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const { rows } = await pool().query<{ metric: string; value: number }>(
    `select metric, sum(value)::float8 as value from breakdowns_daily
     where property_id = any($1) and dimension = $2 and metric = any($3) and day between $4 and $5
     group by metric`,
    [ids, dimension, metrics, from, to],
  );
  return Object.fromEntries(rows.map((row) => [row.metric, row.value]));
}

export interface BreakdownEntry {
  propertyId: string;
  key: string;
  label: string | null;
  /** The first day the key has a value in the range: a post's publishing day. */
  day: Day;
  /** Each requested metric the key has; a metric collected only later is absent. */
  values: Record<string, number>;
}

/** The top keys of one breakdown by `rankBy`, each with its other metrics: a post with its views and reactions. */
export async function topEntries(ids: string[], dimension: string, rankBy: string, metrics: string[], from: Day, to: Day, limit = 10): Promise<BreakdownEntry[]> {
  if (!ids.length) return [];
  const { rows } = await pool().query<{ property_id: string; key: string; label: string | null; day: Day; metric: string; value: number; rank: number }>(
    `with ranked as (
       select property_id, key, row_number() over (order by sum(value) desc, key) as rank from breakdowns_daily
       where property_id = any($1) and dimension = $2 and metric = $3 and day between $5 and $6
       group by property_id, key order by sum(value) desc, key limit $7
     )
     select b.property_id, b.key, max(b.label) as label, min(b.day)::text as day, b.metric, sum(b.value)::float8 as value, min(r.rank) as rank
     from breakdowns_daily b join ranked r on r.property_id = b.property_id and r.key = b.key
     where b.dimension = $2 and b.metric = any($4) and b.day between $5 and $6
     group by b.property_id, b.key, b.metric
     order by rank`,
    [ids, dimension, rankBy, [...new Set([rankBy, ...metrics])], from, to, limit],
  );
  const entries = new Map<string, BreakdownEntry>();
  for (const row of rows) {
    const id = `${row.property_id}\u0000${row.key}`;
    const entry = entries.get(id) ?? { propertyId: row.property_id, key: row.key, label: null, day: row.day, values: {} };
    entry.label ??= row.label;
    if (row.day < entry.day) entry.day = row.day;
    entry.values[row.metric] = row.value;
    entries.set(id, entry);
  }
  return [...entries.values()];
}

/**
 * Each key's value on the latest day collected on or before `asOf` (within 45 days), per property,
 * added up across properties: followers by country, where every day holds the full count.
 */
export async function latestBreakdown(ids: string[], dimension: string, metric: string, asOf: Day): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { rows } = await pool().query<{ key: string; value: number }>(
    `with latest as (
       select property_id, max(day) as day from breakdowns_daily
       where property_id = any($1) and dimension = $2 and metric = $3 and day <= $4 and day >= $4::date - 45
       group by property_id
     )
     select b.key, sum(b.value)::float8 as value from breakdowns_daily b
     join latest l on l.property_id = b.property_id and l.day = b.day
     where b.dimension = $2 and b.metric = $3
     group by b.key`,
    [ids, dimension, metric, asOf],
  );
  return new Map(rows.map((row) => [row.key, row.value]));
}

/** The first day a breakdown has any value, so a period before it isn't compared. */
export async function firstBreakdownDay(ids: string[], dimension: string, metric: string): Promise<Day | undefined> {
  if (!ids.length) return undefined;
  const { rows } = await pool().query<{ day: Day | null }>(
    `select min(day)::text as day from breakdowns_daily where property_id = any($1) and dimension = $2 and metric = $3`,
    [ids, dimension, metric],
  );
  return rows[0]?.day ?? undefined;
}

export interface TopRow {
  key: string;
  label: string | null;
  value: number;
}

export async function top(ids: string[], dimension: string, metric: string, from: Day, to: Day, limit = 8): Promise<TopRow[]> {
  if (!ids.length) return [];
  const { rows } = await pool().query<TopRow>(
    `select key, max(label) as label, sum(value)::float8 as value from breakdowns_daily
     where property_id = any($1) and dimension = $2 and metric = $3 and day between $4 and $5
     group by key having sum(value) > 0 order by value desc, key limit $6`,
    [ids, dimension, metric, from, to, limit],
  );
  return rows;
}

/** Each key's daily readings of running totals, such as a book's lifetime views. */
export async function breakdownReadings(ids: string[], dimension: string, metrics: string[], from: Day, to: Day) {
  const result = new Map<string, Map<string, { label: string | null; readings: Map<Day, number> }>>();
  if (!ids.length) return result;
  const { rows } = await pool().query<{ metric: string; key: string; label: string | null; day: Day; value: number }>(
    `select metric, key, max(label) as label, day::text as day, sum(value)::float8 as value from breakdowns_daily
     where property_id = any($1) and dimension = $2 and metric = any($3) and day between $4 and $5
     group by metric, key, day`,
    [ids, dimension, metrics, from, to],
  );
  for (const row of rows) {
    if (!result.has(row.metric)) result.set(row.metric, new Map());
    const byKey = result.get(row.metric)!;
    if (!byKey.has(row.key)) byKey.set(row.key, { label: row.label, readings: new Map() });
    const entry = byKey.get(row.key)!;
    entry.label ??= row.label;
    entry.readings.set(row.day, row.value);
  }
  return result;
}

/**
 * Like `top`, for unique counts such as installs per day, which cannot be summed across days.
 * Each value is its average over the days in the range that have any data for the measure.
 */
export async function topDailyAverage(ids: string[], dimension: string, metric: string, from: Day, to: Day, limit = 8): Promise<TopRow[]> {
  if (!ids.length) return [];
  const { rows } = await pool().query<TopRow>(
    `with scope as (
       select key, label, day, value from breakdowns_daily
       where property_id = any($1) and dimension = $2 and metric = $3 and day between $4 and $5
     ), days as (select greatest(count(distinct day), 1)::float8 as n from scope)
     select key, max(label) as label, (sum(value) / (select n from days))::float8 as value
     from scope group by key having sum(value) > 0 order by value desc, key limit $6`,
    [ids, dimension, metric, from, to, limit],
  );
  return rows;
}

export interface RunRow {
  source: Source;
  status: string;
  trigger: string;
  from_day: Day | null;
  to_day: Day | null;
  properties: number;
  rows: number;
  warnings: string[];
  error: string | null;
  started_at: Date;
  finished_at: Date | null;
}

/** The most recent run of each source. */
export async function latestRuns(): Promise<RunRow[]> {
  const { rows } = await pool().query<RunRow>(
    `select distinct on (source) source, status, trigger, from_day::text, to_day::text, properties, rows, warnings, error, started_at, finished_at
     from collection_runs order by source, started_at desc`,
  );
  return rows;
}

export async function dataCoverage(): Promise<Array<{ source: Source; first_day: Day; last_day: Day }>> {
  const { rows } = await pool().query<{ source: Source; first_day: Day; last_day: Day }>(
    `select p.source, min(m.day)::text as first_day, max(m.day)::text as last_day
     from metrics_daily m join properties p on p.id = m.property_id group by p.source`,
  );
  return rows;
}

/** The first day each metric has any data, so a comparison is only made against a fully covered period. */
export async function firstDays(ids: string[], metrics: string[]): Promise<Record<string, Day>> {
  if (!ids.length) return {};
  const { rows } = await pool().query<{ metric: string; day: Day }>(
    `select metric, min(day)::text as day from metrics_daily
     where property_id = any($1) and metric = any($2) group by metric`,
    [ids, metrics],
  );
  return Object.fromEntries(rows.map((row) => [row.metric, row.day]));
}

/** The first day these sources (or any source) have data for, which "All time" starts from. */
export async function earliestDay(sources?: Source[]): Promise<Day | null> {
  const { rows } = sources?.length
    ? await pool().query<{ day: Day | null }>(
        `select min(m.day)::text as day from metrics_daily m join properties p on p.id = m.property_id where p.source = any($1)`,
        [sources],
      )
    : await pool().query<{ day: Day | null }>("select min(day)::text as day from metrics_daily");
  return rows[0]?.day ?? null;
}

export async function latestCollection(): Promise<Date | null> {
  const { rows } = await pool().query<{ finished_at: Date | null }>(
    "select max(finished_at) as finished_at from collection_runs",
  );
  return rows[0].finished_at;
}
