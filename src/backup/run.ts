import { PassThrough, Readable } from "node:stream";
import {
  backupObjectKey,
  isBackupDue,
  parsePgDumpVersionNum,
  providerSafeMessage,
  selectKeysToDelete,
  tailError,
  versionProblem,
  type BackupTrigger,
  type Frequency,
  type StorageConfig,
} from "./logic";
import type { DumpExit, DumpHandle } from "./pgdump";

export interface BackupStorage {
  upload(key: string, body: Readable, signal: AbortSignal, options?: { conditional?: boolean; runId?: number }): Promise<void>;
  head(key: string, signal?: AbortSignal): Promise<{ size: number; runId: string | null } | null>;
  list(prefix: string, signal?: AbortSignal): Promise<string[]>;
  remove(key: string, signal?: AbortSignal): Promise<void>;
}

export interface RunStore {
  failStale(now: Date, timeoutMs: number): Promise<void>;
  hasFreshRunning(now: Date, timeoutMs: number): Promise<boolean>;
  serverVersionNum(): Promise<number>;
  start(trigger: BackupTrigger, now: Date): Promise<number>;
  finish(
    id: number,
    patch: {
      status: "success" | "failed";
      error?: string | null;
      warning?: string | null;
      objectKey?: string | null;
      sizeBytes?: number | null;
      finishedAt: Date;
    },
  ): Promise<void>;
}

export interface SuccessRecord {
  id: number;
  objectKey: string;
  sizeBytes: number;
  warning: string | null;
  finishedAt: Date;
}

export interface BackupLock {
  tryAcquire(): Promise<boolean>;
  /**
   * True only when this session's pg_locks row shows the advisory lock.
   * A query error is thrown. It is not reported as "not held".
   */
  stillHeld(): Promise<boolean>;
  /**
   * Confirms ownership and writes the success row on that same session.
   * Returns false when the lock is not held. Throws when the check or the write fails.
   */
  recordSuccess(patch: SuccessRecord): Promise<boolean>;
  /** Marks crashed runs failed on the connection that holds the lock. */
  failStale(now: Date, timeoutMs: number): Promise<void>;
  release(): Promise<void>;
  /** Fires when the connection holding the lock dies, including a closed socket or a failed keepalive. */
  onLost?(handler: (error: Error) => void): void;
}

export type SpawnDump = (args: string[], env: NodeJS.ProcessEnv) => DumpHandle;

export type BackupOutcome =
  | { outcome: "already-running" }
  | { outcome: "not-due" }
  | { outcome: "success"; objectKey: string; sizeBytes: number; warning?: string }
  | { outcome: "failed"; error: string };

export interface ExecuteInput {
  trigger: BackupTrigger;
  now: Date;
  timeoutMs: number;
  config: StorageConfig;
  databaseName: string;
  pgEnv: NodeJS.ProcessEnv;
  retention: number;
  secrets: string[];
  spawn: SpawnDump;
  storage: BackupStorage;
  lock: BackupLock;
  runs: RunStore;
  /** Read after the lock is held and stale runs are reconciled. */
  loadSettings?: () => Promise<{ frequency: Frequency; retention: number }>;
  /** Scheduled runs recompute due status from this, under the lock, after reconciliation. */
  loadFacts?: () => Promise<{ lastSuccess: Date | null; lastScheduledFailure: Date | null }>;
}

const VERSION_TIMEOUT_MS = 15_000;
/** How long a failed upload may take to reject before cleanup starts. Independent of an already-expired run deadline. */
const UPLOAD_SETTLE_GRACE_MS = 30_000;
const CLEANUP_DEADLINE_MS = 15_000;
const OPERATION_DEADLINE_MS = 60_000;
const KEY_ATTEMPTS = 60;

function flag(error: unknown, name: string): boolean {
  return Boolean(error && typeof error === "object" && (error as Record<string, unknown>)[name]);
}

function objectMayExist(error: unknown): boolean {
  return flag(error, "objectMayExist");
}

function uploadIdOf(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const value = (error as { uploadId?: unknown }).uploadId;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function operationSignal(parent: AbortSignal, ms = OPERATION_DEADLINE_MS): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  if (parent.aborted) return parent;
  return AbortSignal.any([parent, timeout]);
}

