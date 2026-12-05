import { afterEach, expect, it, vi } from "vitest";
import { startBackupSchedule, stopBackupSchedule } from "@/backup/schedule";

vi.mock("@/backup/service", () => ({ runScheduledBackup: vi.fn() }));

afterEach(() => {
  stopBackupSchedule();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps the hourly check going when a run throws", async () => {
  vi.useFakeTimers();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const run = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
  expect(() => startBackupSchedule({ run, intervalMs: 1_000, initialDelayMs: 10 })).not.toThrow();
  startBackupSchedule({ run: vi.fn(), intervalMs: 1_000, initialDelayMs: 10 });
  await vi.advanceTimersByTimeAsync(10);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(run).toHaveBeenCalledTimes(2);
  expect(error).toHaveBeenCalled();
});
