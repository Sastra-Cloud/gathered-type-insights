import { connection } from "next/server";
import { pool } from "@/db/client";

/** For the host's health check: 200 only when the database answers. */
export async function GET() {
  await connection();
  try {
    await pool().query("select 1");
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
