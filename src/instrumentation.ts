export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.DATABASE_URL) return;
  const { prepareDatabase } = await import("./db/startup");
  await prepareDatabase();
  const { ensureAdmin } = await import("./lib/bootstrap-admin");
  await ensureAdmin();
  const { startSchedule } = await import("./collect/schedule");
  startSchedule();
}