/**
 * Deletes the key only when its metadata says this run created it.
 * A missing object is checked twice. An unanswered check names the key and upload id.
 */
async function removeAndConfirm(storage: BackupStorage, key: string, runId: number, uploadId?: string): Promise<string | null> {
  const signal = AbortSignal.timeout(CLEANUP_DEADLINE_MS);
  const unconfirmed = () =>
    uploadId ? `Could not confirm that ${key} was removed (upload ${uploadId}).` : `Could not confirm that ${key} was removed.`;
  const ownedByUs = (found: { runId: string | null }) => found.runId === String(runId);
  let found: { size: number; runId: string | null } | null;
  try {
    found = await storage.head(key, signal);
  } catch {
    return unconfirmed();
  }
  if (signal.aborted) return unconfirmed();
  if (!found) {
    try {
      const again = await storage.head(key, signal);
      if (!again) return null;
      found = again;
    } catch {
      return unconfirmed();
    }
  }
  if (!ownedByUs(found)) return `Left ${key} in place because it was not created by this run.`;
  try {
    await storage.remove(key, signal);
  } catch {
    // The following head decides whether the object is gone.
  }
  if (signal.aborted) return unconfirmed();
  try {
    const left = await storage.head(key, signal);
    if (!left) return null;
    if (!ownedByUs(left)) return `Left ${key} in place because it was not created by this run.`;
    return `A partial backup object is still in storage: ${key}`;
  } catch {
    return unconfirmed();
  }
}

async function readStream(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

async function readClientVersion(
  spawn: SpawnDump,
  env: NodeJS.ProcessEnv,
  stoppers: Set<(error: Error) => void>,
  signal: AbortSignal,
): Promise<{ versionNum: number | null; missing: boolean }> {
  const dump = spawn(["--version"], env);
  const stop = () => dump.kill();
  stoppers.add(stop);
  const onAbort = () => dump.kill();
  if (signal.aborted) dump.kill();
  else signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => dump.kill(), VERSION_TIMEOUT_MS);
  try {
    const textPromise = readStream(dump.stdout).catch(() => "");
    void readStream(dump.stderr).catch(() => "");
    const result = await dump.done;
    const text = await textPromise;
    if (result.error?.code === "ENOENT") return { versionNum: null, missing: true };
    return { versionNum: parsePgDumpVersionNum(text), missing: false };
  } finally {
    clearTimeout(timer);
    stoppers.delete(stop);
    signal.removeEventListener("abort", onAbort);
  }
}

function dumpFailureMessage(exit: DumpExit, stderr: string): string | null {
  if (!exit.error && exit.code === 0) return null;
  if (exit.error?.code === "ENOENT") return "client-missing";
  if (exit.error) return `pg_dump failed to start. ${exit.error.message}`;
  const detail = stderr.trim();
  const code = exit.code ?? "unknown";
  return detail ? `pg_dump exited with code ${code}. ${detail}` : `pg_dump exited with code ${code}.`;
}

/**
 * pg_dump's stdout is not the upload body. A killed process ends that stream cleanly, which would
 * otherwise complete a truncated multipart object. The body ends only after exit code 0.
 */
