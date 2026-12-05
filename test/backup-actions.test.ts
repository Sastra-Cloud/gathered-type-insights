import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backupNow, saveBackupSettings } from "@/app/(dashboard)/account/backup-actions";

const mocks = vi.hoisted(() => ({
  currentUser: vi.fn(),
  runBackup: vi.fn(),
  updateBackupSettings: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/lib/guard", () => ({ currentUser: mocks.currentUser }));
vi.mock("@/backup/service", () => ({ runBackup: mocks.runBackup }));
vi.mock("@/backup/store", () => ({ updateBackupSettings: mocks.updateBackupSettings }));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));

const configured = {
  BACKUP_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
  BACKUP_S3_BUCKET: "backups",
  BACKUP_S3_ACCESS_KEY_ID: "access-key-id",
  BACKUP_S3_SECRET_ACCESS_KEY: "secret-access-key",
};

beforeEach(() => {
  vi.resetAllMocks();
  for (const [key, value] of Object.entries(configured)) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());

function settings(frequency: string, retention: string) {
  const form = new FormData();
  form.set("frequency", frequency);
  form.set("retention", retention);
  return form;
}

it("only lets an admin save backup settings", async () => {
  for (const user of [null, { admin: false }]) {
    mocks.currentUser.mockResolvedValue(user);
    const result = await saveBackupSettings({}, settings("weekly", "4"));
    expect(result.message).toMatch(/Sign in again|Only an admin/);
  }
  expect(mocks.updateBackupSettings).not.toHaveBeenCalled();
  mocks.currentUser.mockResolvedValue({ admin: true });
  expect((await saveBackupSettings({}, settings("yearly", "4"))).message).toMatch(/Choose off/);
  expect((await saveBackupSettings({}, settings("weekly", "0"))).message).toMatch(/1 and 365/);
  expect(mocks.updateBackupSettings).not.toHaveBeenCalled();
  const saved = await saveBackupSettings({}, settings("weekly", "4"));
  expect(saved).toMatchObject({ ok: true });
  expect(mocks.updateBackupSettings).toHaveBeenCalledExactlyOnceWith("weekly", 4);
  expect(mocks.refresh).toHaveBeenCalled();
});

it("only lets an admin start a backup, and not when storage is unset", async () => {
  for (const user of [null, { admin: false }]) {
    mocks.currentUser.mockResolvedValue(user);
    expect((await backupNow({})).message).toMatch(/Sign in again|Only an admin/);
  }
  expect(mocks.runBackup).not.toHaveBeenCalled();
  mocks.currentUser.mockResolvedValue({ admin: true });
  vi.stubEnv("BACKUP_S3_BUCKET", "");
  expect((await backupNow({})).message).toContain("BACKUP_S3_BUCKET");
  expect(mocks.runBackup).not.toHaveBeenCalled();
  vi.stubEnv("BACKUP_S3_BUCKET", "backups");
  mocks.runBackup.mockResolvedValue({ outcome: "already-running" });
  expect((await backupNow({})).message).toMatch(/already running/);
  mocks.runBackup.mockResolvedValue({ outcome: "success", objectKey: "gathered-type-insights/insights-20261205T030405Z.dump", sizeBytes: 2048 });
  expect((await backupNow({})).message).toMatch(/Backup finished/);
  expect(mocks.runBackup).toHaveBeenCalledWith({ trigger: "manual" });
});
