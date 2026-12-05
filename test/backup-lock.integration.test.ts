import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { createAdvisoryLock, runBackup, type LockClient } from "@/backup/service";

import { closeDb, pool as applicationPool } from "@/db/client";

const databaseUrl = process.env.VERIFY_DATABASE_URL;
const enabled = Boolean(databaseUrl);

async function withSchema(run: (pool: Pool, schema: string, admin: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString: databaseUrl });
  const schema = `backup_it_${randomUUID().replace(/-/g, "")}`;
  const admin = await pool.connect();
  try {
    await admin.query(`create schema ${schema}`);
    await admin.query(`create table ${schema}.backup_runs (
      id serial primary key,
      status text not null,
      trigger text not null,
      object_key text,
      size_bytes bigint,
      error text,
      warning text,
      started_at timestamptz not null,
      finished_at timestamptz
    )`);
    await admin.query(`create table ${schema}.backup_settings (id int primary key, frequency text, retention int)`);
    await run(pool, schema, admin);
  } finally {
    await admin.query(`drop schema if exists ${schema} cascade`).catch(() => undefined);
    admin.release();
    await pool.end();
  }
}

it.skipIf(!enabled)("records success through the session that holds this advisory lock", async () => {
  await withSchema(async (pool, schema, admin) => {
    let held: PoolClient | undefined;
    const lock = createAdvisoryLock(async () => {
      held = await pool.connect();
      await held.query(`set search_path to ${schema}`);
      return held as unknown as LockClient;
    });
    try {
      expect(await lock.tryAcquire()).toBe(true);
      const inserted = await held!.query<{ id: number }>(
        "insert into backup_runs (status, trigger, started_at) values ('running', 'manual', now()) returning id",
      );
      const id = inserted.rows[0]?.id;
      const locks = await held!.query<{ classid: string; objid: string; objsubid: number }>(
        `select classid::text, objid::text, objsubid
           from pg_locks
          where locktype = 'advisory'
            and pid = pg_backend_pid()
            and granted
            and database = (select oid from pg_database where datname = current_database())`,
      );
      expect(locks.rows).toEqual(expect.arrayContaining([expect.objectContaining({ classid: "1", objid: "2809235323", objsubid: 1 })]));
      expect(await lock.recordSuccess({
        id: id!,
        objectKey: "insights/insights-20261205T030405Z.dump",
        sizeBytes: 12,
        warning: null,
        finishedAt: new Date(),
      })).toBe(true);
      const row = await admin.query<{ status: string }>(`select status from ${schema}.backup_runs where id = $1`, [id]);
      expect(row.rows[0]?.status).toBe("success");
      await held!.query("select pg_advisory_unlock($1)", [7_104_202_619]);
      await held!.query("select pg_try_advisory_lock($1)", [1]);
      expect(await lock.stillHeld()).toBe(false);
    } finally {
      await lock.release();
    }
  });
});

it.skipIf(!enabled)("does not record success after the lock connection closes", async () => {
  await withSchema(async (pool, schema, admin) => {
    let held: PoolClient | undefined;
    const lock = createAdvisoryLock(async () => {
      held = await pool.connect();
      await held.query(`set search_path to ${schema}`);
      return held as unknown as LockClient;
    });
    expect(await lock.tryAcquire()).toBe(true);
    const inserted = await held!.query<{ id: number }>(
      "insert into backup_runs (status, trigger, started_at) values ('running', 'manual', now()) returning id",
    );
    const id = inserted.rows[0]?.id;
    (held as unknown as { connection: { stream: { destroy: () => void } } }).connection.stream.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    let recorded = false;
    try {
      recorded = await lock.recordSuccess({
        id: id!,
        objectKey: "insights/insights-20261205T030405Z.dump",
        sizeBytes: 12,
        warning: null,
        finishedAt: new Date(),
      });
    } catch (error) {
      expect(error instanceof Error ? error.message : "").toMatch(/ownership could not be confirmed/);
    }
    expect(recorded).toBe(false);
    const row = await admin.query<{ status: string }>(`select status from ${schema}.backup_runs where id = $1`, [id]);
    expect(row.rows[0]?.status).not.toBe("success");
  });
});

it.skipIf(!enabled)("uses a dedicated backup session and leaves the application pool untouched", async () => {
  await withSchema(async (_pool, schema, admin) => {
    const url = new URL(databaseUrl!);
    url.searchParams.set("options", `-c search_path=${schema}`);
    vi.stubEnv("DATABASE_URL", url.href);
    const sessionSettings = `select pg_backend_pid() as pid, current_setting('statement_timeout') as timeout,
      current_setting('search_path') as search_path`;
    try {
      await applicationPool().query("set statement_timeout = '2400ms'");
      const before = (await applicationPool().query(sessionSettings)).rows[0];
      let backupPid: number | undefined;
      let metadata: string | null = null;
      const result = await runBackup({
        trigger: "manual",
        env: {
          DATABASE_URL: url.href,
          BACKUP_S3_ENDPOINT: "http://127.0.0.1:1",
          BACKUP_S3_BUCKET: "fixture",
          BACKUP_S3_ACCESS_KEY_ID: "fixture-key",
          BACKUP_S3_SECRET_ACCESS_KEY: "fixture-secret",
        },
        spawn(args) {
          return {
            stdout: Readable.from([args.includes("--version") ? "pg_dump (PostgreSQL) 19.0" : "PGDMP"]),
            stderr: Readable.from([]), done: Promise.resolve({ code: 0, signal: null }), kill() {},
          };
        },
        storage: {
          async upload(_key, body, _signal, options) {
            const { rows } = await admin.query(`select pid from pg_locks
              where locktype = 'advisory' and classid = 1 and objid = 2809235323 and objsubid = 1
                and granted and database = (select oid from pg_database where datname = current_database())`);
            backupPid = rows[0]?.pid;
            for await (const chunk of body) void chunk;
            metadata = String(options?.runId);
          },
          async head() { return metadata ? { size: 5, runId: metadata } : null; },
          async list() { return []; },
          async remove() {},
        },
      });
      expect(result.outcome).toBe("success");
      expect(backupPid).toEqual(expect.any(Number));
      expect(backupPid).not.toBe(before.pid);
      const after = (await applicationPool().query(sessionSettings)).rows[0];
      expect(after).toEqual(before);
      const { rows } = await admin.query(`select status from ${schema}.backup_runs`);
      expect(rows).toEqual([{ status: "success" }]);
    } finally {
      await closeDb();
      vi.unstubAllEnvs();
    }
  });
});
