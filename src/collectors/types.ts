import type { Day } from "@/lib/dates";

export const SOURCES = ["ga4", "search_console", "youtube", "facebook", "cloudflare", "reader_app", "book_shop", "ccr_downloads", "landing_downloads"] as const;
export type Source = (typeof SOURCES)[number];

export interface PropertyInput {
  source: Source;
  externalId: string;
  name: string;
  url?: string | null;
  meta?: Record<string, unknown>;
}

export interface MetricRow {
  source: Source;
  externalId: string;
  metric: string;
  day: Day;
  value: number;
}

export interface BreakdownRow extends MetricRow {
  dimension: string;
  key: string;
  label?: string | null;
}

export interface Collected {
  properties: PropertyInput[];
  metrics: MetricRow[];
  breakdowns: BreakdownRow[];
  /** Problems that lost some data without failing the whole source. */
  warnings: string[];
}

export interface CollectContext {
  from: Day;
  to: Day;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  now: Date;
}

export interface Collector {
  source: Source;
  label: string;
  /** Environment variables that switch this source on. */
  requires: string[];
  configured(env: Record<string, string | undefined>): boolean;
  /** Oldest day the API will still serve, counted back from today. */
  maxHistoryDays: number;
  /** Largest inclusive range the collector accepts in one call. */
  maxRangeDays: number;
  collect(context: CollectContext): Promise<Collected>;
}

export function emptyCollected(): Collected {
  return { properties: [], metrics: [], breakdowns: [], warnings: [] };
}

export function propertyId(source: Source, externalId: string) {
  return `${source}:${externalId}`;
}
