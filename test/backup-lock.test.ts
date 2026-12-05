import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createAdvisoryLock } from "@/backup/service";

class FakeClient extends EventEmitter {
  releaseCalls: Array<Error | undefined> = [];
  queries: string[] = [];
  locked = true;
  held = true;
  async query(sql: string) {
    this.queries.push(sql);
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: this.locked }] };
    if (sql.includes("pg_advisory_lock_held")) return { rows: [{ held: this.held }] };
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
});
