import { connectBackupClient, type BackupQuery, type LockClient } from "./database";
import {
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_PREFIX,
  configuredSecrets,
  pgEnvFromDatabaseUrl,
  readStorageConfig,
  storageMissingMessage,
  type PgLaunch,
  tailError,
  type BackupTrigger,
} from "./logic";
import { spawnPgDump } from "./pgdump";
import { executeBackup, type BackupLock, type BackupOutcome, type BackupStorage, type ExecuteInput, type RunStore, type SpawnDump } from "./run";
import { createS3Storage } from "./s3";
import { createRunStore } from "./store";
import { BackupError, backupDetailsEnglish } from "./reasons";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type { LockClient } from "./database";

/** Distinct from the collection lock in src/collect/run.ts so the two jobs do not block each other. */
const BACKUP_LOCK_KEY = 7_104_202_619;
const LOCK_CLASS_ID = Number((BigInt(BACKUP_LOCK_KEY) >> BigInt(32)) & BigInt("0xffffffff"));
const LOCK_OBJ_ID = Number(BigInt(BACKUP_LOCK_KEY) & BigInt("0xffffffff"));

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

export interface LockTimeouts {
  queryMs?: number;
  releaseMs?: number;
}

/** The advisory lock owns its dedicated session until release or connection loss. */
export function createAdvisoryLock(connect: () => Promise<LockClient>, timeouts: LockTimeouts = {}): BackupLock {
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
    return held.release(error);
  };

  function onClientError(error: Error) {
    if (released || lostError) return;
    lostError = error;
    void discard(error);
    try {
      onLostHandler?.(error);
    } catch {
      // The run records the failure. The pg error handler must not throw.
    }
  }

  function watchSocket(held: LockClient) {
    const stream = (held as LockClient & { connection?: { stream?: LockStream } }).connection?.stream;
    if (!stream?.on) return;
    const onClose = () => onClientError(new BackupError("lock-closed"));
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
          timer = setTimeout(() => {
            const error = new BackupError("db-timeout");
            onClientError(error);
            reject(error);
          }, queryMs);
        }),
      ]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "query failed";
      if (!ownership) throw error instanceof Error ? error : new Error(detail);
      throw new BackupError("lock-unconfirmed", undefined, { cause: error });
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
        const result = await queryHeld("select pg_try_advisory_lock($1) as locked", [BACKUP_LOCK_KEY], false);
        if (result?.rows[0]?.locked !== true) {
          await discard();
          return false;
        }
        return true;
      } catch (error) {
        await discard(error instanceof Error ? error : new Error(String(error)));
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
      if (!updated || updated.rowCount === 0) throw new BackupError("lock-unconfirmed");
      return true;
    },
    async failStale(now, timeoutMs) {
      const held = client;
      if (!held || released || lostError) throw new BackupError("lock-unconfirmed");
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
            timer = setTimeout(() => reject(new BackupError("lock-release-timeout")), releaseMs);
          }),
        ]);
        await discard();
      } catch (error) {
        await discard(error instanceof Error ? error : new Error(String(error)));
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

export async function runBackup(options: RunBackupOptions): Promise<BackupOutcome> {
  const env = options.env ?? process.env;
  const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
  if (!config.configured) {
    return options.trigger === "schedule" ? { outcome: "not-due" } : { outcome: "failed", error: storageMissingMessage() };
  }

  const databaseUrl = env.DATABASE_URL;
  const connect = () => {
    if (!databaseUrl) throw new BackupError("db-url");
    return connectBackupClient(databaseUrl);
  };
  let session: LockClient | undefined;
  const lock = options.lock ?? createAdvisoryLock(async () => {
    const client = await connect();
    session = client;
    return { ...client, release(error) {
      session = undefined;
      return client.release(error);
    } };
  });
  const query: BackupQuery = (sql, values) => {
    if (!session) throw new BackupError("lock-lost");
    return session.query(sql, values);
  };
  const runStore = createRunStore(query, async (sql, values) => {
    if (session) return session.query(sql, values);
    // If the lock session died, a fresh bounded connection can finish an existing row.
    const client = await connect();
    try {
      return await client.query(sql, values);
    } finally {
      await client.release();
    }
  });

  let caDirectory: string | undefined;
  const prepare = async (): Promise<PgLaunch & { pgEnv: NodeJS.ProcessEnv; storage: BackupStorage }> => {
    if (!databaseUrl) throw new BackupError("db-url");
    const launch = pgEnvFromDatabaseUrl(databaseUrl, env, session?.connectionParameters);
    if (launch.caCertificates) {
      caDirectory = await mkdtemp(join(tmpdir(), "insights-backup-ca-"));
      const caFile = join(caDirectory, "roots.pem");
      await writeFile(caFile, launch.caCertificates.join("\n"), { mode: 0o600 });
      launch.env.PGSSLROOTCERT = caFile;
    }
    return { ...launch, pgEnv: launch.env, storage: options.storage ?? createS3Storage(config) };
  };

  try {
    return await executeBackup({
      trigger: options.trigger,
      now: options.now ?? new Date(),
      timeoutMs: options.timeoutMs ?? BACKUP_TIMEOUT_MS,
      config,
      retention: 12,
      secrets: configuredSecrets(env),
      spawn: options.spawn ?? spawnPgDump,
      prepare,
      lock,
      runs: options.runs ?? runStore,
      loadSettings: options.loadSettings ?? runStore.loadSettings,
      loadFacts: options.loadFacts ?? runStore.loadFacts,
    });
  } finally {
    if (caDirectory) await rm(caDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Hourly entry point. Never throws: a broken backup must not take the process down. */
export async function runScheduledBackup(env: Record<string, string | undefined> = process.env): Promise<void> {
  try {
    const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
    if (!config.configured) return;
    const now = new Date();
    const result = await runBackup({ trigger: "schedule", env, now });
    if (result.outcome === "already-running") console.log("[backup] scheduled check: already running");
    else if (result.outcome === "failed") console.error(`[backup] scheduled run failed: ${backupDetailsEnglish(result.error)}`);
    else if (result.outcome === "success") {
      console.log(`[backup] scheduled run wrote ${result.objectKey} (${result.sizeBytes} bytes)${result.warning ? `; warning: ${backupDetailsEnglish(result.warning)}` : ""}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.error(`[backup] scheduled check failed: ${tailError(message, configuredSecrets(env))}`);
  }
}
