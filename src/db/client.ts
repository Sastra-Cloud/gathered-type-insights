import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { insightsPool?: Pool };

function createPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new Pool({ connectionString, max: 8 });
}

/** One pool per process, kept across dev hot reloads. */
export function pool() {
  globalForDb.insightsPool ??= createPool();
  return globalForDb.insightsPool;
}

export function db() {
  return drizzle(pool(), { schema });
}

export async function closeDb() {
  await globalForDb.insightsPool?.end();
  globalForDb.insightsPool = undefined;
}
