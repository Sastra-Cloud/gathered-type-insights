import { and, desc, eq, gt, lte } from "drizzle-orm";
import { pool, db } from "@/db/client";
import { backupRuns, backupSettings } from "@/db/schema";
import {
  isBackupDue,
  isFrequency,
  nextScheduledAt,
  parseRetention,
  readStorageConfig,
  storageMissingMessage,
  DEFAULT_BACKUP_PREFIX,
  type BackupTrigger,
  type Frequency,
} from "./logic";
import type { RunStore } from "./run";

export interface BackupSettingsRow {
  frequency: Frequency;
  retention: number;
}

export async function ensureBackupSettings(): Promise<BackupSettingsRow> {
  await db().insert(backupSettings).values({ id: 1 }).onConflictDoNothing();
  const [row] = await db().select().from(backupSettings).where(eq(backupSettings.id, 1));
  const frequency = isFrequency(row?.frequency) ? row.frequency : "monthly";
  const retention = parseRetention(row?.retention ?? 12) ?? 12;
  return { frequency, retention };
}

export async function backupScheduleFacts(): Promise<{ lastSuccess: Date | null; lastScheduledFailure: Date | null }> {
  const [successes, failures] = await Promise.all([
    db().select({ finishedAt: backupRuns.finishedAt }).from(backupRuns).where(eq(backupRuns.status, "success")).orderBy(desc(backupRuns.finishedAt)).limit(1),
    db()
      .select({ finishedAt: backupRuns.finishedAt })
      .from(backupRuns)
      .where(and(eq(backupRuns.status, "failed"), eq(backupRuns.trigger, "schedule")))
      .orderBy(desc(backupRuns.finishedAt))
      .limit(1),
  ]);
  return { lastSuccess: successes[0]?.finishedAt ?? null, lastScheduledFailure: failures[0]?.finishedAt ?? null };
}

export async function updateBackupSettings(frequency: Frequency, retention: number): Promise<void> {
  const updatedAt = new Date();
  await db()
    .insert(backupSettings)
    .values({ id: 1, frequency, retention, updatedAt })
    .onConflictDoUpdate({ target: backupSettings.id, set: { frequency, retention, updatedAt } });
}

export function createRunStore(): RunStore {
  return {
    async failStale(now, timeoutMs) {
      const cutoff = new Date(now.getTime() - timeoutMs);
      await db()
        .update(backupRuns)
        .set({ status: "failed", error: "Interrupted before finishing", finishedAt: now })
        .where(and(eq(backupRuns.status, "running"), lte(backupRuns.startedAt, cutoff)));
    },
    async hasFreshRunning(now, timeoutMs) {
      const cutoff = new Date(now.getTime() - timeoutMs);
      const rows = await db()
        .select({ id: backupRuns.id })
        .from(backupRuns)
        .where(and(eq(backupRuns.status, "running"), gt(backupRuns.startedAt, cutoff)))
        .limit(1);
      return rows.length > 0;
    },
    async serverVersionNum() {
      const result = await pool().query<{ version: string }>("select current_setting('server_version_num') as version");
      const version = Number(result.rows[0]?.version);
      if (!Number.isInteger(version)) throw new Error("Could not read the PostgreSQL server version.");
      return version;
    },
    async start(trigger: BackupTrigger, now: Date) {
      const [row] = await db().insert(backupRuns).values({ status: "running", trigger, startedAt: now }).returning({ id: backupRuns.id });
      if (!row) throw new Error("Could not record the backup.");
      return row.id;
    },
    async finish(id, patch) {
      await db()
        .update(backupRuns)
        .set({
          status: patch.status,
          error: patch.error ?? null,
          warning: patch.warning ?? null,
          objectKey: patch.objectKey ?? null,
          sizeBytes: patch.sizeBytes ?? null,
          finishedAt: patch.finishedAt,
        })
        .where(eq(backupRuns.id, id));
    },
  };
}

export interface BackupHistoryItem {
  id: number;
  status: string;
  trigger: string;
  startedAt: Date;
  finishedAt: Date | null;
  sizeBytes: number | null;
  error: string | null;
  warning: string | null;
}

export interface BackupView {
  frequency: Frequency;
  retention: number;
  storageConfigured: boolean;
  storageMessage: string | null;
  lastSuccess: { finishedAt: Date; sizeBytes: number | null } | null;
  lastFailure: { finishedAt: Date; error: string | null } | null;
  nextAt: Date | null;
  dueNow: boolean;
  history: BackupHistoryItem[];
}

export async function loadBackupView(env: Record<string, string | undefined> = process.env): Promise<BackupView> {
  const settings = await ensureBackupSettings();
  const config = readStorageConfig(env, DEFAULT_BACKUP_PREFIX);
  const [successes, failures, history] = await Promise.all([
    db()
      .select({ finishedAt: backupRuns.finishedAt, sizeBytes: backupRuns.sizeBytes })
      .from(backupRuns)
      .where(eq(backupRuns.status, "success"))
      .orderBy(desc(backupRuns.finishedAt))
      .limit(1),
    db()
      .select({ finishedAt: backupRuns.finishedAt, error: backupRuns.error })
      .from(backupRuns)
      .where(and(eq(backupRuns.status, "failed"), eq(backupRuns.trigger, "schedule")))
      .orderBy(desc(backupRuns.finishedAt))
      .limit(1),
    db()
      .select({
        id: backupRuns.id,
        status: backupRuns.status,
        trigger: backupRuns.trigger,
        startedAt: backupRuns.startedAt,
        finishedAt: backupRuns.finishedAt,
        sizeBytes: backupRuns.sizeBytes,
        error: backupRuns.error,
        warning: backupRuns.warning,
      })
      .from(backupRuns)
      .orderBy(desc(backupRuns.startedAt))
      .limit(10),
  ]);
  const lastSuccess = successes[0]?.finishedAt ? { finishedAt: successes[0].finishedAt, sizeBytes: successes[0].sizeBytes } : null;
  const lastFailure = failures[0]?.finishedAt ? { finishedAt: failures[0].finishedAt, error: failures[0].error } : null;
  const now = new Date();
  const schedule = {
    frequency: settings.frequency,
    storageConfigured: config.configured,
    lastSuccess: lastSuccess?.finishedAt ?? null,
    lastScheduledFailure: lastFailure?.finishedAt ?? null,
    now,
  };
  // The failure shown beside the setting is the latest failed run of either trigger.
  const [anyFailure] = await db()
    .select({ finishedAt: backupRuns.finishedAt, error: backupRuns.error })
    .from(backupRuns)
    .where(eq(backupRuns.status, "failed"))
    .orderBy(desc(backupRuns.finishedAt))
    .limit(1);
  return {
    ...settings,
    storageConfigured: config.configured,
    storageMessage: config.configured ? null : storageMissingMessage(),
    lastSuccess,
    lastFailure: anyFailure?.finishedAt ? { finishedAt: anyFailure.finishedAt, error: anyFailure.error } : null,
    nextAt: nextScheduledAt(schedule),
    dueNow: isBackupDue(schedule),
    history,
  };
}
