import { PassThrough, Readable } from "node:stream";
import {
  backupObjectKey,
  isBackupDue,
  parsePgDumpVersionNum,
  isProviderError,
  selectKeysToDelete,
  tailError,
  versionProblem,
  type BackupTrigger,
  type Frequency,
  type StorageConfig,
} from "./logic";
import type { DumpExit, DumpHandle } from "./pgdump";
import { BackupError, errorDetail, reason, storedBackupDetail, type BackupDetail } from "./reasons";

export interface BackupStorage {
  upload(key: string, body: Readable, signal: AbortSignal, options?: { conditional?: boolean; runId?: number; onUploadId?: (id: string) => void }): Promise<void>;
  head(key: string, signal?: AbortSignal): Promise<{ size: number; runId: string | null } | null>;
  list(prefix: string, signal?: AbortSignal): Promise<string[]>;
  remove(key: string, signal?: AbortSignal): Promise<void>;
}

export interface RunStore {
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

interface PreparedBackup {
  databaseName: string;
  pgEnv: NodeJS.ProcessEnv;
  storage: BackupStorage;
}

interface ExecuteOptions {
  trigger: BackupTrigger;
  now: Date;
  timeoutMs: number;
  config: StorageConfig;
  retention: number;
  secrets: string[];
  spawn: SpawnDump;
  lock: BackupLock;
  runs: RunStore;
  /** Read after the lock is held and stale runs are reconciled. */
  loadSettings?: () => Promise<{ frequency: Frequency; retention: number }>;
  /** Scheduled runs recompute due status from this, under the lock, after reconciliation. */
  loadFacts?: () => Promise<{ lastSuccess: Date | null; lastScheduledFailure: Date | null }>;
}

export type ExecuteInput = ExecuteOptions & (PreparedBackup | {
  prepare: () => Promise<PreparedBackup & { secrets?: string[] }>;
});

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

/** Check with a fresh deadline and delete only an object proven to belong to this run. */
async function removeAndConfirm(
  storage: BackupStorage, key: string, runId: number, uploadId?: string, writeMayStillFinish = false,
): Promise<BackupDetail | null> {
  const signal = AbortSignal.timeout(CLEANUP_DEADLINE_MS);
  const unconfirmed = () => uploadId
    ? reason("cleanup-unconfirmed-upload", { key, uploadId })
    : reason("cleanup-unconfirmed", { key });
  const absent = () => {
    if (!writeMayStillFinish) return null;
    return uploadId ? reason("cleanup-late-upload", { key, uploadId }) : reason("cleanup-late", { key });
  };
  const ownedByUs = (found: { runId: string | null }) => found.runId === String(runId);
  let found: { size: number; runId: string | null } | null;
  try {
    found = await storage.head(key, signal);
    if (!found && !signal.aborted) found = await storage.head(key, signal);
  } catch {
    return unconfirmed();
  }
  if (signal.aborted) return unconfirmed();
  if (!found) return absent();
  if (!ownedByUs(found)) return absent() ?? reason("cleanup-other", { key });
  try {
    await storage.remove(key, signal);
  } catch {
    // The following HEAD determines whether the object remains.
  }
  if (signal.aborted) return unconfirmed();
  try {
    const left = await storage.head(key, signal);
    if (!left) return absent();
    if (!ownedByUs(left)) return absent() ?? reason("cleanup-other", { key });
    return uploadId ? unconfirmed() : reason("cleanup-remains", { key });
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

function dumpFailureMessage(exit: DumpExit, stderr: string): BackupDetail[] {
  if (exit.error?.code === "ENOENT") return ["client-missing"];
  if (exit.error) return [reason("dump-start-failed"), exit.error.message];
  return [reason("dump-exit", { code: String(exit.code ?? "unknown") }), stderr];
}

function timeoutMessage(timeoutMs: number) {
  return reason("timeout", { minutes: String(Math.round(timeoutMs / 60_000)) });
}

/**
 * pg_dump's stdout is not the upload body. A killed process ends that stream cleanly, which would
 * otherwise complete a truncated multipart object. The body ends only after exit code 0.
 */
async function dumpAndUpload(
  input: ExecuteOptions & PreparedBackup,
  key: string,
  signal: AbortSignal,
  stoppers: Set<(error: Error) => void>,
  lockLost: () => Error | null,
  conditional: boolean,
  runId: number,
): Promise<{ ok: true } | { ok: false; error: BackupDetail[]; mayExist: boolean; writeMayStillFinish?: boolean; keyTaken?: boolean; conditionalUnsupported?: boolean; uploadId?: string }> {
  const abort = new AbortController();
  const dump = input.spawn(["--format=custom", "--no-owner", "--no-privileges"], input.pgEnv);
  const body = new PassThrough();
  body.on("error", () => undefined);
  dump.stdout.on("error", () => undefined);
  dump.stdout.pipe(body, { end: false });

  let stderr = "";
  const stderrTask = readStream(dump.stderr)
    .then((text) => {
      stderr = text.trim() ? tailError(text, input.secrets, 4_000) : "";
    })
    .catch(() => undefined);

  let stopReason: "timeout" | "lock" | "upload" | "dump" | null = null;
  let uploadId: string | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined;
  let startGrace!: () => void;
  const stopped = new Promise<{ kind: "grace" }>((resolve) => {
    startGrace = () => { grace = setTimeout(() => resolve({ kind: "grace" }), UPLOAD_SETTLE_GRACE_MS); };
  });
  const failBody = (reason: NonNullable<typeof stopReason>) => {
    if (stopReason) return;
    stopReason = reason;
    dump.kill();
    abort.abort();
    body.destroy(new Error(reason));
    startGrace();
  };

  const stop = () => failBody("lock");
  stoppers.add(stop);
  const onAbort = () => failBody("timeout");
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });

  const uploadTask = Promise.resolve().then(() => input.storage.upload(key, body, abort.signal, {
    conditional, runId, onUploadId: (id) => { uploadId = id; },
  })).catch((error: unknown) => {
    failBody("upload");
    throw error;
  });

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
        if (!abort.signal.aborted) body.end();
        resolve(exit);
      };
      if (abort.signal.aborted || dump.stdout.readableEnded) finishBody();
      else {
        dump.stdout.once("end", finishBody);
        abort.signal.addEventListener("abort", finishBody, { once: true });
      }
    });
  });

  try {
    const settled = await Promise.race([
      Promise.allSettled([uploadTask, exitTask, stderrTask]).then((results) => ({ kind: "done" as const, results })),
      stopped,
    ]);
    const timeout = timeoutMessage(input.timeoutMs);
    if (settled.kind === "grace") {
      const failure = lockLost() ? reason("lock-lost") : signal.aborted ? timeout : reason("storage-stalled");
      return { ok: false, error: [failure], mayExist: true, writeMayStillFinish: true, uploadId };
    }
    const [uploadResult, exitResult] = settled.results;
    const exit = exitResult.status === "fulfilled" ? exitResult.value : null;
    const failure = uploadResult.status === "rejected" ? uploadResult.reason : undefined;
    uploadId ??= uploadIdOf(failure);
    const writeMayStillFinish = flag(failure, "writeOutcomeUnknown");
    const mayExist = uploadResult.status === "fulfilled" || objectMayExist(failure);
    if (flag(failure, "keyTaken") && !signal.aborted && !lockLost()) {
      return { ok: false, error: [reason("key-taken")], mayExist, keyTaken: true, uploadId };
    }
    if (flag(failure, "conditionalUnsupported") && !signal.aborted && !lockLost()) {
      return { ok: false, error: [reason("conditional-unsupported")], mayExist, conditionalUnsupported: true, uploadId };
    }
    let error: BackupDetail[];
    if (lockLost()) error = [reason("lock-lost")];
    else if (signal.aborted) error = [timeout];
    else if (stopReason === "dump") error = exit ? dumpFailureMessage(exit, stderr) : [reason("dump-failed")];
    else if (uploadResult.status === "rejected") {
      error = [reason("upload-failed"), isProviderError(failure) ? reason("storage-rejected") : errorDetail(failure, reason("storage-rejected"))];
    } else if (!exit) error = [reason("dump-start-failed")];
    else return { ok: true };
    return { ok: false, error, mayExist, writeMayStillFinish, uploadId };
  } finally {
    if (grace) clearTimeout(grace);
    signal.removeEventListener("abort", onAbort);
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
  let secrets = input.secrets;
  const stoppers = new Set<(error: Error) => void>();
  const lostSignal = new AbortController();
  let lockFailure: Error | null = null;
  input.lock.onLost?.((error) => {
    if (lockFailure) return;
    lockFailure = error;
    lostSignal.abort();
    for (const stop of stoppers) stop(error);
  });

  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    deadline.abort();
  }, input.timeoutMs);

  const timeout = timeoutMessage(input.timeoutMs);

  async function recordFailure(...parts: BackupDetail[]): Promise<BackupOutcome> {
    const error = storedBackupDetail(parts, secrets);
    try {
      if (!acquired && runId === null) return { outcome: "failed", error };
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
      return await recordFailure(reason("lock-unconfirmed"), errorDetail(error, reason("run-start-failed")));
    }
    if (!acquired) return { outcome: "already-running" };

    let retention = input.retention;
    try {
      await input.lock.failStale(input.now, input.timeoutMs);
      if (input.loadSettings) {
        const settings = await input.loadSettings();
        retention = settings.retention;
        if (input.trigger === "schedule") {
          if (settings.frequency === "off") return { outcome: "not-due" };
          const facts = await input.loadFacts?.();
          if (!facts) throw new BackupError("schedule-read-failed");
          if (!isBackupDue({ frequency: settings.frequency, storageConfigured: true, ...facts, now: input.now })) {
            return { outcome: "not-due" };
          }
        }
      }
      if (await input.runs.hasFreshRunning(input.now, input.timeoutMs)) return { outcome: "already-running" };
      runId = await input.runs.start(input.trigger, input.now);
    } catch (error) {
      return await recordFailure(errorDetail(error, reason("run-start-failed")));
    }

    if (lockFailure) return await recordFailure(reason("lock-lost"));
    if (timedOut) return await recordFailure(timeout);

    let job: ExecuteOptions & PreparedBackup;
    try {
      const prepared = "prepare" in input ? await input.prepare() : input;
      if ("secrets" in prepared && prepared.secrets) secrets = prepared.secrets;
      job = { ...input, ...prepared, secrets };
      backupObjectKey(input.config.prefix, job.databaseName, input.now);
    } catch (error) {
      return await recordFailure(errorDetail(error, reason("run-start-failed")));
    }

    let client: { versionNum: number | null; missing: boolean };
    try {
      client = await readClientVersion(job.spawn, job.pgEnv, stoppers, deadline.signal);
    } catch (error) {
      return await recordFailure(errorDetail(error, reason("dump-start-failed")));
    }
    if (lockFailure) return await recordFailure(reason("lock-lost"));
    if (timedOut || deadline.signal.aborted) return await recordFailure(timeout);

    let serverVersionNum: number;
    try {
      serverVersionNum = await input.runs.serverVersionNum();
    } catch (error) {
      return await recordFailure(errorDetail(error, reason("run-start-failed")));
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
        if (deadline.signal.aborted) throw new BackupError("timeout", timeout.values);
        key = backupObjectKey(input.config.prefix, job.databaseName, when);
        const existing = await job.storage.head(key, operationSignal(deadline.signal));
        if (existing) {
          when = new Date(when.getTime() + 1000);
          continue;
        }
        // A HeadObject miss is not a claim. Do not upload once the lock is already gone.
        if (lockFailure) break;
        dumped = await dumpAndUpload(job, key, deadline.signal, stoppers, () => lockFailure, conditional, startedId);
        if (dumped.ok || (!dumped.keyTaken && !(dumped.conditionalUnsupported && conditional && !dumped.mayExist))) break;
        if (!dumped.ok && dumped.conditionalUnsupported && conditional && !dumped.mayExist) conditional = false;
        else when = new Date(when.getTime() + 1000);
        dumped = null;
      }
      if (!dumped && lockFailure) return await recordFailure(reason("lock-lost"));
      if (!dumped) throw new BackupError("keys-taken");
    } catch (error) {
      const detail = isProviderError(error) ? reason("storage-rejected") : errorDetail(error, reason("run-start-failed"));
      return await recordFailure(timedOut ? timeout : detail);
    }

    if (!dumped.ok) {
      const extra = dumped.mayExist
        ? await removeAndConfirm(job.storage, key, startedId, dumped.uploadId, dumped.writeMayStillFinish)
        : null;
      return await recordFailure(...dumped.error, ...(extra ? [extra] : []));
    }

    let head: { size: number; runId: string | null } | null;
    try {
      head = await job.storage.head(key, operationSignal(deadline.signal));
    } catch (error) {
      if (timedOut) return await recordFailure(timeout, reason("backup-kept"));
      const detail = isProviderError(error) ? reason("storage-rejected") : errorDetail(error, reason("storage-rejected"));
      return await recordFailure(reason("verification-failed"), detail);
    }
    if (head && head.runId !== String(startedId)) {
      return await recordFailure(reason("cleanup-other", { key }));
    }
    if (!head || head.size <= 0) {
      const extra = await removeAndConfirm(job.storage, key, startedId);
      return await recordFailure(reason("empty-upload"), ...(extra ? [extra] : []));
    }

    if (timedOut || lockFailure) return await recordFailure(timedOut ? timeout : reason("lock-lost"), reason("backup-kept"));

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
      const detail = error instanceof BackupError ? [] : [errorDetail(error, reason("lock-unconfirmed"))];
      return await recordFailure(reason("lock-unconfirmed"), ...detail, reason("backup-kept"));
    }
    if (!recorded) return await recordFailure(reason("lock-lost"), reason("backup-kept"));

    const retentionSignal = AbortSignal.any([deadline.signal, lostSignal.signal]);
    async function confirmRetentionLock() {
      if (timedOut) throw new BackupError("retention-deadline");
      if (lockFailure) throw new BackupError("retention-lock-lost");
      let held: boolean;
      try {
        held = await input.lock.stillHeld();
      } catch {
        throw new BackupError("retention-unconfirmed");
      }
      if (timedOut) throw new BackupError("retention-deadline");
      if (!held || lockFailure) throw new BackupError("retention-lock-lost");
    }

    let warning: string | null = null;
    try {
      await confirmRetentionLock();
      const keys = await job.storage.list(input.config.prefix, operationSignal(retentionSignal));
      if (lockFailure) throw new BackupError("retention-lock-lost");
      for (const old of selectKeysToDelete(keys, retention, input.config.prefix, job.databaseName)) {
        if (old === key) continue;
        await confirmRetentionLock();
        await job.storage.remove(old, operationSignal(retentionSignal));
      }
    } catch (error) {
      const detail = timedOut ? [reason("retention-deadline")] : lockFailure ? [reason("retention-lock-lost")]
        : error instanceof BackupError ? [error.reason]
          : [reason("retention-failed"), isProviderError(error) ? reason("storage-rejected") : errorDetail(error, reason("storage-rejected"))];
      warning = storedBackupDetail(detail, secrets);
      try {
        await input.runs.finish(runId, { status: "success", objectKey: key, sizeBytes: head.size, warning, finishedAt });
      } catch {
        // The backup already succeeded on the lock session.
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
