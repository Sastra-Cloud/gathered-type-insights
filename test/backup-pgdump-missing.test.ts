import { expect, it } from "vitest";
import { spawnPgDump } from "@/backup/pgdump";

const missingEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: "/no/such/backup/bin", HOME: "/tmp" };

it("handles a missing pg_dump at spawn time for the version probe and the dump", async () => {
  const crashes: unknown[] = [];
  const onCrash = (error: unknown) => {
    crashes.push(error);
  };
  process.on("uncaughtException", onCrash);
  try {
    const version = spawnPgDump(["--version"], missingEnv);
    const versionExit = await version.done;
    expect(versionExit.error?.code).toBe("ENOENT");

    const dump = spawnPgDump(["--format=custom", "--no-owner", "--no-privileges"], missingEnv);
    const dumpExit = await dump.done;
    expect(dumpExit.error?.code).toBe("ENOENT");

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(crashes).toEqual([]);
  } finally {
    process.removeListener("uncaughtException", onCrash);
  }
});
