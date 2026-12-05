/** Default object-key prefix when BACKUP_S3_PREFIX is unset. */
export const DEFAULT_BACKUP_PREFIX = "gathered-type-insights";

export const BACKUP_TIMEOUT_MS = 60 * 60 * 1000;
export const BACKUP_FAILURE_WAIT_MS = 6 * 60 * 60 * 1000;
export const BACKUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** First due check after startup, so a backup that is already due does not wait a full hour. */
export const BACKUP_INITIAL_DELAY_MS = 30_000;

const DAY_MS = 24 * 60 * 60 * 1000;
const ERROR_LIMIT = 300;

export const FREQUENCIES = ["off", "daily", "weekly", "monthly"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export type BackupTrigger = "schedule" | "manual";

export const REQUIRED_BACKUP_ENV = [
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

export interface StorageConfig {
  configured: boolean;
  missing: string[];
  endpoint?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  region: string;
  prefix: string;
}

export interface PgLaunch {
  env: NodeJS.ProcessEnv;
  databaseName: string;
  secrets: string[];
}

export function isFrequency(value: unknown): value is Frequency {
  return typeof value === "string" && (FREQUENCIES as readonly string[]).includes(value);
}

export function parseFrequency(value: unknown): Frequency | null {
  return isFrequency(value) ? value : null;
}

export function parseRetention(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const number = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isInteger(number) || number < 1 || number > 365) return null;
  return number;
}

export function normalizePrefix(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? "").trim().replace(/^\/+|\/+$/g, "");
  return trimmed || fallback;
}

/** Blank or missing required variables leave the feature inert. */
export function readStorageConfig(env: Record<string, string | undefined>, defaultPrefix = DEFAULT_BACKUP_PREFIX): StorageConfig {
  const missing = REQUIRED_BACKUP_ENV.filter((name) => !env[name]?.trim());
  return {
    configured: missing.length === 0,
    missing: [...missing],
    endpoint: env.BACKUP_S3_ENDPOINT?.trim(),
    bucket: env.BACKUP_S3_BUCKET?.trim(),
    accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID?.trim(),
    secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY?.trim(),
    region: env.BACKUP_S3_REGION?.trim() || "auto",
    prefix: normalizePrefix(env.BACKUP_S3_PREFIX, defaultPrefix),
  };
}

export function storageMissingMessage(): string {
  return "Storage is not configured. Set BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY.";
}

/**
 * The same calendar day next month, clamped to the last day of that month.
 * 31 January becomes 28 February, or 29 February in a leap year.
 */
export function addCalendarMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(date.getUTCDate(), lastDay);
  return new Date(Date.UTC(year, month, day, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
}

/** When the next backup becomes due from the interval alone. Epoch means "due now" (no success yet). */
export function dueAt(frequency: Frequency, lastSuccess: Date | null): Date | null {
  if (frequency === "off") return null;
  if (!lastSuccess) return new Date(0);
  if (frequency === "daily") return new Date(lastSuccess.getTime() + DAY_MS);
  if (frequency === "weekly") return new Date(lastSuccess.getTime() + 7 * DAY_MS);
  return addCalendarMonths(lastSuccess, 1);
}

export interface ScheduleInput {
  frequency: Frequency;
  storageConfigured: boolean;
  lastSuccess: Date | null;
  /** Finished time of the latest failed scheduled run, if any. */
  lastScheduledFailure: Date | null;
  now: Date;
}

/**
 * A failure only delays the schedule when it is newer than the last success.
 * A later success starts the interval over. Manual failures are not passed in.
 */
function blockingFailure(input: ScheduleInput): Date | null {
  const failure = input.lastScheduledFailure;
  if (!failure) return null;
  if (input.lastSuccess && failure.getTime() <= input.lastSuccess.getTime()) return null;
  return failure;
}

/** The next time a scheduled backup may start, or null when backups are off or storage is missing. */
export function nextScheduledAt(input: ScheduleInput): Date | null {
  if (!input.storageConfigured) return null;
  const intervalDue = dueAt(input.frequency, input.lastSuccess);
  if (!intervalDue) return null;
  const failure = blockingFailure(input);
  if (!failure) return intervalDue;
  const waitUntil = new Date(failure.getTime() + BACKUP_FAILURE_WAIT_MS);
  return waitUntil.getTime() > intervalDue.getTime() ? waitUntil : intervalDue;
}

export function isBackupDue(input: ScheduleInput): boolean {
  const next = nextScheduledAt(input);
  return next !== null && next.getTime() <= input.now.getTime();
}

export function safeDatabaseName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || "database";
}

/** `<prefix>/<database>-<YYYYMMDD>T<HHMMSS>Z.dump` in UTC. */
export function backupObjectKey(prefix: string, databaseName: string, now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `${normalizePrefix(prefix, DEFAULT_BACKUP_PREFIX)}/${safeDatabaseName(databaseName)}-${stamp}.dump`;
}

