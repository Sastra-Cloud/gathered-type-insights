"use server";

import { refresh } from "next/cache";
import { runBackup } from "@/backup/service";
import { updateBackupSettings } from "@/backup/store";
import { configuredSecrets, formatBytes, parseFrequency, parseRetention, providerSafeMessage, readStorageConfig, tailError } from "@/backup/logic";
import { msg } from "@/i18n";
import { currentUser } from "@/lib/guard";
import { backupReasonText } from "./backup-reasons";

export interface BackupActionState {
  ok?: boolean;
  message?: string;
}

const storageMissing = () =>
  msg("Storage is not configured. Set BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY.");

async function adminGate(): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await currentUser();
  if (!user) return { ok: false, message: msg("Sign in again to manage backups.") };
  if (!user.admin) return { ok: false, message: msg("Only an admin can manage backups.") };
  return { ok: true };
}

export async function saveBackupSettings(_state: BackupActionState, form: FormData): Promise<BackupActionState> {
  const gate = await adminGate();
  if (!gate.ok) return { message: gate.message };
  const frequency = parseFrequency(form.get("frequency"));
  const retention = parseRetention(form.get("retention"));
  if (!frequency) return { message: msg("Choose off, daily, weekly or monthly.") };
  if (retention === null) return { message: msg("Keep between 1 and 365 backups.") };
  await updateBackupSettings(frequency, retention);
  refresh();
  return { ok: true, message: msg("Backup settings saved.") };
}

/** Admins only. The role is checked here because a server action can be posted directly. */
export async function backupNow(state: BackupActionState): Promise<BackupActionState> {
  void state;
  const gate = await adminGate();
  if (!gate.ok) return { message: gate.message };
  if (!readStorageConfig(process.env).configured) return { message: storageMissing() };
  try {
    const result = await runBackup({ trigger: "manual" });
    refresh();
    if (result.outcome === "already-running") return { message: msg("A backup is already running.") };
    if (result.outcome === "success") {
      const size = formatBytes(result.sizeBytes);
      return {
        ok: true,
        message: result.warning
          ? msg("Backup finished ({size}). {warning}", { size, warning: backupReasonText(result.warning) })
          : msg("Backup finished ({size}).", { size }),
      };
    }
    if (result.outcome === "failed") return { message: backupReasonText(result.error) };
    return { message: msg("The backup failed to start. Check the server log.") };
  } catch (error) {
    const message = providerSafeMessage(error, "The backup could not be completed.");
    console.error(`[backup] manual run failed: ${tailError(message, configuredSecrets(process.env))}`);
    return { message: msg("The backup failed to start. Check the server log.") };
  }
}
