import { readBackupReason } from "@/backup/logic";
import { readBackupDetails, type BackupMessage, type BackupMessageCode } from "@/backup/reasons";
import { msg } from "@/i18n";

/** Translate a stored reason code. Upstream diagnostic text is left as stored. */
export function backupReasonText(value: string): string {
  const details = readBackupDetails(value);
  if (details) return details.map((part) => typeof part === "string" ? part : renderReason(part)).join(" ");
  const reason = readBackupReason(value);
  if (!reason || reason.kind === "text") return value;
  if (reason.kind === "interrupted") return msg("Interrupted before finishing");
  if (reason.kind === "server-version-unknown") return msg("Could not read the PostgreSQL server version.");
  if (reason.kind === "client-missing") {
    return reason.version
      ? msg("pg_dump is not available. Install a PostgreSQL client of version {version} or newer.", { version: reason.version })
      : msg("pg_dump is not available.");
  }
  return msg("pg_dump {client} is older than PostgreSQL {server}. Install a client of version {server} or newer.", {
    client: reason.client,
    server: reason.server,
  });
}

const render: Record<BackupMessageCode, (values?: Record<string, string>) => string> = {
  "timeout": (values) => msg("Backup timed out after {minutes} minutes.", values),
  "storage-stalled": () => msg("Upload failed. The storage request did not finish."),
  "storage-rejected": () => msg("The storage service rejected the request."),
  "upload-failed": () => msg("Upload failed."),
  "lock-lost": () => msg("The database connection holding the backup lock was lost."),
  "lock-unconfirmed": () => msg("Backup lock ownership could not be confirmed."),
  "lock-closed": () => msg("The database connection holding the backup lock closed."),
  "lock-release-timeout": () => msg("The lock release timed out."),
  "retention-unconfirmed": () => msg("Retention was skipped because the lock ownership check failed."),
  "retention-deadline": () => msg("Retention was skipped because the backup deadline passed."),
  "retention-lock-lost": () => msg("Retention was skipped because the backup lock was no longer held."),
  "retention-failed": () => msg("Retention could not be applied."),
  "cleanup-unconfirmed": (values) => msg("Could not confirm that {key} was removed.", values),
  "cleanup-unconfirmed-upload": (values) => msg("Could not confirm that {key} was removed (upload {uploadId}).", values),
  "cleanup-late": (values) => msg("The write may still finish. Check the object at {key}.", values),
  "cleanup-late-upload": (values) => msg("The write may still finish. Check the object at {key} and upload {uploadId}.", values),
  "cleanup-other": (values) => msg("Left {key} in place because it was not created by this run.", values),
  "cleanup-remains": (values) => msg("A partial backup object is still in storage: {key}", values),
  "backup-kept": () => msg("The stored backup was kept."),
  "verification-failed": () => msg("The backup upload finished but could not be verified. The object was kept."),
  "empty-upload": () => msg("The uploaded backup was empty."),
  "key-taken": () => msg("An object with this backup key already exists."),
  "keys-taken": () => msg("A backup object already exists for this second, and the next minute is taken too."),
  "conditional-unsupported": () => msg("This store does not support conditional object creation."),
  "unsafe-database": () => msg("The database name must contain only ASCII letters, numbers, underscores, or hyphens. The backup was not started."),
  "unsupported-connection": () => msg("The database connection settings could not be used for a backup."),
  "system-root-mode": () => msg("sslrootcert=system is valid only with sslmode=verify-full. The backup was not started."),
  "verify-ca-root": () => msg("A CA file is required for sslmode=verify-ca. The backup was not started."),
  "tls-file": () => msg("A TLS file named in the database URL could not be read. The backup was not started."),
  "tls-unsupported": () => msg("The app’s TLS configuration cannot be reproduced by pg_dump. The backup was not started."),
  "db-url": () => msg("DATABASE_URL is not set."),
  "db-timeout": () => msg("The database operation timed out."),
  "run-start-failed": () => msg("The backup could not be started."),
  "run-record-failed": () => msg("Could not record the backup."),
  "schedule-read-failed": () => msg("The backup schedule could not be read."),
  "dump-start-failed": () => msg("pg_dump failed to start."),
  "dump-failed": () => msg("pg_dump failed."),
  "dump-exit": (values) => msg("pg_dump exited with code {code}.", values),
};

function renderReason({ code, values }: BackupMessage): string {
  return render[code](values);
}