export function backupKeyPattern(prefix: string): RegExp {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}/[A-Za-z0-9_-]+-(\\d{8}T\\d{6}Z)\\.dump$`);
}

/** Oldest matching keys beyond `retention`. Keys that are not backups are never selected. */
export function selectKeysToDelete(keys: string[], retention: number, prefix: string): string[] {
  const pattern = backupKeyPattern(prefix);
  const matched = keys.flatMap((key) => {
    const match = pattern.exec(key);
    return match?.[1] ? [{ key, stamp: match[1] }] : [];
  });
  matched.sort((a, b) => (a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const keep = Math.max(0, retention);
  return matched.slice(0, Math.max(0, matched.length - keep)).map((item) => item.key);
}

/** `pg_dump (PostgreSQL) 19.1` → 190100, comparable with `server_version_num`. */
export function parsePgDumpVersionNum(text: string): number | null {
  const match = /PostgreSQL\)\s+(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(text);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  const patch = Number(match[3] ?? 0);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) return null;
  return major * 10000 + minor * 100 + patch;
}

export function formatPgVersion(versionNum: number): string {
  const major = Math.floor(versionNum / 10000);
  const minor = Math.floor((versionNum % 10000) / 100);
  const patch = versionNum % 100;
  if (patch) return `${major}.${minor}.${patch}`;
  return `${major}.${minor}`;
}

/** Null when the client may dump this server. */
export function versionProblem(clientVersionNum: number | null, serverVersionNum: number, missing: boolean): string | null {
  const server = Number.isInteger(serverVersionNum) && serverVersionNum >= 10000 ? formatPgVersion(serverVersionNum) : null;
  if (missing || clientVersionNum === null) {
    return server
      ? `pg_dump is not available. Install a PostgreSQL client of version ${server} or newer.`
      : "pg_dump is not available.";
  }
  if (!server) return "Could not read the PostgreSQL server version.";
  if (clientVersionNum < serverVersionNum) {
    return `pg_dump ${formatPgVersion(clientVersionNum)} is older than PostgreSQL ${server}. Install a client of version ${server} or newer.`;
  }
  return null;
}

export function isStaleRunning(startedAt: Date, now: Date, timeoutMs: number): boolean {
  return now.getTime() - startedAt.getTime() >= timeoutMs;
}

/** Drop known secrets and connection strings, then keep a short tail for the admin page. */
export function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  const unique = [...new Set(secrets.filter((secret) => secret.length >= 6))];
  unique.sort((a, b) => b.length - a.length);
  for (const secret of unique) out = out.split(secret).join("[redacted]");
  out = out.replace(/postgres(?:ql)?:\/\/[^\s'")]+/gi, "postgres://[redacted]");
  out = out.replace(/\b(PGPASSWORD|password|secret(?:_access_key)?|access[_-]?key(?:_id)?)\s*[=:]\s*\S+/gi, "$1=[redacted]");
  return out;
}

export function tailError(text: string, secrets: string[]): string {
  const redacted = redactSecrets(text, secrets).replace(/\s+/g, " ").trim();
  if (redacted.length <= ERROR_LIMIT) return redacted || "The backup failed.";
  return redacted.slice(-ERROR_LIMIT);
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return "0 B";
  if (size < 1024) return `${Math.round(size)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 10 || Number.isInteger(value) ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatBackupTime(date: Date, locale = "en-US"): string {
  const formatted = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${formatted} UTC`;
}

/**
 * Password goes through the environment, never the argv, and the child does not inherit the
 * rest of the process environment (storage keys and DATABASE_URL stay out of pg_dump).
 */
export function pgEnvFromDatabaseUrl(databaseUrl: string, parent: Record<string, string | undefined> = process.env): PgLaunch {
  const url = new URL(databaseUrl);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, "").split("/")[0] || "") || "postgres";
  const password = decodeURIComponent(url.password);
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV,
    PATH: parent.PATH,
    LANG: parent.LANG || "C",
    HOME: "/tmp",
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGDATABASE: databaseName,
    PGPASSWORD: password,
  };
  if (parent.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = parent.LD_LIBRARY_PATH;
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  const sslrootcert = url.searchParams.get("sslrootcert");
  if (sslrootcert) {
    env.PGSSLROOTCERT = sslrootcert;
  } else if (sslmode === "verify-full" || sslmode === "verify-ca") {
    // Node trusts the system store on its own. libpq does not, unless this is set (PostgreSQL 16+).
    env.PGSSLROOTCERT = "system";
  }
  const secrets = [password, databaseUrl, parent.BACKUP_S3_SECRET_ACCESS_KEY, parent.BACKUP_S3_ACCESS_KEY_ID].filter(
    (value): value is string => Boolean(value),
  );
  return { env, databaseName, secrets };
}
