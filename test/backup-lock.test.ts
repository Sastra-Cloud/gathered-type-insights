import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createAdvisoryLock } from "@/backup/service";

class FakeClient extends EventEmitter {
  releaseCalls: Array<Error | undefined> = [];
  queries: string[] = [];
  locked = true;
  held = true;
  failOwnership = false;
  hangUnlock = false;
  hangAcquire = false;
  connection = { stream: new EventEmitter() };
  async query(sql: string): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }> {
    this.queries.push(sql);
    if (sql.includes("pg_try_advisory_lock")) {
      if (this.hangAcquire) return new Promise(() => undefined);
      return { rows: [{ locked: this.locked }] };
    }
    if (sql.includes("pg_advisory_unlock")) {
      if (this.hangUnlock) return new Promise(() => undefined);
      return { rows: [] };
    }
    if (sql.includes("from pg_locks")) {
      if (this.failOwnership) throw new Error("connection reset");
      const matchesThisLock = sql.includes("current_database()")
        && sql.includes("locktype = 'advisory'")
        && sql.includes("pg_backend_pid()")
        && sql.includes("objsubid = 1")
        && sql.includes("classid")
        && sql.includes("objid");
      if (!this.held || !matchesThisLock) return { rows: [] };
      return { rows: [{ ok: 1 }] };
    }
    if (sql.includes("status = 'success'")) return { rows: [], rowCount: 1 };
    if (sql.includes("interrupted")) return { rows: [], rowCount: 1 };
    return { rows: [] };
  }
  release(err?: Error) {
    this.releaseCalls.push(err);
  }
}

describe("backup advisory lock", () => {
  it("discards the client and stops the run when the lock connection errors", async () => {
    const client = new FakeClient();
    const lock = createAdvisoryLock(async () => client);
    const lost: Error[] = [];
    lock.onLost?.((error) => {
      lost.push(error);
    });
    expect(await lock.tryAcquire()).toBe(true);
    expect(await lock.stillHeld()).toBe(true);
    const error = new Error("connection terminated");
    client.emit("error", error);
    expect(lost).toEqual([error]);
    expect(client.releaseCalls).toEqual([error]);
    expect(client.listenerCount("error")).toBe(0);
    expect(await lock.stillHeld()).toBe(false);
    await lock.release();
    expect(client.queries.some((sql) => sql.includes("pg_advisory_unlock"))).toBe(false);
    expect(client.releaseCalls).toEqual([error]);
  });

  it("returns an unlocked client to the pool without the error listener", async () => {
    const client = new FakeClient();
    client.locked = false;
    const lock = createAdvisoryLock(async () => client);
    expect(await lock.tryAcquire()).toBe(false);
    expect(client.releaseCalls).toEqual([undefined]);
    expect(client.listenerCount("error")).toBe(0);
  });

  it("treats a closed socket as a lost lock without waiting for an error event", async () => {
    const client = new FakeClient();
    const lock = createAdvisoryLock(async () => client);
    const lost: Error[] = [];
    lock.onLost?.((error) => lost.push(error));
    expect(await lock.tryAcquire()).toBe(true);
    client.connection.stream.emit("close");
    expect(lost).toHaveLength(1);
    expect(lost[0]?.message).toMatch(/closed/);
    expect(await lock.stillHeld()).toBe(false);
    expect(client.queries.some((sql) => sql.includes("pg_advisory_lock_held"))).toBe(false);
  });

  it("throws when the ownership query fails instead of reporting the lock as free", async () => {
    const client = new FakeClient();
    const lock = createAdvisoryLock(async () => client);
    expect(await lock.tryAcquire()).toBe(true);
    client.failOwnership = true;
    await expect(lock.stillHeld()).rejects.toThrow(/ownership could not be confirmed/);
    await expect(lock.recordSuccess({
      id: 1,
      objectKey: "prefix/insights-20261205T030405Z.dump",
      sizeBytes: 10,
      warning: null,
      finishedAt: new Date(),
    })).rejects.toThrow(/ownership could not be confirmed/);
  });

  it("writes the success row on the lock session and reconciles stale runs there", async () => {
    const client = new FakeClient();
    const lock = createAdvisoryLock(async () => client);
    expect(await lock.tryAcquire()).toBe(true);
    const now = new Date("2026-12-05T03:04:05.000Z");
    await lock.failStale(now, 1000);
    expect(await lock.recordSuccess({
      id: 4,
      objectKey: "prefix/insights-20261205T030405Z.dump",
      sizeBytes: 10,
      warning: null,
      finishedAt: now,
    })).toBe(true);
    expect(client.queries.some((sql) => sql.includes("interrupted") && sql.includes("backup_runs"))).toBe(true);
    expect(client.queries.some((sql) => sql.includes("status = 'success'") && sql.includes("backup_runs"))).toBe(true);
    const ownership = client.queries.find((sql) => sql.includes("from pg_locks"));
    expect(ownership).toMatch(/current_database\(\)/);
    expect(ownership).toMatch(/objsubid = 1/);
  });

  it("bounds a stalled lock query and discards its connection", async () => {
    const client = new FakeClient();
    client.hangAcquire = true;
    const lock = createAdvisoryLock(async () => client, { queryMs: 35 });
    await expect(lock.tryAcquire()).rejects.toThrow(/timed out/);
    expect(client.releaseCalls).toHaveLength(1);
    expect(client.releaseCalls[0]).toBeInstanceOf(Error);
  });

  it("stops waiting for unlock when the release deadline passes", async () => {
    const client = new FakeClient();
    client.hangUnlock = true;
    const lock = createAdvisoryLock(async () => client, { releaseMs: 40 });
    expect(await lock.tryAcquire()).toBe(true);
    const started = Date.now();
    await lock.release();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(client.releaseCalls.length).toBe(1);
  });
});
