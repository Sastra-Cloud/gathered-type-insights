import tls from "node:tls";
import { Client } from "pg";
import { BackupError, backupDetailsEnglish } from "./reasons";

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
  caCertificates?: readonly string[];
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

function assertSafeDatabaseName(name: string): void {
  if (!name || /[^A-Za-z0-9_-]/.test(name)) throw new BackupError("unsafe-database");
}

/** `<prefix>/<database>-<YYYYMMDD>T<HHMMSS>Z.dump` in UTC. */
export function backupObjectKey(prefix: string, databaseName: string, now: Date): string {
  assertSafeDatabaseName(databaseName);
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `${normalizePrefix(prefix, DEFAULT_BACKUP_PREFIX)}/${databaseName}-${stamp}.dump`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `<prefix>/<database-name>-<YYYYMMDD>T<HHMMSS>Z.dump` for this database only. */
export function backupKeyPattern(prefix: string, databaseName: string): RegExp {
  const escapedPrefix = escapeRegExp(normalizePrefix(prefix, DEFAULT_BACKUP_PREFIX));
  assertSafeDatabaseName(databaseName);
  const escapedName = escapeRegExp(databaseName);
  return new RegExp(`^${escapedPrefix}/${escapedName}-(\\d{8}T\\d{6}Z)\\.dump$`);
}

/** Oldest matching keys beyond `retention`. Another database's objects are never selected. */
export function selectKeysToDelete(keys: string[], retention: number, prefix: string, databaseName: string): string[] {
  const pattern = backupKeyPattern(prefix, databaseName);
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

/** `server_version_num` is major * 10000 + minor. Patch numbers are not part of it. */
function pgMajor(versionNum: number): number {
  return Math.floor(versionNum / 10000);
}

export function formatPgVersion(versionNum: number): string {
  const major = pgMajor(versionNum);
  const minor = Math.floor((versionNum % 10000) / 100);
  return `${major}.${minor}`;
}

/**
 * Null when the client may dump this server. Application failures are stable reason codes.
 * Display code maps them to a sentence. Upstream pg_dump text is not a code.
 */
export function versionProblem(clientVersionNum: number | null, serverVersionNum: number, missing: boolean): string | null {
  const server = Number.isInteger(serverVersionNum) && serverVersionNum >= 10000 ? formatPgVersion(serverVersionNum) : null;
  if (missing || clientVersionNum === null) return server ? `client-missing:${server}` : "client-missing";
  if (!server) return "server-version-unknown";
  if (pgMajor(clientVersionNum) < pgMajor(serverVersionNum)) {
    return `client-older:${formatPgVersion(clientVersionNum)}:${server}`;
  }
  return null;
}

export type BackupReason =
  | { kind: "interrupted" }
  | { kind: "client-missing"; version: string | null }
  | { kind: "client-older"; client: string; server: string }
  | { kind: "server-version-unknown" }
  | { kind: "text"; text: string };

/** Stable codes stored in backup_runs. Anything else is upstream detail and stays as written. */
export function readBackupReason(value: string | null | undefined): BackupReason | null {
  if (!value) return null;
  if (value === "interrupted") return { kind: "interrupted" };
  if (value === "client-missing") return { kind: "client-missing", version: null };
  if (value === "server-version-unknown") return { kind: "server-version-unknown" };
  const missing = /^client-missing:(\d+\.\d+)$/.exec(value);
  if (missing?.[1]) return { kind: "client-missing", version: missing[1] };
  const older = /^client-older:(\d+\.\d+):(\d+\.\d+)$/.exec(value);
  if (older?.[1] && older?.[2]) return { kind: "client-older", client: older[1], server: older[2] };
  return { kind: "text", text: value };
}

export function backupReasonEnglish(value: string): string {
  const reason = readBackupReason(value);
  if (!reason || reason.kind === "text") return backupDetailsEnglish(value);
  if (reason.kind === "interrupted") return "Interrupted before finishing";
  if (reason.kind === "server-version-unknown") return "Could not read the PostgreSQL server version.";
  if (reason.kind === "client-missing") {
    return reason.version
      ? `pg_dump is not available. Install a PostgreSQL client of version ${reason.version} or newer.`
      : "pg_dump is not available.";
  }
  return `pg_dump ${reason.client} is older than PostgreSQL ${reason.server}. Install a client of version ${reason.server} or newer.`;
}

export function isStaleRunning(startedAt: Date, now: Date, timeoutMs: number): boolean {
  return now.getTime() - startedAt.getTime() >= timeoutMs;
}

/** Every non-empty secret, plus its URL-encoded form. Empty values are not secrets. */
export function secretVariants(value: string | null | undefined): string[] {
  if (!value) return [];
  const variants = new Set([value]);
  for (const raw of [value, value.trim()]) {
    if (!raw) continue;
    variants.add(raw);
    try {
      variants.add(encodeURIComponent(raw));
    } catch {
      // Lone surrogates cannot be encoded; the raw spelling is already included.
    }
  }
  return [...variants];
}

/** Storage keys, the database URL, its password, and any extra values the caller decoded. */
export function configuredSecrets(env: Record<string, string | undefined>, extra: Array<string | null | undefined> = []): string[] {
  const found: string[] = [];
  const add = (value: string | null | undefined) => {
    for (const variant of secretVariants(value)) found.push(variant);
  };
  add(env.DATABASE_URL);
  add(env.BACKUP_S3_ACCESS_KEY_ID);
  add(env.BACKUP_S3_SECRET_ACCESS_KEY);
  add(env.PGPASSWORD);
  add(env.PGSSLPASSWORD);
  if (env.DATABASE_URL) {
    try {
      const url = new URL(env.DATABASE_URL);
      add(url.password);
      add(decodeURIComponent(url.password));
      for (const key of ["password", "sslpassword"]) {
        for (const value of url.searchParams.getAll(key)) add(value);
      }
    } catch {
      // The raw URL is already included. A URL that cannot be parsed adds nothing further.
    }
  }
  for (const value of extra) add(value);
  return [...new Set(found)];
}

/** Service errors whose body we did not write. Their text is not shown. */
export function isProviderError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "$metadata" in error);
}