async function dumpAndUpload(
  input: ExecuteInput,
  key: string,
  signal: AbortSignal,
  stoppers: Set<(error: Error) => void>,
  lockLost: () => Error | null,
  conditional: boolean,
  runId: number,
): Promise<{ ok: true } | { ok: false; error: string; mayExist: boolean; keyTaken?: boolean; conditionalUnsupported?: boolean; uploadId?: string }> {
  const abort = new AbortController();
  const onParentAbort = () => abort.abort();
  if (signal.aborted) abort.abort();
  else signal.addEventListener("abort", onParentAbort, { once: true });

  const dump = input.spawn(["--format=custom", "--no-owner", "--no-privileges"], input.pgEnv);
  const body = new PassThrough();
  body.on("error", () => undefined);
  dump.stdout.on("error", () => undefined);
  dump.stdout.pipe(body, { end: false });

  let stderr = "";
  const stderrTask = readStream(dump.stderr)
    .then((text) => {
      stderr = text.length > 4_000 ? text.slice(-4_000) : text;
    })
    .catch(() => undefined);

  let stopReason: "timeout" | "lock" | "upload" | "dump" | null = null;
  let closed = false;
  let mayExist = false;

  const failBody = (reason: NonNullable<typeof stopReason>) => {
    if (closed) return;
    closed = true;
    stopReason = reason;
    abort.abort();
    if (!body.destroyed && !body.writableEnded) body.destroy(new Error(reason));
  };

  const stop = () => {
    dump.kill();
    failBody("lock");
  };
  stoppers.add(stop);

  const onAbort = () => {
    dump.kill();
    failBody("timeout");
  };
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort);

  const uploadTask = input.storage.upload(key, body, abort.signal, { conditional, runId }).then(
    () => {
      mayExist = true;
    },
    (error: unknown) => {
      if (objectMayExist(error)) mayExist = true;
      dump.kill();
      failBody("upload");
      throw error;
    },
  );

  const exitTask = dump.done.then((exit) => {
    if (exit.error || exit.code !== 0) {
      failBody("dump");
      return exit;
    }
    return new Promise<DumpExit>((resolve) => {
      let resolved = false;
      const finishBody = () => {
        if (resolved) return;
        resolved = true;
        if (!closed) {
          closed = true;
          body.end();
        }
        resolve(exit);
      };
      if (closed || dump.stdout.readableEnded) finishBody();
      else dump.stdout.once("end", finishBody);
      if (signal.aborted) finishBody();
      else signal.addEventListener("abort", finishBody, { once: true });
    });
  });

  let grace: ReturnType<typeof setTimeout> | undefined;
  try {
    const settled = await Promise.race([
      Promise.allSettled([uploadTask, exitTask, stderrTask]).then((results) => ({ kind: "done" as const, results })),
      new Promise<{ kind: "grace" }>((resolve) => {
        grace = setTimeout(() => resolve({ kind: "grace" }), UPLOAD_SETTLE_GRACE_MS);
      }),
    ]);
    if (settled.kind === "grace") {
      mayExist = true;
      void uploadTask.catch(() => undefined);
      const failure = signal.aborted
        ? `Backup timed out after ${Math.round(input.timeoutMs / 60_000)} minutes.`
        : "Upload failed. The storage request did not finish.";
      return { ok: false, error: failure, mayExist };
    }
    const uploadResult = settled.results[0];
    const exitResult = settled.results[1];
    const exit = exitResult?.status === "fulfilled" ? exitResult.value : null;
    const lost = lockLost();
    const reason = uploadResult?.status === "rejected" ? uploadResult.reason : undefined;
    const uploadId = uploadIdOf(reason);
    if (flag(reason, "keyTaken")) return { ok: false, error: "An object with this backup key already exists.", mayExist: false, keyTaken: true, uploadId };
    if (flag(reason, "conditionalUnsupported")) {
      return {
        ok: false,
        error: "This store does not support conditional object creation.",
        mayExist: objectMayExist(reason),
        conditionalUnsupported: true,
        uploadId,
      };
    }

    let failure: string | null = null;
    if (lost || stopReason === "lock") failure = "The database connection holding the backup lock was lost.";
    else if (signal.aborted || stopReason === "timeout") failure = `Backup timed out after ${Math.round(input.timeoutMs / 60_000)} minutes.`;
    else if (stopReason === "dump" || (stopReason === null && exit && (exit.error || exit.code !== 0))) {
      failure = (exit && dumpFailureMessage(exit, stderr)) || "pg_dump failed.";
    } else if (stopReason === "upload" || !uploadResult || uploadResult.status === "rejected") {
      const message = providerSafeMessage(reason, "The storage service rejected the request.");
      failure = `Upload failed. ${message}`;
    } else if (!exit) failure = "pg_dump failed to start.";

    if (failure) return { ok: false, error: failure, mayExist: mayExist || objectMayExist(reason), uploadId };
    return { ok: true };
  } finally {
    if (grace) clearTimeout(grace);

    signal.removeEventListener("abort", onAbort);
    signal.removeEventListener("abort", onParentAbort);
    stoppers.delete(stop);
  }
}

/**
 * One backup: advisory lock, version check, streamed pg_dump upload, then retention.
 * Callers catch anything this throws. A second caller while the lock is held gets "already-running".
 * Storage and database calls use their own deadlines. Cleanup uses a fresh one.
 */
