"use server";

import { msg, uiLocale } from "@/i18n";
import { refresh } from "next/cache";
import { runCollection } from "@/collect/run";
import { backfillDays } from "@/collect/settings";
import { collectors } from "@/collectors";
import { currentUser } from "@/lib/guard";

export interface CollectState {
  message?: string;
}

/**
 * Admins only: a run calls every source's API and rewrites recent days, so a viewer must not be
 * able to spend the quotas. Server actions are reachable by direct POST, so the role is checked
 * here and not only by hiding the button.
 */
export async function collectNow(): Promise<CollectState> {
  const user = await currentUser();
  if (!user) return { message: msg("Sign in again to collect.") };
  if (!user.admin) return { message: msg("Only an admin can start a collection.") };
  try {
    const { locked, results } = await runCollection({ trigger: "manual" });
    if (locked) return { message: msg("A collection is already running.") };
    const active = results.filter((result) => result.status !== "skipped");
    if (!active.length) return { message: msg("No source is connected yet.") };
    const failed = active.filter((result) => result.status === "error").length;
    const rows = active.reduce((sum, result) => sum + result.rows, 0);
    return { message: msg("{collected} of {total} sources collected, {rows} rows.", { collected: (active.length - failed).toLocaleString(uiLocale), total: active.length.toLocaleString(uiLocale), rows: rows.toLocaleString(uiLocale) }) };
  } catch (error) {
    console.error("[collect] manual run failed", error);
    return { message: msg("The collection failed to start. Check the server log.") };
  }
}

/** How long a backfill request waits, so a run that can't start (another holds the lock) is reported. */
const START_WAIT_MS = 1500;

/**
 * Admins only: re-reads one source as far back as its first run did, which fills in metrics the
 * collector learned after that history was collected. A backfill can take minutes, so it carries on
 * in the background once it has started.
 */
export async function backfill(_state: CollectState, form: FormData): Promise<CollectState> {
  const user = await currentUser();
  if (!user) return { message: msg("Sign in again to backfill.") };
  if (!user.admin) return { message: msg("Only an admin can start a backfill.") };
  const collector = collectors.find((candidate) => candidate.source === form.get("source"));
  if (!collector) return { message: msg("Choose a source to backfill.") };
  if (!collector.configured(process.env)) return { message: msg("{source} is not connected.", { source: collector.label }) };

  const days = backfillDays(collector);
  const run = runCollection({ trigger: "manual", days, sources: [collector.source] }).then(
    (outcome) => {
      const summary = outcome.locked ? "another run was in progress" : outcome.results.map((result) => `${result.status}, ${result.rows} rows`).join("");
      console.log(`[collect] backfill of ${collector.source}: ${summary}`);
      return outcome;
    },
    (error: unknown) => {
      console.error(`[collect] backfill of ${collector.source} failed`, error);
      return "failed" as const;
    },
  );
  const early = await Promise.race([run, new Promise<"started">((resolve) => setTimeout(resolve, START_WAIT_MS, "started"))]);
  if (early === "failed") return { message: msg("The backfill failed to start. Check the server log.") };
  if (early !== "started" && early.locked) return { message: msg("Another collection is running. Try again when it finishes.") };
  refresh();
  if (early !== "started") {
    const result = early.results[0];
    if (!result) return { message: msg("Nothing to backfill.") };
    if (result.status === "error") return { message: msg("The backfill failed. The card shows why.") };
    return { message: result.status === "partial"
      ? msg("Backfilled {days} days: {rows} rows, with warnings.", { days: days.toLocaleString(uiLocale), rows: result.rows.toLocaleString(uiLocale) })
      : msg("Backfilled {days} days: {rows} rows.", { days: days.toLocaleString(uiLocale), rows: result.rows.toLocaleString(uiLocale) }) };
  }
  return { message: msg("Re-reading {days} days in the background. It takes a few minutes; reload this page to see it finish.", { days: days.toLocaleString(uiLocale) }) };
}
