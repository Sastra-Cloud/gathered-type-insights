import { describe, expect, it } from "vitest";
import {
  BACKUP_FAILURE_WAIT_MS,
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_PREFIX,
  addCalendarMonths,
  backupObjectKey,
  dueAt,
  formatPgVersion,
  isBackupDue,
  isStaleRunning,
  nextScheduledAt,
  parsePgDumpVersionNum,
  parseRetention,
  pgEnvFromDatabaseUrl,
  readStorageConfig,
  redactSecrets,
  selectKeysToDelete,
  storageMissingMessage,
  versionProblem,
} from "@/backup/logic";

const now = new Date("2026-06-15T12:00:00.000Z");

describe("backup schedule", () => {
  it("is due immediately when nothing has succeeded, and not when backups are off or storage is missing", () => {
    const base = { frequency: "monthly" as const, storageConfigured: true, lastSuccess: null, lastScheduledFailure: null, now };
    expect(isBackupDue(base)).toBe(true);
    expect(isBackupDue({ ...base, frequency: "off" })).toBe(false);
    expect(isBackupDue({ ...base, storageConfigured: false })).toBe(false);
    expect(nextScheduledAt({ ...base, storageConfigured: false })).toBeNull();
  });

  it("uses a calendar month, including short months and a leap day", () => {
    expect(addCalendarMonths(new Date("2026-01-31T15:04:05.000Z"), 1).toISOString()).toBe("2026-02-28T15:04:05.000Z");
    expect(addCalendarMonths(new Date("2024-01-31T00:00:00.000Z"), 1).toISOString()).toBe("2024-02-29T00:00:00.000Z");
    expect(addCalendarMonths(new Date("2026-03-31T12:00:00.000Z"), 1).toISOString()).toBe("2026-04-30T12:00:00.000Z");
    expect(addCalendarMonths(new Date("2026-12-15T03:00:00.000Z"), 1).toISOString()).toBe("2027-01-15T03:00:00.000Z");
    expect(dueAt("monthly", new Date("2026-01-31T15:04:05.000Z"))?.toISOString()).toBe("2026-02-28T15:04:05.000Z");
  });

  it("waits a day, a week, or until the failure window has passed", () => {
    expect(isBackupDue({ frequency: "daily", storageConfigured: true, lastSuccess: new Date("2026-06-14T13:00:00.000Z"), lastScheduledFailure: null, now })).toBe(false);
    expect(isBackupDue({ frequency: "daily", storageConfigured: true, lastSuccess: new Date("2026-06-14T11:00:00.000Z"), lastScheduledFailure: null, now })).toBe(true);
    expect(isBackupDue({ frequency: "weekly", storageConfigured: true, lastSuccess: new Date("2026-06-09T12:00:00.000Z"), lastScheduledFailure: null, now })).toBe(false);
    expect(isBackupDue({ frequency: "weekly", storageConfigured: true, lastSuccess: new Date("2026-06-08T12:00:00.000Z"), lastScheduledFailure: null, now })).toBe(true);

    const dueSuccess = new Date("2026-06-13T12:00:00.000Z");
    const fiveHoursAgo = new Date(now.getTime() - 5 * 60 * 60 * 1000);
    const sevenHoursAgo = new Date(now.getTime() - (BACKUP_FAILURE_WAIT_MS + 60_000));
    expect(isBackupDue({ frequency: "daily", storageConfigured: true, lastSuccess: dueSuccess, lastScheduledFailure: fiveHoursAgo, now })).toBe(false);
    expect(isBackupDue({ frequency: "daily", storageConfigured: true, lastSuccess: dueSuccess, lastScheduledFailure: sevenHoursAgo, now })).toBe(true);
    const next = nextScheduledAt({ frequency: "daily", storageConfigured: true, lastSuccess: dueSuccess, lastScheduledFailure: fiveHoursAgo, now });
    expect(next?.toISOString()).toBe(new Date(fiveHoursAgo.getTime() + BACKUP_FAILURE_WAIT_MS).toISOString());
  });

  it("ignores a scheduled failure once a later success exists", () => {
    const lastSuccess = new Date("2026-06-10T12:00:00.000Z");
    const earlierFailure = new Date("2026-06-10T11:00:00.000Z");
    expect(isBackupDue({ frequency: "daily", storageConfigured: true, lastSuccess, lastScheduledFailure: earlierFailure, now })).toBe(true);
  });

  it("treats a run as failed once it has been running for the timeout", () => {
    expect(isStaleRunning(new Date(now.getTime() - BACKUP_TIMEOUT_MS), now, BACKUP_TIMEOUT_MS)).toBe(true);
    expect(isStaleRunning(new Date(now.getTime() - BACKUP_TIMEOUT_MS + 1), now, BACKUP_TIMEOUT_MS)).toBe(false);
  });
});

