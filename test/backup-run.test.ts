import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { spawnPgDump, type DumpExit, type DumpHandle } from "@/backup/pgdump";
import { readStorageConfig } from "@/backup/logic";
import { executeBackup as runBackupOperation, type BackupLock, type BackupStorage, type RunStore, type SpawnDump } from "@/backup/run";
import { runBackup as runBackupService } from "@/backup/service";
import { backupDetailsEnglish } from "@/backup/reasons";

function displayOutcome(result: Awaited<ReturnType<typeof runBackupOperation>>) {
  if (result.outcome === "failed") return { ...result, error: backupDetailsEnglish(result.error) };
  if (result.outcome === "success" && result.warning) return { ...result, warning: backupDetailsEnglish(result.warning) };
  return result;
}

const executeBackup = async (input: Parameters<typeof runBackupOperation>[0]) => displayOutcome(await runBackupOperation(input));
const runBackup = async (input: Parameters<typeof runBackupService>[0]) => displayOutcome(await runBackupService(input));

const config = readStorageConfig({
  BACKUP_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
  BACKUP_S3_BUCKET: "backups",
  BACKUP_S3_ACCESS_KEY_ID: "access-key-id",
  BACKUP_S3_SECRET_ACCESS_KEY: "secret-access-key",
  BACKUP_S3_PREFIX: "gathered-type-insights",
});

const pgEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: "/usr/bin", PGPASSWORD: "db-password", PGDATABASE: "insights" };
const now = new Date("2026-12-05T03:04:05.000Z");

function ended(stdout: string, exit: DumpExit): DumpHandle {
  return {
    stdout: Readable.from([Buffer.from(stdout)]),
    stderr: Readable.from([Buffer.from(exit.error ? "" : "")]),
    kill() {},
    done: Promise.resolve(exit),
  };
}

function streamDump(options: { stdout?: string; stderr?: string; code?: number | null; error?: NodeJS.ErrnoException; hang?: boolean }): DumpHandle & { killed: boolean } {
  const state = { killed: false, settled: false };
  let finish: (result: DumpExit) => void = () => {};
  const done = new Promise<DumpExit>((resolve) => {
    finish = (result) => {
      if (state.settled) return;
      state.settled = true;
      resolve(result);
    };
  });
  const stdout = options.hang ? new Readable({ read() {} }) : Readable.from([Buffer.from(options.stdout ?? "PGDMP")]);
  const stderr = options.hang ? new Readable({ read() {} }) : Readable.from([Buffer.from(options.stderr ?? "")]);
  if (!options.hang) queueMicrotask(() => finish({ code: options.code ?? 0, signal: null, error: options.error }));
  const handle = {
    stdout,
    stderr,
    killed: false,
    kill() {
      state.killed = true;
      handle.killed = true;
      if (options.hang) {
        stdout.push(null);
        stderr.push(null);
        finish({ code: null, signal: "SIGKILL" });
      }
    },
    done,
  };
  return handle;
}

/** Stdout ends cleanly, and only then does the process exit non-zero. A pipe that ends the upload body would store the bytes. */
function lateFailureDump(): DumpHandle {
  const stdout = new Readable({ read() {} });
  const stderr = new Readable({ read() {} });
  let finish: (result: DumpExit) => void = () => {};
  const done = new Promise<DumpExit>((resolve) => {
    finish = resolve;
  });
  queueMicrotask(() => {
    stderr.push(Buffer.from("late failure"));
    stderr.push(null);
    stdout.once("end", () => {
      setTimeout(() => finish({ code: 1, signal: null }), 30);
    });
    stdout.push(Buffer.from("PGDMP-partial"));
    stdout.push(null);
  });
  return { stdout, stderr, kill() {}, done };
}