export async function executeBackup(input: ExecuteInput): Promise<BackupOutcome> {
  let acquired = false;
  let runId: number | null = null;
  let verifiedKey: string | null = null;
  const stoppers = new Set<(error: Error) => void>();
  let lockFailure: Error | null = null;
  input.lock.onLost?.((error) => {
    if (lockFailure) return;
    lockFailure = error;
    for (const stop of stoppers) stop(error);
  });

  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    deadline.abort();
  }, input.timeoutMs);

  const timeoutMessage = () => `Backup timed out after ${Math.round(input.timeoutMs / 60_000)} minutes.`;

  async function recordFailure(message: string): Promise<BackupOutcome> {
    const error = tailError(message, input.secrets);
    try {
      if (runId === null) runId = await input.runs.start(input.trigger, input.now);
      await input.runs.finish(runId, { status: "failed", error, finishedAt: new Date() });
    } catch {
      // The database could not record the run. The caller still receives the failure.
    }
    return { outcome: "failed", error };
  }

  try {
    try {
      acquired = await input.lock.tryAcquire();
    } catch (error) {
      const message = error instanceof Error ? error.message : "The backup lock could not be acquired.";
      return await recordFailure(message);
    }
    if (!acquired) return { outcome: "already-running" };

    let retention = input.retention;
    try {
      await input.lock.failStale(input.now, input.timeoutMs);
      if (input.loadSettings) {
        const settings = await input.loadSettings();
        retention = settings.retention;
        if (input.trigger === "schedule") {
          const facts = await input.loadFacts?.();
          if (!facts) throw new Error("The backup schedule could not be read.");
          if (!isBackupDue({ frequency: settings.frequency, storageConfigured: true, ...facts, now: input.now })) {
            return { outcome: "not-due" };
          }
        }
      }
      if (await input.runs.hasFreshRunning(input.now, input.timeoutMs)) return { outcome: "already-running" };
      runId = await input.runs.start(input.trigger, input.now);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The backup could not be started.";
      return await recordFailure(message);
    }

    if (lockFailure) return await recordFailure("The database connection holding the backup lock was lost.");
    if (timedOut) return await recordFailure(timeoutMessage());

    let client: { versionNum: number | null; missing: boolean };
    try {
      client = await readClientVersion(input.spawn, input.pgEnv, stoppers, deadline.signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : "pg_dump could not be started.";
      return await recordFailure(message);
    }
    if (lockFailure) return await recordFailure("The database connection holding the backup lock was lost.");
    if (timedOut || deadline.signal.aborted) return await recordFailure(timeoutMessage());

    let serverVersionNum: number;
    try {
      serverVersionNum = await input.runs.serverVersionNum();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not read the PostgreSQL server version.";
      return await recordFailure(message);
    }
    const problem = versionProblem(client.versionNum, serverVersionNum, client.missing);
    if (problem) return await recordFailure(problem);

    const startedId = runId;
    let key = "";
    let dumped: Awaited<ReturnType<typeof dumpAndUpload>> | null = null;
    let conditional = true;
    let when = input.now;
    try {
      for (let attempt = 0; attempt < KEY_ATTEMPTS; attempt += 1) {
        if (lockFailure) break;
        if (deadline.signal.aborted) throw new Error("Backup timed out.");
        key = backupObjectKey(input.config.prefix, input.databaseName, when);
        const existing = await input.storage.head(key, operationSignal(deadline.signal));
        if (existing) {
          when = new Date(when.getTime() + 1000);
          continue;
        }
        // A HeadObject miss is not a claim. Do not upload once the lock is already gone.
        if (lockFailure) break;
        dumped = await dumpAndUpload(input, key, deadline.signal, stoppers, () => lockFailure, conditional, startedId);
        if (dumped.ok || (!dumped.keyTaken && !(dumped.conditionalUnsupported && conditional && !dumped.mayExist))) break;
        if (!dumped.ok && dumped.conditionalUnsupported && conditional && !dumped.mayExist) conditional = false;
        else when = new Date(when.getTime() + 1000);
        dumped = null;
      }
      if (lockFailure) {
        const uploadId = dumped && !dumped.ok ? dumped.uploadId : undefined;
        const extra = dumped && !dumped.ok && dumped.mayExist ? await removeAndConfirm(input.storage, key, startedId, uploadId) : null;
        const error = extra
          ? `The database connection holding the backup lock was lost. ${extra}`
          : "The database connection holding the backup lock was lost.";
        return await recordFailure(error);
      }
      if (!dumped) throw new Error("A backup object already exists for this second, and the next minute is taken too.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not choose a backup object key.";
      return await recordFailure(timedOut || deadline.signal.aborted ? timeoutMessage() : message);
    }

    if (!dumped.ok) {
      const extra = dumped.mayExist && !verifiedKey ? await removeAndConfirm(input.storage, key, startedId, dumped.uploadId) : null;
      const error = extra ? `${dumped.error} ${extra}` : dumped.error;
      return await recordFailure(error);
    }

    let head: { size: number; runId: string | null } | null;
    try {
      head = await input.storage.head(key, operationSignal(deadline.signal));
    } catch (error) {
      if (timedOut || deadline.signal.aborted) {
        return await recordFailure(`${timeoutMessage()} The stored backup was kept.`);
      }
      const message = providerSafeMessage(error, "The storage service rejected the request.");
      return await recordFailure(`The backup upload finished but could not be verified. The object was kept. ${message}`);
    }
    if (head && head.runId !== String(startedId)) {
      return await recordFailure(`Left ${key} in place because it was not created by this run.`);
    }
    if (!head || head.size <= 0) {
      const extra = await removeAndConfirm(input.storage, key, startedId);
      const error = extra ? `The uploaded backup was empty. ${extra}` : "The uploaded backup was empty.";
      return await recordFailure(error);
    }

    // Verified. No later failure may delete this object.
    verifiedKey = key;
    if (timedOut || deadline.signal.aborted) return await recordFailure(`${timeoutMessage()} The stored backup was kept.`);

    const finishedAt = new Date();
    let recorded = false;
    try {
      recorded = await input.lock.recordSuccess({
        id: runId,
        objectKey: key,
        sizeBytes: head.size,
        warning: null,
        finishedAt,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The lock ownership check failed.";
      const lead = detail.includes("ownership could not be confirmed") ? detail : `Backup lock ownership could not be confirmed. ${detail}`;
      return await recordFailure(`${lead} The stored backup was kept.`);
    }
    if (!recorded) {
      return await recordFailure("The database connection holding the backup lock was lost. The stored backup was kept.");
    }

    let ownership: "held" | "lost" | "unknown" = "held";
    if (timedOut || deadline.signal.aborted || lockFailure) ownership = "lost";
    else {
      try {
        ownership = (await input.lock.stillHeld()) ? "held" : "lost";
      } catch {
        ownership = "unknown";
      }
    }
    if (ownership !== "held") {
      const warning = ownership === "unknown"
        ? "Retention was skipped because the lock ownership check failed."
        : timedOut || deadline.signal.aborted
          ? "Retention was skipped because the backup deadline passed."
          : "Retention was skipped because the backup lock was no longer held.";
      try {
        await input.runs.finish(runId, {
          status: "success",
          objectKey: key,
          sizeBytes: head.size,
          warning,
          finishedAt: new Date(),
        });
      } catch {
        // The success row is already stored on the lock session.
      }
      return { outcome: "success", objectKey: key, sizeBytes: head.size, warning };
    }

    let warning: string | null = null;
    try {
      const keys = await input.storage.list(input.config.prefix, operationSignal(deadline.signal));
      for (const old of selectKeysToDelete(keys, retention, input.config.prefix, input.databaseName)) {
        if (old === key) continue;
        await input.storage.remove(old, operationSignal(deadline.signal));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      warning = tailError(`Retention could not be applied. ${message}`, input.secrets);
      try {
        await input.runs.finish(runId, {
          status: "success",
          objectKey: key,
          sizeBytes: head.size,
          warning,
          finishedAt: new Date(),
        });
      } catch {
        // The backup itself succeeded.
      }
    }
    return warning
      ? { outcome: "success", objectKey: key, sizeBytes: head.size, warning }
      : { outcome: "success", objectKey: key, sizeBytes: head.size };
  } finally {
    clearTimeout(timer);
    if (acquired) {
      try {
        await input.lock.release();
      } catch {
        // The run result is already decided. A lost lock connection releases itself.
      }
    }
  }
}
