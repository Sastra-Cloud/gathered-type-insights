import { describe, expect, it, vi } from "vitest";
import { databaseNotReady, whenDatabaseReady } from "@/db/startup";

/** The shape the driver's errors arrive in: the code sits on a nested cause. */
function wrapped(code: string) {
  return new Error("Failed query", { cause: Object.assign(new Error(code), { code }) });
}

describe("waiting for the database at startup", () => {
  it("tells a database that is not up yet from a migration that is wrong", () => {
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "57P03"]) expect(databaseNotReady(wrapped(code))).toBe(true);
    expect(databaseNotReady(wrapped("42P07"))).toBe(false); // relation already exists
    expect(databaseNotReady(wrapped("28P01"))).toBe(false); // wrong password: waiting will not fix it
    expect(databaseNotReady(new Error("anything else"))).toBe(false);
    expect(databaseNotReady(null)).toBe(false);
  });

  it("retries until the database answers", async () => {
    const sleep = vi.fn(async () => {});
    const log = vi.fn();
    const task = vi.fn().mockRejectedValueOnce(wrapped("ENOTFOUND")).mockRejectedValueOnce(wrapped("57P03")).mockResolvedValue("migrated");

    await expect(whenDatabaseReady(task, { sleep, log, delayMs: 5 })).resolves.toBe("migrated");

    expect(task).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("gives up after the last attempt, and at once when waiting cannot help", async () => {
    const sleep = vi.fn(async () => {});
    const down = vi.fn().mockRejectedValue(wrapped("ECONNREFUSED"));
    await expect(whenDatabaseReady(down, { sleep, log: () => {}, attempts: 3 })).rejects.toThrow("Failed query");
    expect(down).toHaveBeenCalledTimes(3);

    const broken = vi.fn().mockRejectedValue(wrapped("42P07"));
    await expect(whenDatabaseReady(broken, { sleep, log: () => {} })).rejects.toThrow("Failed query");
    expect(broken).toHaveBeenCalledTimes(1);
  });
});
