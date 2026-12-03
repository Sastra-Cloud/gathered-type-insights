import { and, eq, inArray, sql } from "drizzle-orm";
import { EBOOK_DOWNLOADS } from "@/collectors/ebook-downloads";
import { brandFor } from "@/config/brands";
import { propertyId, type Collected } from "@/collectors/types";
import { db } from "@/db/client";
import { breakdownsDaily, metricsDaily, properties } from "@/db/schema";

const BATCH = 1000;

function batches<T>(rows: T[]) {
  const result: T[][] = [];
  for (let index = 0; index < rows.length; index += BATCH) result.push(rows.slice(index, index + BATCH));
  return result;
}

/** Keeps the last value when a collector reports the same row twice, which Postgres rejects in one upsert. */
function dedupe<T>(rows: T[], key: (row: T) => string) {
  return [...new Map(rows.map((row) => [key(row), row])).values()];
}

/** Upserts everything one collector returned. Re-collecting a day replaces its values. */
export async function storeCollected(collected: Collected, options: { demo?: boolean } = {}) {
  const database = db();
  const propertyRows = dedupe(collected.properties, (property) => propertyId(property.source, property.externalId));
  const known = new Set(propertyRows.map((property) => propertyId(property.source, property.externalId)));

  for (const property of propertyRows) {
    const row = {
      id: propertyId(property.source, property.externalId),
      source: property.source,
      externalId: property.externalId,
      name: property.name,
      url: property.url ?? null,
      brand: brandFor(property.name, property.url),
      demo: options.demo ?? false,
      meta: property.meta ?? {},
    };
    await database
      .insert(properties)
      .values(row)
      .onConflictDoUpdate({
        target: properties.id,
        set: { name: row.name, url: row.url, brand: row.brand, demo: row.demo, meta: row.meta, updatedAt: new Date() },
      });
  }

  const metricRows = dedupe(
    collected.metrics
      .map((row) => ({ propertyId: propertyId(row.source, row.externalId), metric: row.metric, day: row.day, value: row.value }))
      .filter((row) => known.has(row.propertyId) && Number.isFinite(row.value)),
    (row) => `${row.propertyId}|${row.metric}|${row.day}`,
  );
  for (const batch of batches(metricRows.filter((row) => row.metric !== EBOOK_DOWNLOADS))) {
    await database
      .insert(metricsDaily)
      .values(batch)
      .onConflictDoUpdate({
        target: [metricsDaily.propertyId, metricsDaily.metric, metricsDaily.day],
        set: { value: sql`excluded.value` },
      });
  }

  const breakdownRows = dedupe(
    collected.breakdowns
      .map((row) => ({
        propertyId: propertyId(row.source, row.externalId),
        dimension: row.dimension,
        metric: row.metric,
        day: row.day,
        key: row.key,
        label: row.label ?? null,
        value: row.value,
      }))
      .filter((row) => known.has(row.propertyId) && Number.isFinite(row.value)),
    (row) => `${row.propertyId}|${row.dimension}|${row.metric}|${row.day}|${row.key}`,
  );
  for (const batch of batches(breakdownRows.filter((row) => row.metric !== EBOOK_DOWNLOADS))) {
    await database
      .insert(breakdownsDaily)
      .values(batch)
      .onConflictDoUpdate({
        target: [breakdownsDaily.propertyId, breakdownsDaily.dimension, breakdownsDaily.metric, breakdownsDaily.day, breakdownsDaily.key],
        set: { value: sql`excluded.value`, label: sql`excluded.label` },
      });
  }

  const downloadTotals = metricRows.filter((row) => row.metric === EBOOK_DOWNLOADS);
  if (downloadTotals.length) {
    const daysByProperty = new Map<string, Set<string>>();
    for (const row of downloadTotals) {
      if (!daysByProperty.has(row.propertyId)) daysByProperty.set(row.propertyId, new Set());
      daysByProperty.get(row.propertyId)!.add(row.day);
    }
    // A corrected complete day may drop a book or become zero. Replace it atomically.
    await database.transaction(async (tx) => {
      for (const [id, days] of daysByProperty) {
        await tx.delete(breakdownsDaily).where(and(
          eq(breakdownsDaily.propertyId, id),
          eq(breakdownsDaily.metric, EBOOK_DOWNLOADS),
          inArray(breakdownsDaily.day, [...days]),
        ));
      }
      for (const batch of batches(downloadTotals)) {
        await tx.insert(metricsDaily).values(batch).onConflictDoUpdate({
          target: [metricsDaily.propertyId, metricsDaily.metric, metricsDaily.day],
          set: { value: sql`excluded.value` },
        });
      }
      const downloadRows = breakdownRows.filter((row) =>
        row.metric === EBOOK_DOWNLOADS && daysByProperty.get(row.propertyId)?.has(row.day),
      );
      for (const batch of batches(downloadRows)) await tx.insert(breakdownsDaily).values(batch);
    });
  }

  return { properties: propertyRows.length, rows: metricRows.length + breakdownRows.length };
}