function createLock(ok = true) {
  const state = {
    released: false,
    held: true,
    checks: 0,
    stale: 0,
    recorded: [] as Array<{ objectKey: string; sizeBytes: number; warning: string | null }>,
    lose: null as ((error: Error) => void) | null,
  };
  const lock: BackupLock = {
    async tryAcquire() {
      return ok;
    },
    onLost(handler) {
      state.lose = handler;
    },
    async stillHeld() {
      state.checks += 1;
      return state.held;
    },
    async recordSuccess(patch) {
      if (!state.held) return false;
      state.recorded.push(patch);
      return true;
    },
    async failStale() {
      state.stale += 1;
    },
    async release() {
      state.released = true;
    },
  };
  return { lock, state };
}

function createRuns(options?: { fresh?: boolean; server?: number }) {
  const calls: string[] = [];
  const finished: Array<Parameters<RunStore["finish"]>[1]> = [];
  const runs: RunStore = {
    async hasFreshRunning() {
      calls.push("fresh");
      return options?.fresh ?? false;
    },
    async serverVersionNum() {
      return options?.server ?? 190000;
    },
    async start() {
      calls.push("start");
      return 7;
    },
    async finish(_id, patch) {
      finished.push(patch);
    },
  };
  return { runs, calls, finished };
}

function createStorage(options?: {
  failUpload?: boolean;
  size?: number;
  keys?: string[];
  failRemove?: boolean;
  existing?: string[];
  stallVerification?: boolean;
  rejectUpload?: Error;
  sticky?: boolean;
}) {
  const removed: string[] = [];
  const uploaded: string[] = [];
  const completed = new Set<string>();
  const existing = new Set(options?.existing ?? []);
  const owners = new Map<string, string>();
  const stats = { heads: 0, lists: 0 };
  let stamped = "";
  const storage: BackupStorage = {
    async upload(key, body, signal, uploadOptions) {
      uploaded.push(key);
      stamped = uploadOptions?.runId != null ? String(uploadOptions.runId) : "";
      if (options?.rejectUpload) throw options.rejectUpload;
      if (signal.aborted) throw Object.assign(new Error("aborted"), { objectMayExist: false });
      const onAbort = () => {
        body.destroy(new Error("aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        for await (const chunk of body) {
          void chunk;
          if (signal.aborted) throw Object.assign(new Error("aborted"), { objectMayExist: true });
        }
        if (options?.failUpload) {
          owners.set(key, stamped);
          completed.add(key);
          throw Object.assign(new Error("network down"), { objectMayExist: true });
        }
        completed.add(key);
        owners.set(key, stamped);
      } catch (error) {
        if (error && typeof error === "object" && "objectMayExist" in error) throw error;
        throw Object.assign(error instanceof Error ? error : new Error("upload failed"), { objectMayExist: true });
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    },
    async head(key, signal) {
      stats.heads += 1;
      if (signal?.aborted) throw new Error("aborted");
      if (options?.stallVerification && completed.has(key)) {
        await new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error("head stalled")), 30_000);
          const abort = () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          };
          if (signal?.aborted) abort();
          else signal?.addEventListener("abort", abort, { once: true });
        });
      }
      const size = options?.size ?? 1200;
      const owned = owners.get(key) || stamped || null;
      if (options?.sticky && uploaded.includes(key)) return { size, runId: owned };
      if (removed.includes(key)) return null;
      if (completed.has(key)) return { size, runId: owned };
      if (existing.has(key)) return { size, runId: "other-run" };
      return null;
    },
    async list() {
      stats.lists += 1;
      return options?.keys ?? uploaded;
    },
    async remove(key) {
      if (options?.failRemove) throw new Error("delete denied for secret-access-key");
      removed.push(key);
    },
  };
  return { storage, removed, uploaded, completed, stats };
}

function spawnWith(dump: DumpHandle, seen: { args: string[]; env?: NodeJS.ProcessEnv }): SpawnDump {
  return (args, env) => {
    if (args.includes("--version")) return ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null });
    seen.args = args;
    seen.env = env;
    return dump;
  };
}