export function providerSafeMessage(error: unknown, fallback: string): string {
  if (isProviderError(error)) return fallback;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

/** Drop known secrets and connection strings, then keep a short tail for the admin page. */
export function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  const unique = [...new Set(secrets.filter((secret) => secret.length > 0))];
  unique.sort((a, b) => b.length - a.length);
  if (unique.length) {
    const patterns = unique.map((secret) => escapeRegExp(secret).replace(/%([a-f0-9])([a-f0-9])/gi, (_, a: string, b: string) =>
      `%[${a.toLowerCase()}${a.toUpperCase()}][${b.toLowerCase()}${b.toUpperCase()}]`));
    out = out.replace(new RegExp(patterns.join("|"), "g"), "[redacted]");
  }
  out = out.replace(/postgres(?:ql)?:\/\/[^\s'")]+/gi, "postgres://[redacted]");
  out = out.replace(/\b(PGPASSWORD|password|secret(?:_access_key)?|access[_-]?key(?:_id)?)\s*[=:]\s*\S+/gi, "$1=[redacted]");
  return out;
}

export function tailError(text: string, secrets: string[], limit = ERROR_LIMIT): string {
  const redacted = redactSecrets(text, secrets).replace(/\s+/g, " ").trim();
  if (redacted.length <= limit) return redacted || "The backup failed.";
  return redacted.slice(-limit);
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
 * The child uses the host, port, user, database and TLS strength that node-pg resolves.
 * Password goes through the environment, never argv, and the child does not inherit storage keys.
 * Options libpq cannot represent fail the backup instead of being dropped.
 */
export function pgEnvFromDatabaseUrl(
  databaseUrl: string, parent: Record<string, string | undefined> = process.env, connected?: DriverConnection,
): PgLaunch {
  const queryAt = databaseUrl.indexOf("?");
  const copy = new URLSearchParams(queryAt < 0 ? "" : databaseUrl.slice(queryAt + 1).split("#")[0]);
  const root = copy.getAll("sslrootcert").at(-1);
  const mode = copy.getAll("sslmode").at(-1);
  if (root === "system" && mode !== "verify-full") throw new BackupError("system-root-mode");
  if (mode === "verify-ca" && !root) throw new BackupError("verify-ca-root");

  // pg treats sslrootcert as a filename. The literal system mode is libpq-specific.
  if (root === "system") copy.delete("sslrootcert");
  const url = root === "system" ? `${databaseUrl.slice(0, queryAt)}?${copy}` : databaseUrl;
  const cert = copy.getAll("sslcert").at(-1);
  const key = copy.getAll("sslkey").at(-1);
  const sslPassword = copy.getAll("sslpassword").at(-1);
  for (const option of copy.keys()) {
    if (option.startsWith("ssl") && !["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "sslpassword", "sslnegotiation"].includes(option)) {
      throw new BackupError("tls-unsupported");
    }
  }
  let resolved: DriverConnection;
  try {
    // A real run uses the authenticated session’s effective options. The fallback resolves without connecting.
    resolved = connected ?? driverConnection(new Client({ connectionString: url }));
  } catch (error) {
    if (error instanceof Error && error.message.includes("ENOENT")) throw new BackupError("tls-file");
    throw new BackupError("unsupported-connection");
  }
  if (!resolved.host || /[,\0]/.test(resolved.host) || !resolved.user || !Number.isInteger(resolved.port)
    || resolved.port < 1 || resolved.port > 65535) throw new BackupError("unsupported-connection");
  const databaseName = resolved.database;
  assertSafeDatabaseName(databaseName);

  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV,
    PATH: parent.PATH,
    LANG: parent.LANG || "C",
    HOME: "/tmp",
    PGHOST: resolved.host,
    PGPORT: String(resolved.port),
    PGUSER: resolved.user,
    PGDATABASE: databaseName,
    PGPASSWORD: typeof resolved.password === "string" ? resolved.password : "",
    // An authenticated session has already resolved any pgpass credential.
    PGPASSFILE: "/dev/null",
    PGGSSENCMODE: "disable",
  };
  if (parent.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = parent.LD_LIBRARY_PATH;
  if (resolved.application_name) env.PGAPPNAME = resolved.application_name;
  if (resolved.options) env.PGOPTIONS = resolved.options;
  if (resolved.sslnegotiation) env.PGSSLNEGOTIATION = resolved.sslnegotiation;
  if (cert || key || sslPassword) {
    // pg does not pass sslpassword to its TLS implementation.
    if (!cert || !key || sslPassword) throw new BackupError("tls-unsupported");
    env.PGSSLCERT = cert;
    env.PGSSLKEY = key;
  } else {
    env.PGSSLCERTMODE = "disable";
  }

  const effectiveMode = mode ?? ((["ssl", "sslrootcert", "sslcert", "sslkey"].some((option) => Boolean(copy.get(option)))
    || copy.get("sslnegotiation") === "direct") ? undefined : process.env.PGSSLMODE);
  if (effectiveMode === "verify-ca" && !root) throw new BackupError("verify-ca-root");
  const sslOptions = typeof resolved.ssl === "object" ? resolved.ssl : undefined;
  let caCertificates: readonly string[] | undefined;
  if (resolved.ssl && resolved.host.startsWith("/")) throw new BackupError("tls-unsupported");
  if (!resolved.ssl) {
    env.PGSSLMODE = "disable";
  } else if (sslOptions?.rejectUnauthorized === false) {
    env.PGSSLMODE = "require";
  } else {
    env.PGSSLMODE = sslOptions?.checkServerIdentity ? "verify-ca" : "verify-full";
    if (root && !(root === "system" && connected)) {
      env.PGSSLROOTCERT = root;
    } else if (root === "system") {
      // The already-connected pg session may have read a local file literally named "system".
      if (typeof sslOptions?.ca !== "string") throw new BackupError("tls-unsupported");
      caCertificates = [sslOptions.ca];
    } else {
      const getCACertificates = (tls as typeof tls & { getCACertificates?: (type: "default") => string[] }).getCACertificates;
      caCertificates = getCACertificates?.("default");
      if (!caCertificates?.length) throw new BackupError("tls-unsupported");
    }
  }
  const secrets = configuredSecrets(parent, [env.PGPASSWORD, databaseUrl, sslPassword]);
  return { env, databaseName, secrets, caCertificates };
}

export type DriverConnection = {
  host: string;
  port: number;
  user: string;
  database: string;
  password: string | null;
  ssl: boolean | tls.ConnectionOptions;
  sslnegotiation?: string;
  application_name?: string;
  options?: string;
};

export function driverConnection(client: Client): DriverConnection {
  return (client as Client & { connectionParameters: DriverConnection }).connectionParameters;
}
