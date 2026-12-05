import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { spawnPgDump } from "@/backup/pgdump";
import {
  BACKUP_FAILURE_WAIT_MS,
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_PREFIX,
  addCalendarMonths,
  backupObjectKey,
  backupReasonEnglish,
  configuredSecrets,
  dueAt,
  formatPgVersion,
  isBackupDue,
  isStaleRunning,
  nextScheduledAt,
  parsePgDumpVersionNum,
  parseRetention,
  pgEnvFromDatabaseUrl,
  providerSafeMessage,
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
    expect(() => backupObjectKey("/gathered-type-insights/", "my db", now)).toThrow(/database name/);
    expect(() => selectKeysToDelete(["prefix/sales_eu-20250101T000000Z.dump"], 1, "prefix", "sales.eu")).toThrow(/database name/);
    const keys = [
      "gathered-type-insights/insights-20260101T000000Z.dump",
      "gathered-type-insights/insights-20260301T000000Z.dump",
      "gathered-type-insights/insights-20260201T000000Z.dump",
      "gathered-type-insights/notes.txt",
      "gathered-type-insights-old/insights-20260101T000000Z.dump",
      "other/insights-20260101T000000Z.dump",
    ];
    expect(selectKeysToDelete(keys, 2, "gathered-type-insights", "insights")).toEqual(["gathered-type-insights/insights-20260101T000000Z.dump"]);
    expect(selectKeysToDelete(keys, 12, "gathered-type-insights", "insights")).toEqual([]);
    expect(selectKeysToDelete(keys, 1, "gathered-type-insights", "insights")).toEqual([
      "gathered-type-insights/insights-20260101T000000Z.dump",
      "gathered-type-insights/insights-20260201T000000Z.dump",
    ]);
    const mixed = [
      "gathered-type-insights/reviewdb-20261205T030405Z.dump",
      "gathered-type-insights/other-20260101T000000Z.dump",
    ];
    expect(selectKeysToDelete(mixed, 1, "gathered-type-insights", "reviewdb")).toEqual([]);
    expect(selectKeysToDelete([...mixed, "gathered-type-insights/reviewdb-20260101T000000Z.dump"], 1, "gathered-type-insights", "reviewdb")).toEqual([
      "gathered-type-insights/reviewdb-20260101T000000Z.dump",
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
    expect(formatPgVersion(190001)).toBe("19.0");
    expect(versionProblem(190000, 190000, false)).toBeNull();
    expect(versionProblem(190100, 190000, false)).toBeNull();
    expect(versionProblem(190000, 190100, false)).toBeNull();
    expect(versionProblem(180400, 190000, false)).toBe("client-older:18.4:19.0");
    expect(versionProblem(null, 190000, true)).toBe("client-missing:19.0");
    expect(versionProblem(null, Number.NaN, false)).toBe("client-missing");
    expect(backupReasonEnglish("interrupted")).toBe("Interrupted before finishing");
    expect(backupReasonEnglish("client-missing:19.0")).toContain("19.0");
    expect(backupReasonEnglish("client-older:18.4:19.0")).toContain("18.4");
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
    expect(launch.env.PGSSLMODE).toBe("verify-full");
    expect(launch.caCertificates?.length).toBeGreaterThan(0);
    const verified = pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal:5433/insights?sslmode=verify-full", { PATH: "/usr/bin" });
    expect(verified.env.PGSSLMODE).toBe("verify-full");
    expect(verified.caCertificates?.length).toBeGreaterThan(0);
    expect(() => pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal/insights?sslmode=verify-ca", { PATH: "/usr/bin" })).toThrow(/CA file is required/);
    expect(() => pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal/insights?sslmode=verify-ca&sslrootcert=system", { PATH: "/usr/bin" })).toThrow(/verify-full/);
    const system = pgEnvFromDatabaseUrl("postgres://insights:p%40ss@db.internal/insights?sslmode=verify-full&sslrootcert=system", { PATH: "/usr/bin" });
    expect(system.env.PGSSLMODE).toBe("verify-full");
    expect(system.env.PGSSLROOTCERT).toBe("system");
    expect(launch.env.DATABASE_URL).toBeUndefined();
    expect(launch.env.BACKUP_S3_SECRET_ACCESS_KEY).toBeUndefined();
    const leaked = "pg_dump failed postgres://insights:p@ss@db.internal:5433/insights password=p@ss secret-key-value";
    const redacted = redactSecrets(leaked, launch.secrets);
    expect(redacted).not.toContain("p@ss");
    expect(redacted).not.toContain("secret-key-value");
    expect(redacted).not.toContain("postgres://insights:");
    const shortSecrets = configuredSecrets({
      DATABASE_URL: "postgres://insights:a%20b@127.0.0.1/insights",
      BACKUP_S3_SECRET_ACCESS_KEY: "xy",
    });
    const shortRedacted = redactSecrets("saw a b and a%20b and xy", shortSecrets);
    expect(shortRedacted).not.toContain("a b");
    expect(shortRedacted).not.toContain("a%20b");
    expect(shortRedacted).not.toContain("xy");
    const provider = Object.assign(new Error("AccessDenied secret-key-value"), { $metadata: { httpStatusCode: 403 } });
    expect(providerSafeMessage(provider, "The storage service rejected the request.")).toBe("The storage service rejected the request.");
  });

  it("inherits the driver’s effective PG environment and keeps TLS verification", () => {
    vi.stubEnv("PGSSLMODE", "verify-full");
    vi.stubEnv("PGPASSWORD", "fixture-env-password");
    vi.stubEnv("PGHOST", "fixture-db.example");
    vi.stubEnv("PGPORT", "6543");
    try {
      const launch = pgEnvFromDatabaseUrl("postgres://fixture-user@/insights");
      expect(launch.env).toMatchObject({
        PGPASSWORD: "fixture-env-password", PGSSLMODE: "verify-full", PGHOST: "fixture-db.example", PGPORT: "6543",
      });
      expect(launch.caCertificates?.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("redacts mixed-case percent encodings and effective trimmed credentials", () => {
    const secrets = configuredSecrets({
      DATABASE_URL: "postgresql://demo:%2fabc@localhost/db",
      BACKUP_S3_SECRET_ACCESS_KEY: " fixture-trimmed ",
    });
    expect(redactSecrets("saw %2fabc and %2Fabc and fixture-trimmed", secrets)).toBe("saw [redacted] and [redacted] and [redacted]");
  });

  it("uses the host, port, socket and TLS settings the driver resolved", () => {
    const dir = mkdtempSync(join(tmpdir(), "backup-ca-"));
    const ca = join(dir, "ca.pem");
    writeFileSync(ca, "backup-test-ca\n");
    const overridden = pgEnvFromDatabaseUrl("postgres://insights:pw@localhost:5432/insights?host=10.1.2.3&port=6543", { PATH: "/usr/bin" });
    expect(overridden.env.PGHOST).toBe("10.1.2.3");
    expect(overridden.env.PGPORT).toBe("6543");
    const socket = pgEnvFromDatabaseUrl("postgres://insights:pw@/insights?host=/var/run/postgresql&port=5433", { PATH: "/usr/bin" });
    expect(socket.env.PGHOST).toBe("/var/run/postgresql");
    expect(socket.env.PGPORT).toBe("5433");
    expect(socket.env.PGSSLMODE).toBe("disable");
    const ipv6 = pgEnvFromDatabaseUrl("postgres://insights:pw@[2001:db8::1]:5433/insights", { PATH: "/usr/bin" });
    expect(ipv6.env.PGHOST).toBe("2001:db8::1");
    expect(ipv6.env.PGPORT).toBe("5433");
    const caMode = pgEnvFromDatabaseUrl(`postgres://insights:pw@db.internal/insights?sslmode=verify-ca&sslrootcert=${ca}`, { PATH: "/usr/bin" });
    expect(caMode.env.PGSSLMODE).toBe("verify-full");
    expect(caMode.env.PGSSLROOTCERT).toBe(ca);
    expect(caMode.env.PGSSLROOTCERT).not.toBe("system");
    const libpqMode = pgEnvFromDatabaseUrl(`postgres://insights:pw@db.internal/insights?sslmode=verify-ca&uselibpqcompat=true&sslrootcert=${ca}`);
    expect(libpqMode.env.PGSSLMODE).toBe("verify-ca");
    rmSync(dir, { recursive: true, force: true });
  });
});

async function pgDumpDiagnostic(env: NodeJS.ProcessEnv): Promise<string> {
  const dump = spawnPgDump(["--format=custom", "--no-owner", "--no-privileges", "--file=/dev/null"], { ...env, PGCONNECT_TIMEOUT: "2" });
  const stderrChunks: Buffer[] = [];
  dump.stderr.on("data", (chunk: Buffer) => stderrChunks.push(Buffer.from(chunk)));
  const timer = setTimeout(() => dump.kill(), 8_000);
  await dump.done;
  clearTimeout(timer);
  return Buffer.concat(stderrChunks).toString("utf8");
}

describe("pg_dump connection arguments", () => {
  it("asks the real client for the resolved TCP, IPv6, socket and verify-full settings", async () => {
    const version = spawnPgDump(["--version"], { PATH: process.env.PATH, HOME: "/tmp", LANG: "C" } as unknown as NodeJS.ProcessEnv);
    const versionText = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      version.stdout.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      version.done.then(() => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    if (!versionText.includes("PostgreSQL")) return;

    const tcp = pgEnvFromDatabaseUrl("postgres://insights:pw@127.0.0.1:1/insights?sslmode=disable", { PATH: process.env.PATH });
    const tcpErr = await pgDumpDiagnostic(tcp.env);
    expect(tcpErr).toMatch(/127\.0\.0\.1/);
    expect(tcpErr).toMatch(/port 1/);

    const ipv6 = pgEnvFromDatabaseUrl("postgres://insights:pw@[2001:db8::1]:1/insights?sslmode=disable", { PATH: process.env.PATH });
    const ipv6Err = await pgDumpDiagnostic(ipv6.env);
    expect(ipv6Err).toContain("2001:db8::1");
    expect(ipv6Err).not.toContain("[2001:db8::1]");

    const socket = pgEnvFromDatabaseUrl("postgres://insights:pw@/insights?host=/var/run/postgresql&port=5433&sslmode=disable", { PATH: process.env.PATH });
    const socketErr = await pgDumpDiagnostic(socket.env);
    expect(socketErr).toContain("/var/run/postgresql");
    expect(socketErr).not.toContain("localhost");

    const tls = pgEnvFromDatabaseUrl("postgres://insights:pw@127.0.0.1:1/insights?sslmode=verify-full&sslrootcert=system", { PATH: process.env.PATH });
    expect(tls.env.PGSSLMODE).toBe("verify-full");
    expect(tls.env.PGSSLROOTCERT).toBe("system");
    const tlsErr = await pgDumpDiagnostic(tls.env);
    expect(tlsErr.toLowerCase()).not.toMatch(/sslrootcert|not supported|only allowed/);
    expect(tlsErr).toMatch(/127\.0\.0\.1|Connection refused|could not connect/i);
  }, 30_000);
});
