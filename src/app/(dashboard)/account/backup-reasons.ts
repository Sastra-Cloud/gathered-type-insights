import { readBackupReason } from "@/backup/logic";
import { msg } from "@/i18n";

/** Translate a stored reason code. Upstream diagnostic text is left as stored. */
export function backupReasonText(value: string): string {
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
