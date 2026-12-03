/**
 * Collects on demand:
 *   pnpm collect                         recent days (or a backfill on a source's first run)
 *   pnpm collect --days 365              the last 365 days
 *   pnpm collect --from 2026-01-01 --to 2026-03-31
 *   pnpm collect --source ga4,youtube    only these sources
 */
import { runCollection } from "@/collect/run";
import { SOURCES, type Source } from "@/collectors/types";
import { closeDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { isDay } from "@/lib/dates";

function flag(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const from = flag("from");
  const to = flag("to");
  const days = flag("days");
  if ((from && !isDay(from)) || (to && !isDay(to))) throw new Error("--from and --to take YYYY-MM-DD");
  if (days && !(Number(days) > 0)) throw new Error("--days takes a positive number");
  const sources = flag("source")?.split(",").map((source) => source.trim());
  const unknown = sources?.filter((source) => !(SOURCES as readonly string[]).includes(source));
  if (unknown?.length) throw new Error(`Unknown source ${unknown.join(", ")}. Use one of: ${SOURCES.join(", ")}`);

  await runMigrations();
  const { locked, results } = await runCollection({
    trigger: "cli",
    from,
    to,
    days: days ? Number(days) : undefined,
    sources: sources as Source[] | undefined,
  });
  if (locked) {
    console.log("Another collection is already running.");
    return;
  }
  for (const result of results) {
    const range = result.from ? ` ${result.from}..${result.to}` : "";
    console.log(`${result.source.padEnd(15)} ${result.status.padEnd(8)}${range}  ${result.properties} properties, ${result.rows} rows`);
    for (const warning of result.warnings) console.log(`   warning: ${warning}`);
    if (result.error) console.log(`   error: ${result.error}`);
  }
  if (results.some((result) => result.status === "error")) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
