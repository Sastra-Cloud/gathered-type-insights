import { createHmac, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it } from "vitest";

// Run against the isolated, migrated image database and its bootstrap admin.
const url = process.env.VERIFY_APP_URL;
const databaseUrl = process.env.VERIFY_DATABASE_URL;
const secret = process.env.VERIFY_AUTH_SECRET;
const adminPassword = process.env.VERIFY_ADMIN_PASSWORD;
const enabled = Boolean(url && databaseUrl && secret && adminPassword);

it.skipIf(!enabled)("persists consecutive failures, enforces a 15-minute pause and clears on success", async () => {
  const db = new Pool({ connectionString: databaseUrl });
  const email = `${randomUUID()}@example.com`;
  const admin = "admin@example.com";
  const key = (email: string) => createHmac("sha256", secret!).update(email).digest("hex");
  let address = 0;
  const attempt = async (email: string, password = "invalid-password") => {
    const result = await fetch(`${url}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin: url!, "content-type": "application/json", "x-real-ip": `203.0.113.${++address}` },
      body: JSON.stringify({ email, password }),
    });
    await result.text();
    return result.status;
  };
  const read = async (email: string) => (await db.query(
    "SELECT failures, extract(epoch FROM paused_until - now())::int AS seconds FROM sign_in_failures WHERE email_key = $1",
    [key(email)],
  )).rows[0];

  try {
    for (let failures = 1; failures <= 20; failures++) {
      expect(await attempt(failures % 2 ? email : email.toUpperCase())).toBe(401);
      expect((await read(email)).failures).toBe(failures);
    }
    expect((await read(email)).seconds).toBeGreaterThanOrEqual(895);
    expect((await read(email)).seconds).toBeLessThanOrEqual(900);
    expect(await attempt(email)).toBe(429);
    expect((await read(email)).failures).toBe(20);

    await db.query("UPDATE sign_in_failures SET paused_until = now() - interval '1 second' WHERE email_key = $1", [key(email)]);
    expect(await attempt(email)).toBe(401);
    expect(await read(email)).toEqual({ failures: 1, seconds: null });

    expect(await attempt(admin)).toBe(401);
    expect((await read(admin)).failures).toBeGreaterThan(0);
    expect(await attempt(admin, adminPassword)).toBe(200);
    expect(await read(admin)).toBeUndefined();
  } finally {
    await db.query("DELETE FROM sign_in_failures WHERE email_key = $1", [key(email)]);
    await db.end();
  }
}, 30_000);
