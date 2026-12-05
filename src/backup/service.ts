import type { PoolClient } from "pg";
import { pool } from "@/db/client";
import {
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_PREFIX,
  configuredSecrets,
  pgEnvFromDatabaseUrl,
  readStorageConfig,
  storageMissingMessage,
  tailError,
  type BackupTrigger,
} from "./logic";
import { spawnPgDump } from "./pgdump";
import { executeBackup, type BackupLock, type BackupOutcome, type BackupStorage, type ExecuteInput, type RunStore, type SpawnDump } from "./run";
import { createS3Storage } from "./s3";
import { backupScheduleFacts, createRunStore, ensureBackupSettings } from "./store";

/** Distinct from the collection lock in src/collect/run.ts so the two jobs do not block each other. */
const BACKUP_LOCK_KEY = 7_104_202_619;
const LOCK_CLASS_ID = Number((BigInt(BACKUP_LOCK_KEY) >> BigInt(32)) & BigInt("0xffffffff"));
const LOCK_OBJ_ID = Number(BigInt(BACKUP_LOCK_KEY) & BigInt("0xffffffff"));
const LOCK_KEEPALIVE_MS = 10_000;
const LOCK_STATEMENT_TIMEOUT_MS = "15000";

/**
 * A one-argument bigint advisory lock is stored with objsubid 1.
 * classid is the high 32 bits and objid is the low 32 bits.
 * The row must be this database, this backend, and this exact key.
 */
const OWNERSHIP_SQL = `select 1 as ok
  from pg_locks
  where locktype = 'advisory'
    and database = (select oid from pg_database where datname = current_database())
    and pid = pg_backend_pid()
    and granted
    and classid = $1::oid
    and objid = $2::oid
    and objsubid = 1`;

const DEFAULT_LOCK_DEADLINE_MS = 15_000;

type LockStream = {
  setKeepAlive?: (enable: boolean, initialDelay?: number) => void;
  on?: (event: string, listener: () => void) => void;
  removeListener?: (event: string, listener: () => void) => void;
};

