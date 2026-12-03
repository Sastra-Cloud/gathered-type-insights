/**
 * Startup must not depend on the database being up first. When the app starts before Postgres is
 * accepting connections (a fresh deployment, a host reboot), it waits; if the database never
 * answers, or the migration itself fails, the process stops so the host restarts the container
 * instead of leaving it running with no schema.
 */

/** Codes that mean "not accepting connections yet", as opposed to a migration that is wrong. */
const NOT_READY = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ECONNRESET", "57P03"]);

export function databaseNotReady(error: unknown): boolean {
  let current = error;
  // The driver's error arrives wrapped, so the code is looked for down the chain of causes.
  for (let depth = 0; current && typeof current === "object" && depth < 6; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && NOT_READY.has(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

interface WaitOptions {
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export async function whenDatabaseReady<T>(task: () => Promise<T>, options: WaitOptions = {}): Promise<T> {
  const { attempts = 30, delayMs = 2000, log = console.warn } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      if (!databaseNotReady(error) || attempt >= attempts) throw error;
      if (attempt === 1) log("[startup] the database is not accepting connections yet; waiting for it");
      await sleep(delayMs);
    }
  }
}

export async function prepareDatabase() {
  const { runMigrations } = await import("./migrate");
  try {
    await whenDatabaseReady(runMigrations);
  } catch (error) {
    console.error("[startup] could not prepare the database; stopping so the host restarts this container.", error);
    process.exit(1);
  }
}
