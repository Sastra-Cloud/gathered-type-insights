import { runCollection } from "./run";

const globalForSchedule = globalThis as unknown as { insightsSchedule?: NodeJS.Timeout };

/** Milliseconds until the next occurrence of `hour`:00 UTC. */
export function msUntilHour(hour: number, now = new Date()) {
  const next = new Date(now);
  next.setUTCHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

function scheduledHour(value: string | undefined) {
  const hour = Number(value ?? 3);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 3;
}

/**
 * Runs the collection once a day inside the web process, so a single container is the whole
 * deployment. Set COLLECT_SCHEDULE=off to drive it from an external cron hitting /api/collect.
 */
export function startSchedule(env: Record<string, string | undefined> = process.env) {
  if (env.COLLECT_SCHEDULE !== "on" || globalForSchedule.insightsSchedule) return;
  const hour = scheduledHour(env.COLLECT_HOUR_UTC);

  const arm = () => {
    globalForSchedule.insightsSchedule = setTimeout(async () => {
      try {
        const { locked, results } = await runCollection({ trigger: "schedule" });
        const summary = locked ? "another run was in progress" : results.map((result) => `${result.source}=${result.status}`).join(" ");
        console.log(`[collect] scheduled run: ${summary}`);
      } catch (error) {
        console.error("[collect] scheduled run failed", error);
      }
      arm();
    }, msUntilHour(hour));
    globalForSchedule.insightsSchedule.unref();
  };
  arm();
  console.log(`[collect] daily collection scheduled for ${String(hour).padStart(2, "0")}:00 UTC`);
}
