import { PassThrough, Readable } from "node:stream";
import {
  backupObjectKey,
  parsePgDumpVersionNum,
  selectKeysToDelete,
  tailError,
  versionProblem,
  type BackupTrigger,
  type StorageConfig,
} from "./logic";
import type { DumpExit, DumpHandle } from "./pgdump";

export interface BackupStorage {
  upload(key: string, body: Readable, signal: AbortSignal): Promise<void>;
  head(key: string, signal?: AbortSignal): Promise<{ size: number } | null>;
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

export interface BackupLock {
  tryAcquire(): Promise<boolean>;
  /** True only when the session that acquired the lock still holds it. */
  stillHeld(): Promise<boolean>;
  release(): Promise<void>;
  /** Fires when the connection holding the lock dies, including a failed keepalive. */
  onLost?(handler: (error: Error) => void): void;
}

export type SpawnDump = (args: string[], env: NodeJS.ProcessEnv) => DumpHandle;

export type BackupOutcome =
  | { outcome: "already-running" }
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
}

const VERSION_TIMEOUT_MS = 15_000;
/** How long a failed upload may take to reject before a partial object is deleted. Bounded by the run deadline. */
const UPLOAD_SETTLE_GRACE_MS = 30_000;
const KEY_ATTEMPTS = 60;

function objectMayExist(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { objectMayExist?: boolean }).objectMayExist);
}

async function waitForUpload(task: Promise<unknown>, signal: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  await Promise.race([
    task.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      onAbort = () => resolve();
      if (signal.aborted) {
        resolve();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(resolve, UPLOAD_SETTLE_GRACE_MS);
    }),
  ]);
  if (timer) clearTimeout(timer);
  if (onAbort) signal.removeEventListener("abort", onAbort);
  void task.catch(() => undefined);
}

