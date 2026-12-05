import { tailError } from "./logic";

export const backupMessages = {
  timeout: "Backup timed out after {minutes} minutes.",
  "storage-stalled": "Upload failed. The storage request did not finish.",
  "storage-rejected": "The storage service rejected the request.",
  "upload-failed": "Upload failed.",
  "lock-lost": "The database connection holding the backup lock was lost.",
  "lock-unconfirmed": "Backup lock ownership could not be confirmed.",
  "lock-closed": "The database connection holding the backup lock closed.",
  "lock-release-timeout": "The lock release timed out.",
  "retention-unconfirmed": "Retention was skipped because the lock ownership check failed.",
  "retention-deadline": "Retention was skipped because the backup deadline passed.",
  "retention-lock-lost": "Retention was skipped because the backup lock was no longer held.",
  "retention-failed": "Retention could not be applied.",
  "cleanup-unconfirmed": "Could not confirm that {key} was removed.",
  "cleanup-unconfirmed-upload": "Could not confirm that {key} was removed (upload {uploadId}).",
  "cleanup-late": "The write may still finish. Check the object at {key}.",
  "cleanup-late-upload": "The write may still finish. Check the object at {key} and upload {uploadId}.",
  "cleanup-other": "Left {key} in place because it was not created by this run.",
  "cleanup-remains": "A partial backup object is still in storage: {key}",
  "backup-kept": "The stored backup was kept.",
  "verification-failed": "The backup upload finished but could not be verified. The object was kept.",
  "empty-upload": "The uploaded backup was empty.",
  "key-taken": "An object with this backup key already exists.",
  "keys-taken": "A backup object already exists for this second, and the next minute is taken too.",
  "conditional-unsupported": "This store does not support conditional object creation.",
  "unsafe-database": "The database name must contain only ASCII letters, numbers, underscores, or hyphens. The backup was not started.",
  "unsupported-connection": "The database connection settings could not be used for a backup.",
  "system-root-mode": "sslrootcert=system is valid only with sslmode=verify-full. The backup was not started.",
  "verify-ca-root": "A CA file is required for sslmode=verify-ca. The backup was not started.",
  "tls-file": "A TLS file named in the database URL could not be read. The backup was not started.",
  "tls-unsupported": "The app’s TLS configuration cannot be reproduced by pg_dump. The backup was not started.",
  "db-url": "DATABASE_URL is not set.",
  "db-timeout": "The database operation timed out.",
  "run-start-failed": "The backup could not be started.",
  "run-record-failed": "Could not record the backup.",
  "schedule-read-failed": "The backup schedule could not be read.",
  "dump-start-failed": "pg_dump failed to start.",
  "dump-failed": "pg_dump failed.",
  "dump-exit": "pg_dump exited with code {code}.",
} as const;

export type BackupMessageCode = keyof typeof backupMessages;
export type BackupMessage = { code: BackupMessageCode; values?: Record<string, string> };
export type BackupDetail = BackupMessage | string;

export function reason(code: BackupMessageCode, values?: Record<string, string>): BackupMessage {
  return { code, ...(values ? { values } : {}) };
}

function inEnglish({ code, values }: BackupMessage): string {
  return backupMessages[code].replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? "");
}

export class BackupError extends Error {
  readonly reason: BackupMessage;
  constructor(code: BackupMessageCode, values?: Record<string, string>, options?: ErrorOptions) {
    const message = reason(code, values);
    super(inEnglish(message), options);
    this.reason = message;
  }
}

export function errorDetail(error: unknown, fallback: BackupMessage): BackupDetail {
  if (error instanceof BackupError) return error.reason;
  return error instanceof Error && error.message ? error.message : fallback;
}

const PREFIX = "backup-reasons:";

export function storedBackupDetail(parts: BackupDetail[], secrets: string[]): string {
  const safe = parts.filter(Boolean).map((part) => typeof part === "string" ? tailError(part, secrets) : {
    code: part.code,
    values: Object.fromEntries(Object.entries(part.values ?? {}).map(([key, value]) => [key, tailError(value, secrets, 2048)])),
  });
  if (safe.length === 1 && typeof safe[0] === "string") return safe[0];
  return PREFIX + JSON.stringify(safe);
}

export function readBackupDetails(text: string): BackupDetail[] | null {
  if (!text.startsWith(PREFIX)) return null;
  try {
    const parts: unknown = JSON.parse(text.slice(PREFIX.length));
    if (!Array.isArray(parts)) return null;
    return parts.filter((part): part is BackupDetail => typeof part === "string" || Boolean(
      part && Object.hasOwn(backupMessages, part.code)
      && part.values && Object.values(part.values).every((value) => typeof value === "string"),
    ));
  } catch {
    return null;
  }
}

export function backupDetailsEnglish(text: string): string {
  return readBackupDetails(text)?.map((part) => typeof part === "string" ? part : inEnglish(part)).join(" ") ?? text;
}
