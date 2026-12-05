import { BACKUP_CHECK_INTERVAL_MS, BACKUP_INITIAL_DELAY_MS, configuredSecrets, tailError } from "./logic";
import { runScheduledBackup } from "./service";

const globalForBackup = globalThis as unknown as { insightsBackupTimer?: ReturnType<typeof setTimeout> };

export function stopBackupSchedule() {
  if (globalForBackup.insightsBackupTimer) clearTimeout(globalForBackup.insightsBackupTimer);
  globalForBackup.insightsBackupTimer = undefined;
}

/**
 * Wakes about once an hour inside the web process, the same way daily collection does.
 * The timer is unref'd so it does not keep the process alive on its own.
 */
export function startBackupSchedule(options?: { run?: () => Promise<void>; intervalMs?: number; initialDelayMs?: number }) {
  if (globalForBackup.insightsBackupTimer) return;
  const run = options?.run ?? (() => runScheduledBackup());
  const intervalMs = options?.intervalMs ?? BACKUP_CHECK_INTERVAL_MS;
  const initialDelayMs = options?.initialDelayMs ?? BACKUP_INITIAL_DELAY_MS;

  const arm = (delay: number) => {
    globalForBackup.insightsBackupTimer = setTimeout(() => {
      void run().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "unknown error";
        console.error(`[backup] scheduled check failed: ${tailError(message, configuredSecrets(process.env))}`);
      });
      arm(intervalMs);
    }, delay);
    globalForBackup.insightsBackupTimer.unref();
  };
  arm(initialDelayMs);
}