/** The checked-out client. `release(error)` drops it from the pool instead of reusing a dead connection. */
export interface LockClient {
  query(queryText: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
  on(event: "error", listener: (error: Error) => void): void;
  removeListener(event: "error", listener: (error: Error) => void): void;
  release(err?: Error): void;
  connection?: { stream?: LockStream };
}

export interface LockTimeouts {
  queryMs?: number;
  releaseMs?: number;
}

function armKeepAlive(client: PoolClient) {
  const stream = (client as unknown as { connection?: { stream?: { setKeepAlive?: (enable: boolean, initialDelay?: number) => void } } }).connection?.stream;
  stream?.setKeepAlive?.(true, LOCK_KEEPALIVE_MS);
}

/**
 * Holds one pooled connection for the whole dump. A lost connection, a closed socket, or a failed
 * keepalive emits `error`; without a listener that takes the process down and leaves pg_dump running unlocked.
 */
export function createAdvisoryLock(connect: () => Promise<LockClient> = async () => {
  const client = await pool().connect();
  armKeepAlive(client);
  return client;
}, timeouts: LockTimeouts = {}): BackupLock {
  const queryMs = timeouts.queryMs ?? DEFAULT_LOCK_DEADLINE_MS;
  const releaseMs = timeouts.releaseMs ?? DEFAULT_LOCK_DEADLINE_MS;
  let client: LockClient | null = null;
  let released = false;
  let lostError: Error | null = null;
  let onLostHandler: ((error: Error) => void) | null = null;
  let unwatchSocket = () => {};

  const discard = (error?: Error) => {
    const held = client;
    client = null;
    unwatchSocket();
    unwatchSocket = () => {};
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

  function watchSocket(held: LockClient) {
    const stream = held.connection?.stream;
    if (!stream?.on) return;
    const onClose = () => onClientError(new Error("The database connection holding the backup lock closed."));
    stream.on("close", onClose);
    stream.on("end", onClose);
    unwatchSocket = () => {
      stream.removeListener?.("close", onClose);
      stream.removeListener?.("end", onClose);
    };
  }

  async function queryHeld(sql: string, values: unknown[] | undefined, ownership: boolean) {
    const held = client;
    if (!held || released || lostError) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        held.query(sql, values),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("The database operation timed out.")), queryMs);
        }),
      ]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "query failed";
      if (!ownership) throw error instanceof Error ? error : new Error(detail);
      throw new Error(`Backup lock ownership could not be confirmed. ${detail}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    async tryAcquire() {
      const held = await connect();
      client = held;
      released = false;
      lostError = null;
      held.on("error", onClientError);
      watchSocket(held);
      try {
        await held.query("select set_config('statement_timeout', $1, false)", [LOCK_STATEMENT_TIMEOUT_MS]);
        const result = await held.query("select pg_try_advisory_lock($1) as locked", [BACKUP_LOCK_KEY]);
        if (result.rows[0]?.locked !== true) {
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
      const result = await queryHeld(OWNERSHIP_SQL, [LOCK_CLASS_ID, LOCK_OBJ_ID], true);
      return (result?.rows.length ?? 0) > 0;
    },
    async recordSuccess(patch) {
      const held = client;
      if (!held || released || lostError) return false;
      const owned = await queryHeld(OWNERSHIP_SQL, [LOCK_CLASS_ID, LOCK_OBJ_ID], true);
      if (!owned || owned.rows.length === 0) return false;
      const updated = await queryHeld(
        `update backup_runs
            set status = 'success',
                error = null,
                warning = $2,
                object_key = $3,
                size_bytes = $4,
                finished_at = $5
          where id = $1`,
        [patch.id, patch.warning, patch.objectKey, patch.sizeBytes, patch.finishedAt],
        true,
      );
      if (!updated || updated.rowCount === 0) throw new Error("Backup lock ownership could not be confirmed. The backup result could not be recorded.");
      return true;
    },
    async failStale(now, timeoutMs) {
      const held = client;
      if (!held || released || lostError) throw new Error("Backup lock ownership could not be confirmed.");
      const cutoff = new Date(now.getTime() - timeoutMs);
      await queryHeld(
        `update backup_runs
            set status = 'failed', error = 'interrupted', finished_at = $1
          where status = 'running'
            and started_at <= $2`,
        [now, cutoff],
        false,
      );
    },
    async release() {
      const held = client;
      if (!held || released) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          held.query("select pg_advisory_unlock($1)", [BACKUP_LOCK_KEY]),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("The lock release timed out.")), releaseMs);
          }),
        ]);
        discard();
      } catch (error) {
        discard(error instanceof Error ? error : new Error(String(error)));
      } finally {
        if (timer) clearTimeout(timer);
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
  loadSettings?: ExecuteInput["loadSettings"];
  loadFacts?: ExecuteInput["loadFacts"];
}

async function recordPreparationFailure(options: RunBackupOptions, error: unknown, env: Record<string, string | undefined>): Promise<BackupOutcome> {
  const message = error instanceof Error ? error.message : "The backup could not be started.";
  const text = tailError(message, configuredSecrets(env));
  const now = options.now ?? new Date();
  try {
    const runs = options.runs ?? createRunStore();
    const id = await runs.start(options.trigger, now);
    await runs.finish(id, { status: "failed", error: text, finishedAt: new Date() });
  } catch (recordError) {
    const detail = recordError instanceof Error ? recordError.message : "unknown error";
    console.error(`[backup] could not record the failure: ${tailError(detail, configuredSecrets(env))}`);
  }
  return { outcome: "failed", error: text };
}

export async function runBackup(options: RunBackupOptions): Promise<BackupOutcome> {
  const env = options.env ?? process.env;
  const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
  if (!config.configured) {
    return options.trigger === "schedule" ? { outcome: "not-due" } : { outcome: "failed", error: storageMissingMessage() };
  }
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) return { outcome: "failed", error: "DATABASE_URL is not set." };
  let launch;
  try {
    launch = pgEnvFromDatabaseUrl(databaseUrl, env);
  } catch (error) {
    return recordPreparationFailure(options, error, env);
  }
  return executeBackup({
    trigger: options.trigger,
    now: options.now ?? new Date(),
    timeoutMs: options.timeoutMs ?? BACKUP_TIMEOUT_MS,
    config,
    databaseName: launch.databaseName,
    pgEnv: launch.env,
    retention: 12,
    secrets: launch.secrets,
    spawn: options.spawn ?? spawnPgDump,
    storage: options.storage ?? createS3Storage(config),
    lock: options.lock ?? createAdvisoryLock(),
    runs: options.runs ?? createRunStore(),
    loadSettings: options.loadSettings ?? (() => ensureBackupSettings()),
    loadFacts: options.loadFacts ?? (() => backupScheduleFacts()),
  });
}

/** Hourly entry point. Never throws: a broken backup must not take the process down. */
export async function runScheduledBackup(env: Record<string, string | undefined> = process.env): Promise<void> {
  try {
    const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
    if (!config.configured) return;
    const now = new Date();
    const result = await runBackup({ trigger: "schedule", env, now });
    if (result.outcome === "already-running") console.log("[backup] scheduled check: already running");
    else if (result.outcome === "failed") console.error(`[backup] scheduled run failed: ${result.error}`);
    else if (result.outcome === "success") {
      console.log(`[backup] scheduled run wrote ${result.objectKey} (${result.sizeBytes} bytes)${result.warning ? `; warning: ${result.warning}` : ""}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.error(`[backup] scheduled check failed: ${tailError(message, configuredSecrets(env))}`);
  }
}
