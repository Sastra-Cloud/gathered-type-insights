import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { expect, it } from "vitest";
import { createAdvisoryLock, type LockClient } from "@/backup/service";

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
    await lock.release();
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