function input(overrides: Partial<Parameters<typeof executeBackup>[0]>): Parameters<typeof executeBackup>[0] {
  const seen = { args: [] as string[] };
  const dump = streamDump({});
  const { lock } = createLock();
  const { runs } = createRuns();
  const { storage } = createStorage();
  return {
    trigger: "manual",
    now,
    timeoutMs: 2_000,
    config,
    databaseName: "insights",
    pgEnv,
    retention: 2,
    secrets: ["db-password", "secret-access-key"],
    spawn: spawnWith(dump, seen),
    storage,
    lock,
    runs,
    ...overrides,
  };
}

describe("backup run", () => {
  it("streams a successful dump and applies retention", async () => {
    const seen = { args: [] as string[], env: undefined as NodeJS.ProcessEnv | undefined };
    const dump = streamDump({ stdout: "PGDMP-bytes" });
    const storage = createStorage({
      keys: [
        "gathered-type-insights/insights-20260101T000000Z.dump",
        "gathered-type-insights/insights-20260201T000000Z.dump",
        "gathered-type-insights/insights-20261205T030405Z.dump",
        "gathered-type-insights/notes.txt",
        "gathered-type-insights/otherdb-20260101T000000Z.dump",
      ],
    });
    const runs = createRuns();
    const lock = createLock();
    const result = await executeBackup({
      ...input({}),
      spawn: spawnWith(dump, seen),
      storage: storage.storage,
      runs: runs.runs,
      lock: lock.lock,
    });
    expect(result).toMatchObject({ outcome: "success", objectKey: "gathered-type-insights/insights-20261205T030405Z.dump", sizeBytes: 1200 });
    expect(seen.args).toEqual(["--format=custom", "--no-owner", "--no-privileges"]);
    expect(seen.env?.PGPASSWORD).toBe("db-password");
    expect(seen.args.join(" ")).not.toContain("db-password");
    expect(storage.removed).toEqual(["gathered-type-insights/insights-20260101T000000Z.dump"]);
    expect(storage.removed).not.toContain("gathered-type-insights/notes.txt");
    expect(storage.removed).not.toContain("gathered-type-insights/otherdb-20260101T000000Z.dump");
    expect(lock.state.recorded[0]).toMatchObject({ objectKey: "gathered-type-insights/insights-20261205T030405Z.dump", sizeBytes: 1200 });
    expect(runs.finished).toEqual([]);
    expect(lock.state.released).toBe(true);
  });

  it("reports already running without starting a dump", async () => {
    const seen = { args: [] as string[] };
    const lock = createLock(false);
    const runs = createRuns();
    const result = await executeBackup({ ...input({}), spawn: spawnWith(streamDump({}), seen), lock: lock.lock, runs: runs.runs });
    expect(result).toEqual({ outcome: "already-running" });
    expect(seen.args).toEqual([]);
    expect(runs.calls).not.toContain("start");
    expect(lock.state.released).toBe(false);

    const held = createLock(true);
    const fresh = createRuns({ fresh: true });
    const again = await executeBackup({ ...input({}), lock: held.lock, runs: fresh.runs });
    expect(again).toEqual({ outcome: "already-running" });
    expect(fresh.calls).toEqual(["fresh"]);
    expect(held.state.stale).toBe(1);
    expect(held.state.released).toBe(true);
  });

  it("records a pg_dump failure and deletes a partial object", async () => {
    const storage = createStorage();
    const runs = createRuns();
    const dump = streamDump({ code: 1, stderr: "connection failed password=db-password" });
    const result = await executeBackup({
      ...input({}),
      spawn: (args, env) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : (void env, dump)),
      storage: storage.storage,
      runs: runs.runs,
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.error).toContain("exited with code 1");
      expect(result.error).not.toContain("db-password");
    }
    expect(storage.completed.size).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(runs.finished[0]?.status).toBe("failed");
  });

  it("records an upload failure", async () => {
    const storage = createStorage({ failUpload: true });
    const runs = createRuns();
    const result = await executeBackup({ ...input({}), storage: storage.storage, runs: runs.runs });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/Upload failed/);
    expect(storage.removed.length).toBe(1);
  });

  it("rejects an empty object", async () => {
    const storage = createStorage({ size: 0 });
    const result = await executeBackup({ ...input({}), storage: storage.storage });
    expect(result).toMatchObject({ outcome: "failed", error: "The uploaded backup was empty." });
    expect(storage.removed.length).toBe(1);
  });

  it("kills pg_dump and aborts the upload on timeout", async () => {
    const dump = streamDump({ hang: true });
    const storage = createStorage();
    const result = await executeBackup({
      ...input({ timeoutMs: 20 }),
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : dump),
      storage: storage.storage,
    });
    expect(result).toMatchObject({ outcome: "failed" });
    if (result.outcome === "failed") expect(result.error).toMatch(/timed out/);
    expect(dump.killed).toBe(true);
  });

  it("fails clearly when pg_dump is missing or older than the server", async () => {
    const runs = createRuns();
    const missing = await executeBackup({
      ...input({}),
      runs: runs.runs,
      spawn: () => ended("", { code: null, signal: null, error: Object.assign(new Error("spawn pg_dump ENOENT"), { code: "ENOENT" }) }),
    });
    expect(missing.outcome).toBe("failed");
    if (missing.outcome === "failed") expect(missing.error).toMatch(/^client-missing/);

    const sameMajor = createRuns({ server: 190100 });
    const sameStorage = createStorage();
    const allowed = await executeBackup({
      ...input({}),
      runs: sameMajor.runs,
      storage: sameStorage.storage,
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : streamDump({})),
    });
    expect(allowed.outcome).toBe("success");

    const older = createRuns({ server: 200000 });
    const storage = createStorage();
    const result = await executeBackup({
      ...input({}),
      runs: older.runs,
      storage: storage.storage,
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : streamDump({})),
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toBe("client-older:19.0:20.0");
    expect(storage.uploaded).toEqual([]);
  });

  it("keeps a successful backup when retention cannot delete", async () => {
    const storage = createStorage({ failRemove: true, keys: ["gathered-type-insights/insights-20260101T000000Z.dump", "gathered-type-insights/insights-20261205T030405Z.dump"] });
    const runs = createRuns();
    const result = await executeBackup({ ...input({ retention: 1 }), storage: storage.storage, runs: runs.runs });
    expect(result.outcome).toBe("success");
    if (result.outcome === "success") {
      expect(result.warning).toMatch(/Retention could not be applied/);
      expect(result.warning).not.toContain("secret-access-key");
    }
    expect(runs.finished[0]?.status).toBe("success");
  });

  it("does not complete the upload when pg_dump exits non-zero, and confirms the object is gone", async () => {
    const storage = createStorage();
    const dump = streamDump({ code: 1, stderr: "disk full" });
    const result = await executeBackup({
      ...input({}),
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : dump),
      storage: storage.storage,
    });
    expect(result.outcome).toBe("failed");
    expect(storage.completed.size).toBe(0);
    expect(storage.stats.heads).toBeGreaterThanOrEqual(2);
  });

  it("keeps the verified object when the success write fails and does not prune", async () => {
    const oldKey = "gathered-type-insights/insights-20260101T000000Z.dump";
    const newKey = "gathered-type-insights/insights-20261205T030405Z.dump";
    const storage = createStorage({ keys: [oldKey, newKey] });
    const runs = createRuns();
    const lock = createLock();
    lock.lock.recordSuccess = async () => {
      throw new Error("success write failed");
    };
    const result = await executeBackup({ ...input({ retention: 1 }), storage: storage.storage, runs: runs.runs, lock: lock.lock });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.error).toMatch(/ownership could not be confirmed/);
      expect(result.error).toMatch(/kept/);
      expect(result.error).not.toMatch(/no longer held/);
    }
    expect(storage.completed.has(newKey)).toBe(true);
    expect(storage.removed).not.toContain(newKey);
    expect(storage.removed).not.toContain(oldKey);
    expect(storage.stats.lists).toBe(0);
  });

  it("does not record success or prune when the lock is no longer held", async () => {
    const oldKey = "gathered-type-insights/insights-20260101T000000Z.dump";
    const newKey = "gathered-type-insights/insights-20261205T030405Z.dump";
    const storage = createStorage({ keys: [oldKey, newKey] });
    const lock = createLock();
    lock.state.held = false;
    const runs = createRuns();
    const result = await executeBackup({
      ...input({ retention: 1 }),
      storage: storage.storage,
      lock: lock.lock,
      runs: runs.runs,
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.error).toMatch(/lock was lost/);
      expect(result.error).toMatch(/kept/);
    }
    expect(storage.completed.has(newKey)).toBe(true);
    expect(storage.removed).not.toContain(newKey);
    expect(storage.removed).not.toContain(oldKey);
    expect(storage.stats.lists).toBe(0);
    expect(runs.finished.some((patch) => patch.status === "success")).toBe(false);
  });

  it("skips pruning when the lock is lost after success is recorded", async () => {
    const oldKey = "gathered-type-insights/insights-20260101T000000Z.dump";
    const newKey = "gathered-type-insights/insights-20261205T030405Z.dump";
    const storage = createStorage({ keys: [oldKey, newKey] });
    const lock = createLock();
    let checks = 0;
    lock.lock.stillHeld = async () => {
      checks += 1;
      return false;
    };
    const result = await executeBackup({ ...input({ retention: 1 }), storage: storage.storage, lock: lock.lock });
    expect(result.outcome).toBe("success");
    if (result.outcome === "success") expect(result.warning).toMatch(/Retention was skipped/);
    expect(storage.removed).not.toContain(oldKey);
    expect(storage.removed).not.toContain(newKey);
    expect(checks).toBe(1);
    expect(lock.state.recorded).toHaveLength(1);
  });

  it("stops the dump when the lock connection is lost and does not keep a partial object", async () => {
    const dump = streamDump({ hang: true });
    const storage = createStorage();
    const runs = createRuns();
    const lock = createLock();
    const result = await executeBackup({
      ...input({}),
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : dump),
      storage: {
        ...storage.storage,
        async upload(key, body, signal) {
          queueMicrotask(() => lock.state.lose?.(new Error("connection terminated")));
          return storage.storage.upload(key, body, signal);
        },
      },
      lock: lock.lock,
      runs: runs.runs,
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/lock was lost/);
    expect(dump.killed).toBe(true);
    expect(storage.completed.size).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(runs.finished[0]?.status).toBe("failed");
    expect(lock.state.released).toBe(true);
  });

  it("moves to the next second instead of overwriting an existing key", async () => {
    const taken = "gathered-type-insights/insights-20261205T030405Z.dump";
    const next = "gathered-type-insights/insights-20261205T030406Z.dump";
    const storage = createStorage({ existing: [taken], keys: [taken, next] });
    const result = await executeBackup({ ...input({ retention: 2 }), storage: storage.storage });
    expect(result).toMatchObject({ outcome: "success", objectKey: next });
    expect(storage.uploaded).toEqual([next]);
    expect(storage.removed).not.toContain(taken);
  });

  it("does not delete an object the upload never created", async () => {
    const storage = createStorage({ rejectUpload: new Error("connect ECONNREFUSED") });
    const result = await executeBackup({ ...input({}), storage: storage.storage });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/Upload failed/);
    expect(storage.removed).toEqual([]);
  });

  it("reports a partial object that is still present after cleanup", async () => {
    const storage = createStorage({ sticky: true });
    const result = await executeBackup({
      ...input({}),
      storage: storage.storage,
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : streamDump({ code: 1, stderr: "boom" })),
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/still in storage/);
  });

  it("bounds a stalled verification head with the same deadline and keeps the object", async () => {
    const storage = createStorage({ stallVerification: true });
    const started = Date.now();
    const result = await executeBackup({ ...input({ timeoutMs: 80 }), storage: storage.storage });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.error).toMatch(/timed out/);
      expect(result.error).toMatch(/kept/);
    }
    expect(storage.removed).toEqual([]);
    expect(storage.completed.size).toBe(1);
  });

  it("records a failed run when preparation fails before the dump", async () => {
    const runs = createRuns();
    runs.runs.serverVersionNum = async () => {
      throw new Error("server_version_num failed password=db-password");
    };
    const result = await executeBackup({ ...input({ trigger: "schedule" }), runs: runs.runs });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).not.toContain("db-password");
    expect(runs.calls).toContain("start");
    expect(runs.finished[0]?.status).toBe("failed");
    expect(runs.finished[0]?.error).not.toContain("db-password");

    const staleRuns = createRuns();
    const staleLock = createLock();
    staleLock.lock.failStale = async () => {
      throw new Error("stale check failed password=db-password");
    };
    const again = await executeBackup({ ...input({ trigger: "schedule" }), runs: staleRuns.runs, lock: staleLock.lock });
    expect(again.outcome).toBe("failed");
    if (again.outcome === "failed") expect(again.error).not.toContain("db-password");
    expect(staleRuns.calls).toContain("start");
    expect(staleRuns.finished.at(-1)?.status).toBe("failed");
  });

  it("records a failed run when pg_dump is not on PATH", async () => {
    const runs = createRuns();
    const storage = createStorage();
    const result = await executeBackup({
      ...input({}),
      runs: runs.runs,
      storage: storage.storage,
      spawn: spawnPgDump,
      pgEnv: { NODE_ENV: "test", PATH: "/no/such/backup/bin", HOME: "/tmp", PGPASSWORD: "db-password", PGDATABASE: "insights" },
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/^client-missing/);
    expect(runs.calls).toContain("start");
    expect(runs.finished[0]?.status).toBe("failed");
    expect(storage.uploaded).toEqual([]);
  });

  it("does not store an object when pg_dump exits non-zero after stdout has already ended", async () => {
    const storage = createStorage();
    const result = await executeBackup({
      ...input({}),
      storage: storage.storage,
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : lateFailureDump()),
    });
    expect(result.outcome).toBe("failed");
    expect(storage.completed.size).toBe(0);
  });

  it("does not delete another run's object when this upload's outcome is unknown", async () => {
    const key = "gathered-type-insights/insights-20261205T030405Z.dump";
    const removed: string[] = [];
    let planted = false;
    const result = await executeBackup({
      ...input({}),
      storage: {
        async upload() {
          planted = true;
          throw Object.assign(new Error("aborted"), { objectMayExist: true, uploadId: "upload-42" });
        },
        async head(headKey) {
          if (planted && headKey === key) return { size: 80, runId: "999" };
          return null;
        },
        async list() {
          return [];
        },
        async remove(removeKey) {
          removed.push(removeKey);
        },
      },
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.error).toContain(key);
      expect(result.error).toMatch(/Left/);
      expect(result.error).toMatch(/not created by this run/);
    }
    expect(removed).toEqual([]);
  });

  it("names the key and upload id when cleanup cannot confirm the object is gone", async () => {
    const key = "gathered-type-insights/insights-20261205T030405Z.dump";
    let headCalls = 0;
    const result = await executeBackup({
      ...input({}),
      storage: {
        async upload() {
          throw Object.assign(new Error("timed out"), { objectMayExist: true, uploadId: "upload-9" });
        },
        async head() {
          headCalls += 1;
          if (headCalls === 1) return null;
          throw new Error("head timed out");
        },
        async list() {
          return [];
        },
        async remove() {},
      },
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.error).toContain(key);
      expect(result.error).toContain("upload-9");
      expect(result.error).toMatch(/Could not confirm/);
    }
  });

  it("does not start an upload after the lock is already lost", async () => {
    const storage = createStorage();
    const lock = createLock();
    const runs = createRuns();
    runs.runs.serverVersionNum = async () => {
      lock.state.lose?.(new Error("socket closed"));
      return 190000;
    };
    const result = await executeBackup({ ...input({}), storage: storage.storage, lock: lock.lock, runs: runs.runs });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/lock was lost/);
    expect(storage.uploaded).toEqual([]);
  });

  it("takes the lock, reconciles stale runs, then recomputes whether a backup is due", async () => {
    const order: string[] = [];
    const lock = createLock();
    const runs = createRuns();
    lock.lock.failStale = async () => {
      order.push("stale");
    };
    const notDue = await executeBackup({
      ...input({ trigger: "schedule" }),
      lock: lock.lock,
      runs: runs.runs,
      loadSettings: async () => {
        order.push("settings");
        return { frequency: "daily", retention: 4 };
      },
      loadFacts: async () => {
        order.push("facts");
        return { lastSuccess: now, lastScheduledFailure: null };
      },
    });
    expect(order).toEqual(["stale", "settings", "facts"]);
    expect(notDue).toEqual({ outcome: "not-due" });
    expect(runs.calls).not.toContain("start");
    expect(lock.state.released).toBe(true);

    const waiting = await executeBackup({
      ...input({ trigger: "schedule" }),
      loadSettings: async () => ({ frequency: "daily", retention: 4 }),
      loadFacts: async () => ({ lastSuccess: new Date(now.getTime() - 48 * 60 * 60 * 1000), lastScheduledFailure: now }),
    });
    expect(waiting).toEqual({ outcome: "not-due" });

    const due = await executeBackup({
      ...input({ trigger: "schedule" }),
      loadSettings: async () => ({ frequency: "daily", retention: 12 }),
      loadFacts: async () => ({ lastSuccess: null, lastScheduledFailure: null }),
    });
    expect(due.outcome).toBe("success");
  });

  it("records a scheduled failure when the database URL cannot be represented", async () => {
    const runs = createRuns();
    const result = await runBackup({
      trigger: "schedule",
      now,
      env: {
        DATABASE_URL: "postgres://insights:pw@127.0.0.1/insights?sslmode=verify-ca",
        BACKUP_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
        BACKUP_S3_BUCKET: "backups",
        BACKUP_S3_ACCESS_KEY_ID: "access-key-id",
        BACKUP_S3_SECRET_ACCESS_KEY: "secret-access-key",
      },
      runs: runs.runs,
      lock: createLock().lock,
      storage: createStorage().storage,
      loadSettings: async () => ({ frequency: "daily", retention: 1 }),
      loadFacts: async () => ({ lastSuccess: null, lastScheduledFailure: null }),
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/CA file is required/);
    expect(runs.finished[0]?.status).toBe("failed");
    expect(runs.calls).toContain("start");
  });
  it("allows a healthy upload to outlast the cleanup grace period", async () => {
    vi.useFakeTimers();
    try {
      const backend = createStorage();
      const upload = backend.storage.upload;
      backend.storage.upload = async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 31_000));
        return upload(...args);
      };
      const pending = executeBackup(input({ timeoutMs: 3_600_000, storage: backend.storage }));
      await vi.advanceTimersByTimeAsync(31_001);
      expect((await pending).outcome).toBe("success");
      expect(backend.completed.size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops both operations before bounded cleanup and records the known upload ID", async () => {
    vi.useFakeTimers();
    try {
      const backend = createStorage();
      const dump = streamDump({ hang: true });
      const head = backend.storage.head;
      let cancellation: AbortSignal | undefined;
      backend.storage.upload = (_key, _body, signal, options) => {
        cancellation = signal;
        options?.onUploadId?.("pending-upload");
        return new Promise(() => undefined);
      };
      backend.storage.head = (...args) => {
        if (cancellation) {
          expect(dump.killed).toBe(true);
          expect(cancellation.aborted).toBe(true);
        }
        return head(...args);
      };
      const pending = executeBackup(input({ timeoutMs: 100, storage: backend.storage, spawn: spawnWith(dump, { args: [] }) }));
      await vi.advanceTimersByTimeAsync(30_101);
      expect(await pending).toMatchObject({
        outcome: "failed",
        error: expect.stringMatching(/may still finish.*insights-20261205T030405Z\.dump.*pending-upload/),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects unsafe database names before it starts a dump or upload", async () => {
    const backend = createStorage();
    const spawn = vi.fn(input({}).spawn);
    const result = await executeBackup(input({ databaseName: "sales.eu", storage: backend.storage, spawn }));
    expect(result).toMatchObject({ outcome: "failed", error: expect.stringContaining("database name") });
    expect(spawn).not.toHaveBeenCalled();
    expect(backend.uploaded).toEqual([]);
  });

  it("rechecks the lock before each delete, including after listing", async () => {
    const lock = createLock();
    const backend = createStorage();
    backend.storage.list = async () => {
      lock.state.held = false;
      return ["gathered-type-insights/insights-20250401T000000Z.dump", ...backend.uploaded];
    };
    expect(await executeBackup(input({ retention: 1, lock: lock.lock, storage: backend.storage }))).toMatchObject({
      outcome: "success", warning: expect.stringContaining("lock was no longer held"),
    });
    expect(backend.removed).toEqual([]);
  });

  it("skips invalid dump configuration when off and honors failure backoff when enabled", async () => {
    const records = createRuns();
    let frequency: "off" | "daily" = "off";
    const options: Parameters<typeof runBackup>[0] = {
      trigger: "schedule", now,
      env: {
        DATABASE_URL: "postgres://insights:pw@127.0.0.1/insights?sslmode=verify-ca",
        BACKUP_S3_ENDPOINT: "https://storage.example",
        BACKUP_S3_BUCKET: "backup",
        BACKUP_S3_ACCESS_KEY_ID: "fixture-key",
        BACKUP_S3_SECRET_ACCESS_KEY: "fixture-secret",
      },
      runs: records.runs,
      lock: createLock().lock,
      loadSettings: async () => ({ frequency, retention: 1 }),
      loadFacts: async () => ({ lastSuccess: null, lastScheduledFailure: records.finished.at(-1)?.finishedAt ?? null }),
    };
    expect((await runBackup({ ...options, env: { ...options.env, BACKUP_S3_BUCKET: "" } })).outcome).toBe("not-due");
    expect((await runBackup(options)).outcome).toBe("not-due");
    expect(records.finished).toHaveLength(0);
    frequency = "daily";
    expect((await runBackup(options)).outcome).toBe("failed");
    const finished = records.finished[0]!.finishedAt;
    expect((await runBackup({ ...options, now: new Date(finished.getTime() + 3_600_000) })).outcome).toBe("not-due");
    expect(records.finished).toHaveLength(1);
    expect((await runBackup({ ...options, now: new Date(finished.getTime() + 6 * 3_600_000) })).outcome).toBe("failed");
    expect(records.finished).toHaveLength(2);
  });

  it("redacts stderr before the diagnostic tail can cut a credential in half", async () => {
    const suffix = "-private-credential-suffix";
    const secret = "credential-" + "x".repeat(4_000) + suffix;
    const result = await executeBackup(input({
      secrets: [secret],
      spawn: spawnWith(streamDump({ code: 1, stderr: secret + ".".repeat(100) }), { args: [] }),
    }));
    if (result.outcome !== "failed") throw new Error("Expected failed backup");
    expect(result.error).not.toContain(suffix);
  });

});