async function removeAndConfirm(storage: BackupStorage, key: string, signal: AbortSignal): Promise<string | null> {
  try {
    await storage.remove(key, signal);
  } catch {
    // A failed upload may not have created an object. Confirmation reports anything left behind.
  }
  if (signal.aborted) return null;
  try {
    const left = await storage.head(key, signal);
    if (!left) return null;
    return "A partial backup object is still in storage.";
  } catch {
    return null;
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
  if (exit.error?.code === "ENOENT") return "pg_dump is not available.";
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
): Promise<{ ok: true } | { ok: false; error: string; mayExist: boolean }> {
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

  const uploadTask = input.storage.upload(key, body, abort.signal).then(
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

  try {
    const uploaded = await Promise.allSettled([uploadTask, exitTask, stderrTask]);
    const uploadResult = uploaded[0];
    const exitResult = uploaded[1];
    const exit = exitResult?.status === "fulfilled" ? exitResult.value : null;
    const lost = lockLost();

    let failure: string | null = null;
    if (lost || stopReason === "lock") failure = "The database connection holding the backup lock was lost.";
    else if (signal.aborted || stopReason === "timeout") failure = `Backup timed out after ${Math.round(input.timeoutMs / 60_000)} minutes.`;
    else if (stopReason === "dump" || (stopReason === null && exit && (exit.error || exit.code !== 0))) {
      failure = (exit && dumpFailureMessage(exit, stderr)) || "pg_dump failed.";
    } else if (stopReason === "upload" || !uploadResult || uploadResult.status === "rejected") {
      const reason = uploadResult?.status === "rejected" ? uploadResult.reason : "Upload failed.";
      const message = reason instanceof Error ? reason.message : "Upload failed.";
      failure = `Upload failed. ${message}`;
    } else if (!exit) failure = "pg_dump failed to start.";

    if (failure) {
      await waitForUpload(uploadTask, signal);
      return { ok: false, error: failure, mayExist };
    }
    return { ok: true };
  } finally {
    signal.removeEventListener("abort", onAbort);
    signal.removeEventListener("abort", onParentAbort);
    stoppers.delete(stop);
  }
}

async function chooseFreeKey(input: ExecuteInput, signal: AbortSignal): Promise<string> {
  let when = input.now;
  for (let attempt = 0; attempt < KEY_ATTEMPTS; attempt += 1) {
    if (signal.aborted) throw new Error("Backup timed out.");
    const key = backupObjectKey(input.config.prefix, input.databaseName, when);
    const existing = await input.storage.head(key, signal);
    if (!existing) return key;
    when = new Date(when.getTime() + 1000);
  }
  throw new Error("A backup object already exists for this second, and the next minute is taken too.");
}

/**
 * One backup: advisory lock, version check, streamed pg_dump upload, then retention.
 * Callers catch anything this throws. A second caller while the lock is held gets "already-running".
 * The same deadline bounds the dump, the upload, verification and cleanup.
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

  async function stillHeld(): Promise<boolean> {
    if (lockFailure) return false;
    try {
      return await input.lock.stillHeld();
    } catch {
      return false;
    }
  }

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

    try {
      await input.runs.failStale(input.now, input.timeoutMs);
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

    let key: string;
    try {
      key = await chooseFreeKey(input, deadline.signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not choose a backup object key.";
      return await recordFailure(timedOut || deadline.signal.aborted ? timeoutMessage() : message);
    }

    const dumped = await dumpAndUpload(input, key, deadline.signal, stoppers, () => lockFailure);
    if (!dumped.ok) {
      const extra = dumped.mayExist && !verifiedKey ? await removeAndConfirm(input.storage, key, deadline.signal) : null;
      const error = extra ? `${dumped.error} ${extra}` : dumped.error;
      return await recordFailure(error);
    }

    let head: { size: number } | null;
    try {
      head = await input.storage.head(key, deadline.signal);
    } catch (error) {
      if (timedOut || deadline.signal.aborted) {
        return await recordFailure(`${timeoutMessage()} The stored backup was kept.`);
      }
      const message = error instanceof Error ? error.message : "The backup could not be verified.";
      return await recordFailure(`The backup upload finished but could not be verified. The object was kept. ${message}`);
    }
    if (!head || head.size <= 0) {
      const extra = await removeAndConfirm(input.storage, key, deadline.signal);
      const error = extra ? `The uploaded backup was empty. ${extra}` : "The uploaded backup was empty.";
      return await recordFailure(error);
    }

    // Verified. No later failure may delete this object.
    verifiedKey = key;
    if (timedOut || deadline.signal.aborted) return await recordFailure(`${timeoutMessage()} The stored backup was kept.`);
    if (lockFailure || !(await stillHeld())) {
      return await recordFailure("The database connection holding the backup lock was lost. The stored backup was kept.");
    }

    const finishedAt = new Date();
    try {
      await input.runs.finish(runId, {
        status: "success",
        objectKey: key,
        sizeBytes: head.size,
        warning: null,
        finishedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The result could not be recorded.";
      try {
        await input.runs.finish(runId, {
          status: "failed",
          error: tailError(`The backup was stored but the result could not be recorded. The object was kept. ${message}`, input.secrets),
          objectKey: key,
          sizeBytes: head.size,
          finishedAt: new Date(),
        });
      } catch {
        // The object is already verified and must stay.
      }
      return {
        outcome: "failed",
        error: tailError(`The backup was stored but the result could not be recorded. The object was kept. ${message}`, input.secrets),
      };
    }

    const skipRetention = timedOut || deadline.signal.aborted || lockFailure || !(await stillHeld());
    if (skipRetention) {
      const warning = timedOut || deadline.signal.aborted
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
        // The success row is already stored.
      }
      return { outcome: "success", objectKey: key, sizeBytes: head.size, warning };
    }

    let warning: string | null = null;
    try {
      const keys = await input.storage.list(input.config.prefix, deadline.signal);
      for (const old of selectKeysToDelete(keys, input.retention, input.config.prefix)) {
        if (old === key) continue;
        await input.storage.remove(old, deadline.signal);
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
