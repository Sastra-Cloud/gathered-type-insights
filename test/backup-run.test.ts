import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { spawnPgDump, type DumpExit, type DumpHandle } from "@/backup/pgdump";
import { readStorageConfig } from "@/backup/logic";
import { executeBackup, type BackupLock, type BackupStorage, type RunStore, type SpawnDump } from "@/backup/run";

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

function createLock(ok = true) {
  const state = {
    released: false,
    held: true,
    checks: 0,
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
    async failStale() {
      calls.push("failStale");
    },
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
  const stats = { heads: 0, lists: 0 };
  const storage: BackupStorage = {
    async upload(key, body, signal) {
      uploaded.push(key);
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
        if (options?.failUpload) throw Object.assign(new Error("network down"), { objectMayExist: true });
        completed.add(key);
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
      if (options?.sticky && uploaded.includes(key)) return { size: options.size ?? 1200 };
      if (removed.includes(key)) return null;
      if (completed.has(key) || existing.has(key)) return { size: options?.size ?? 1200 };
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
    expect(runs.finished[0]?.status).toBe("success");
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
    expect(fresh.calls).toEqual(["failStale", "fresh"]);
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
    expect(storage.removed.length).toBe(1);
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
    if (missing.outcome === "failed") expect(missing.error).toMatch(/not available/);

    const older = createRuns({ server: 190100 });
    const storage = createStorage();
    const result = await executeBackup({
      ...input({}),
      runs: older.runs,
      storage: storage.storage,
      spawn: (args) => (args.includes("--version") ? ended("pg_dump (PostgreSQL) 19.0\n", { code: 0, signal: null }) : streamDump({})),
    });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/older than PostgreSQL 19.1/);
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
    runs.runs.finish = async (_id, patch) => {
      runs.finished.push(patch);
      if (patch.status === "success") throw new Error("success write failed");
    };
    const result = await executeBackup({ ...input({ retention: 1 }), storage: storage.storage, runs: runs.runs });
    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.error).toMatch(/object was kept/);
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
      return checks === 1;
    };
    const result = await executeBackup({ ...input({ retention: 1 }), storage: storage.storage, lock: lock.lock });
    expect(result.outcome).toBe("success");
    if (result.outcome === "success") expect(result.warning).toMatch(/Retention was skipped/);
    expect(storage.removed).not.toContain(oldKey);
    expect(storage.removed).not.toContain(newKey);
    expect(checks).toBe(2);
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
    expect(storage.removed.length).toBe(1);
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

    const stale = createRuns();
    stale.runs.failStale = async () => {
      throw new Error("stale check failed password=db-password");
    };
    const again = await executeBackup({ ...input({ trigger: "schedule" }), runs: stale.runs });
    expect(again.outcome).toBe("failed");
    if (again.outcome === "failed") expect(again.error).not.toContain("db-password");
    expect(stale.calls).toContain("start");
    expect(stale.finished.at(-1)?.status).toBe("failed");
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
    if (result.outcome === "failed") expect(result.error).toMatch(/not available/);
    expect(runs.calls).toContain("start");
    expect(runs.finished[0]?.status).toBe("failed");
    expect(storage.uploaded).toEqual([]);
  });
});