describe("backup objects", () => {
  it("names keys in UTC and deletes only older backup objects past retention", () => {
    expect(backupObjectKey("gathered-type-insights", "insights", new Date("2026-12-05T03:04:05.987Z"))).toBe("gathered-type-insights/insights-20261205T030405Z.dump");
    expect(backupObjectKey("/gathered-type-insights/", "my db", new Date("2026-12-05T03:04:05.987Z"))).toBe("gathered-type-insights/my_db-20261205T030405Z.dump");
    const keys = [
      "gathered-type-insights/insights-20260101T000000Z.dump",
      "gathered-type-insights/insights-20260301T000000Z.dump",
      "gathered-type-insights/insights-20260201T000000Z.dump",
      "gathered-type-insights/notes.txt",
      "gathered-type-insights-old/insights-20260101T000000Z.dump",
      "other/insights-20260101T000000Z.dump",
    ];
    expect(selectKeysToDelete(keys, 2, "gathered-type-insights")).toEqual(["gathered-type-insights/insights-20260101T000000Z.dump"]);
    expect(selectKeysToDelete(keys, 12, "gathered-type-insights")).toEqual([]);
    expect(selectKeysToDelete(keys, 1, "gathered-type-insights")).toEqual([
      "gathered-type-insights/insights-20260101T000000Z.dump",
      "gathered-type-insights/insights-20260201T000000Z.dump",
    ]);
  });

  it("reads storage from the backup variables only", () => {
    expect(readStorageConfig({}).configured).toBe(false);
    expect(readStorageConfig({ BACKUP_S3_ENDPOINT: " ", BACKUP_S3_BUCKET: "b", BACKUP_S3_ACCESS_KEY_ID: "k", BACKUP_S3_SECRET_ACCESS_KEY: "s" }).configured).toBe(false);
    const config = readStorageConfig({
      BACKUP_S3_ENDPOINT: " https://acct.r2.cloudflarestorage.com ",
      BACKUP_S3_BUCKET: "backups",
      BACKUP_S3_ACCESS_KEY_ID: "key",
      BACKUP_S3_SECRET_ACCESS_KEY: "secret",
      BACKUP_S3_PREFIX: "/custom/",
    });
    expect(config).toMatchObject({ configured: true, region: "auto", prefix: "custom", bucket: "backups" });
    expect(readStorageConfig({ BACKUP_S3_ENDPOINT: "https://x", BACKUP_S3_BUCKET: "b", BACKUP_S3_ACCESS_KEY_ID: "k", BACKUP_S3_SECRET_ACCESS_KEY: "s" }).prefix).toBe(DEFAULT_BACKUP_PREFIX);
    expect(storageMissingMessage()).toContain("BACKUP_S3_SECRET_ACCESS_KEY");
    expect(parseRetention("12")).toBe(12);
    expect(parseRetention("0")).toBeNull();
    expect(parseRetention("366")).toBeNull();
    expect(parseRetention("12.5")).toBeNull();
  });
});

describe("pg_dump version and redaction", () => {
  it("accepts an equal or newer client and rejects an older or missing one", () => {
    expect(parsePgDumpVersionNum("pg_dump (PostgreSQL) 19.0\n")).toBe(190000);
    expect(parsePgDumpVersionNum("pg_dump (PostgreSQL) 19.1\n")).toBe(190100);
    expect(formatPgVersion(190100)).toBe("19.1");
    expect(versionProblem(190000, 190000, false)).toBeNull();
    expect(versionProblem(190100, 190000, false)).toBeNull();
    expect(versionProblem(190000, 190100, false)).toMatch(/pg_dump 19.0 is older than PostgreSQL 19.1/);
    expect(versionProblem(null, 190000, true)).toMatch(/pg_dump is not available/);
    expect(versionProblem(null, Number.NaN, false)).toMatch(/not available/);
  });

  it("passes the password only through the environment and strips it from errors", () => {
    const launch = pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal:5433/insights?sslmode=require", {
      PATH: "/usr/bin",
      BACKUP_S3_SECRET_ACCESS_KEY: "secret-key-value",
      BACKUP_S3_ACCESS_KEY_ID: "access-key-id",
    });
    expect(launch.databaseName).toBe("insights");
    expect(launch.env.PGPASSWORD).toBe("p@ss");
    expect(launch.env.PGHOST).toBe("db.internal");
    expect(launch.env.PGPORT).toBe("5433");
    expect(launch.env.PGUSER).toBe("insights");
    expect(launch.env.PGDATABASE).toBe("insights");
    expect(launch.env.PGSSLMODE).toBe("require");
    expect(launch.env.PGSSLROOTCERT).toBeUndefined();
    const verified = pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal:5433/insights?sslmode=verify-full", { PATH: "/usr/bin" });
    expect(verified.env.PGSSLMODE).toBe("verify-full");
    expect(verified.env.PGSSLROOTCERT).toBe("system");
    const caMode = pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal/insights?sslmode=verify-ca", { PATH: "/usr/bin" });
    expect(caMode.env.PGSSLROOTCERT).toBe("system");
    const explicit = pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal/insights?sslmode=verify-full&sslrootcert=/certs/ca.pem", { PATH: "/usr/bin" });
    expect(explicit.env.PGSSLROOTCERT).toBe("/certs/ca.pem");
    expect(launch.env.DATABASE_URL).toBeUndefined();
    expect(launch.env.BACKUP_S3_SECRET_ACCESS_KEY).toBeUndefined();
    const leaked = "pg_dump failed postgres://insights:p@ss@db.internal:5433/insights password=p@ss secret-key-value";
    const redacted = redactSecrets(leaked, launch.secrets);
    expect(redacted).not.toContain("p@ss");
    expect(redacted).not.toContain("secret-key-value");
    expect(redacted).not.toContain("postgres://insights:");
  });
});
