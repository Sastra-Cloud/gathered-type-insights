import type { PoolClient } from "pg";
import { pool } from "@/db/client";
import {
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_PREFIX,
  isBackupDue,
  pgEnvFromDatabaseUrl,
  readStorageConfig,
  storageMissingMessage,
  tailError,
  type BackupTrigger,
} from "./logic";
import { spawnPgDump } from "./pgdump";
import { executeBackup, type BackupLock, type BackupOutcome, type BackupStorage, type RunStore, type SpawnDump } from "./run";
import { createS3Storage } from "./s3";
import { backupScheduleFacts, createRunStore, ensureBackupSettings } from "./store";

/** Distinct from the collection lock in src/collect/run.ts so the two jobs do not block each other. */
const BACKUP_LOCK_KEY = 7_104_202_619;
const LOCK_KEEPALIVE_MS = 10_000;

/** The checked-out client. `release(error)` drops it from the pool instead of reusing a dead connection. */
export interface LockClient {
  query(queryText: string, values?: unknown[]): Promise<{ rows: Array<{ locked?: boolean; held?: boolean }> }>;
  on(event: "error", listener: (error: Error) => void): void;
  removeListener(event: "error", listener: (error: Error) => void): void;
  release(err?: Error): void;
}

function armKeepAlive(client: PoolClient) {
  const stream = (client as unknown as { connection?: { stream?: { setKeepAlive?: (enable: boolean, initialDelay?: number) => void } } }).connection?.stream;
  stream?.setKeepAlive?.(true, LOCK_KEEPALIVE_MS);
}

/**
 * Holds one pooled connection for the whole dump. A lost connection or a failed keepalive emits
 * `error`; without a listener that takes the process down and leaves pg_dump running unlocked.
 */
export function createAdvisoryLock(connect: () => Promise<LockClient> = async () => {
  const client = await pool().connect();
  armKeepAlive(client);
  return client;
}): BackupLock {
  let client: LockClient | null = null;
  let released = false;
  let lostError: Error | null = null;
  let onLostHandler: ((error: Error) => void) | null = null;

  const discard = (error?: Error) => {
    const held = client;
    client = null;
    if (!held || released) return;
    released = true;
    held.removeListener("error", onClientError);
    held.release(error);
  };

  function onClientError(error: Error) {
    if (released || lostError) return;
    lostError = error;
    discard(error);
    try {
      onLostHandler?.(error);
    } catch {
      // The run records the failure. The pg error handler must not throw.
    }
  }

  return {
    async tryAcquire() {
      const held = await connect();
      client = held;
      released = false;
      lostError = null;
      held.on("error", onClientError);
      try {
        const result = await held.query("select pg_try_advisory_lock($1) as locked", [BACKUP_LOCK_KEY]);
        if (!result.rows[0]?.locked) {
          discard();
          return false;
        }
        return true;
      } catch (error) {
        discard(error instanceof Error ? error : new Error(String(error)));
        throw error;
      }
    },
    onLost(handler) {
      onLostHandler = handler;
      if (lostError) handler(lostError);
    },
    async stillHeld() {
      const held = client;
      if (!held || released || lostError) return false;
      try {
        const result = await held.query("select pg_advisory_lock_held($1) as held", [BACKUP_LOCK_KEY]);
        return Boolean(result.rows[0]?.held);
      } catch {
        return false;
      }
    },
    async release() {
      const held = client;
      if (!held || released) return;
      try {
        await held.query("select pg_advisory_unlock($1)", [BACKUP_LOCK_KEY]);
        discard();
      } catch (error) {
        discard(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}

export interface RunBackupOptions {
  trigger: BackupTrigger;
  env?: Record<string, string | undefined>;
  now?: Date;
  timeoutMs?: number;
  spawn?: SpawnDump;
  storage?: BackupStorage;
  lock?: BackupLock;
  runs?: RunStore;
}

export async function runBackup(options: RunBackupOptions): Promise<BackupOutcome> {
  const env = options.env ?? process.env;
  const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
  if (!config.configured) return { outcome: "failed", error: storageMissingMessage() };
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) return { outcome: "failed", error: "DATABASE_URL is not set." };
  const launch = pgEnvFromDatabaseUrl(databaseUrl, env);
  const settings = await ensureBackupSettings();
  return executeBackup({
    trigger: options.trigger,
    now: options.now ?? new Date(),
    timeoutMs: options.timeoutMs ?? BACKUP_TIMEOUT_MS,
    config,
    databaseName: launch.databaseName,
    pgEnv: launch.env,
    retention: settings.retention,
    secrets: launch.secrets,
    spawn: options.spawn ?? spawnPgDump,
    storage: options.storage ?? createS3Storage(config),
    lock: options.lock ?? createAdvisoryLock(),
    runs: options.runs ?? createRunStore(),
  });
}

/** Hourly entry point. Never throws: a broken backup must not take the process down. */
export async function runScheduledBackup(env: Record<string, string | undefined> = process.env): Promise<void> {
  try {
    const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
    if (!config.configured) return;
    const settings = await ensureBackupSettings();
    const facts = await backupScheduleFacts();
    const now = new Date();
    if (!isBackupDue({ frequency: settings.frequency, storageConfigured: true, ...facts, now })) return;
    const result = await runBackup({ trigger: "schedule", env, now });
    if (result.outcome === "already-running") console.log("[backup] scheduled check: already running");
    else if (result.outcome === "failed") console.error(`[backup] scheduled run failed: ${result.error}`);
    else console.log(`[backup] scheduled run wrote ${result.objectKey} (${result.sizeBytes} bytes)${result.warning ? `; warning: ${result.warning}` : ""}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    const secrets = [env.DATABASE_URL, env.BACKUP_S3_SECRET_ACCESS_KEY, env.BACKUP_S3_ACCESS_KEY_ID].filter((value): value is string => Boolean(value));
    console.error(`[backup] scheduled check failed: ${tailError(message, secrets)}`);
  }
}
