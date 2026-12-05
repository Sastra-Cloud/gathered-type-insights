import { formatBackupTime, formatBytes } from "@/backup/logic";
import { loadBackupView } from "@/backup/store";
import { msg, uiLocale } from "@/i18n";
import { currentUser } from "@/lib/guard";
import { resolveKit } from "@/themes";
import { BackupNowButton, BackupSettingsForm } from "./backup-form";
import { backupReasonText } from "./backup-reasons";

function when(date: Date | null): string {
  return date ? formatBackupTime(date, uiLocale) : msg("None yet");
}

export async function BackupSettings() {
  const me = await currentUser();
  if (!me?.admin) return null;
  const view = await loadBackupView();
  const { Section } = resolveKit(me.theme);
  const next = !view.storageConfigured
    ? null
    : view.frequency === "off"
      ? msg("Backups are off.")
      : view.dueNow
        ? msg("Due now")
        : view.nextAt
          ? formatBackupTime(view.nextAt, uiLocale)
          : msg("Not scheduled");

  return (
    <Section
      title={msg("Database backups")}
      description={msg("A copy of the database is saved on the schedule you choose. Restore is a manual step, described in the README.")}
    >
      <p className="text-muted-foreground mt-3 text-[13px]">
        {msg("Each installation needs its own bucket or its own BACKUP_S3_PREFIX. Retention deletes only backup files for this database under that prefix. It does not use the history table, and it does not delete files for another database.")}
      </p>
      {view.storageMessage ? (
        <p className="text-bad mt-3 text-[13px]">
          {msg("Storage is not configured. Set BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY.")}
        </p>
      ) : null}
      <dl className="mt-3 grid gap-1 text-[13px]">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">{msg("Last successful backup")}</dt>
          <dd>
            {view.lastSuccess
              ? `${formatBackupTime(view.lastSuccess.finishedAt, uiLocale)}${view.lastSuccess.sizeBytes !== null ? ` (${formatBytes(view.lastSuccess.sizeBytes)})` : ""}`
              : msg("None yet")}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">{msg("Last failure")}</dt>
          <dd>{view.lastFailure ? `${when(view.lastFailure.finishedAt)}${view.lastFailure.error ? ` — ${backupReasonText(view.lastFailure.error)}` : ""}` : msg("None yet")}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">{msg("Next backup")}</dt>
          <dd>{next}</dd>
        </div>
      </dl>
      <BackupSettingsForm frequency={view.frequency} retention={view.retention} />
      <BackupNowButton disabled={!view.storageConfigured} />
      <h3 className="mt-5 text-[13px] font-medium">{msg("Recent backups")}</h3>
      {view.history.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-[13px]">{msg("No backups yet.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="mt-2 w-full min-w-[520px] text-[13px]">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1.5 pr-3 text-left font-medium">{msg("When")}</th>
                <th className="px-3 py-1.5 text-left font-medium">{msg("Result")}</th>
                <th className="px-3 py-1.5 text-left font-medium">{msg("Size")}</th>
                <th className="py-1.5 pl-3 text-left font-medium">{msg("Detail")}</th>
              </tr>
            </thead>
            <tbody>
              {view.history.map((run) => (
                <tr key={run.id} className="border-border border-t">
                  <td className="py-2 pr-3">{formatBackupTime(run.startedAt, uiLocale)}</td>
                  <td className="px-3 py-2">{run.status === "success" ? msg("Success") : run.status === "failed" ? msg("Failed") : msg("Running")}</td>
                  <td className="text-ink-2 px-3 py-2">{run.sizeBytes !== null ? formatBytes(run.sizeBytes) : "—"}</td>
                  <td className="text-ink-2 py-2 pl-3">{run.error ? backupReasonText(run.error) : run.warning ? backupReasonText(run.warning) : run.trigger === "schedule" ? msg("Scheduled") : msg("Manual")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
