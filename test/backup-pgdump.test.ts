import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";

const calls: unknown[][] = [];

vi.mock("node:child_process", () => ({
  spawn: (...args: unknown[]) => {
    calls.push(args);
    const child = new EventEmitter() as EventEmitter & { stdout: Readable; stderr: Readable; kill: ReturnType<typeof vi.fn>; exitCode: number | null; signalCode: NodeJS.Signals | null; killed: boolean };
    child.stdout = Readable.from([]);
    child.stderr = Readable.from([]);
    child.exitCode = null;
    child.signalCode = null;
    child.killed = false;
    child.kill = vi.fn(() => {
      child.killed = true;
      child.signalCode = "SIGKILL";
      return true;
    });
    queueMicrotask(() => {
      child.exitCode = 0;
      child.emit("exit", 0, null);
    });
    return child;
  },
}));

it("spawns pg_dump without a shell and without putting the password in argv", async () => {
  const { spawnPgDump } = await import("@/backup/pgdump");
  const handle = spawnPgDump(["--format=custom", "--no-owner", "--no-privileges"], { NODE_ENV: "test", PGPASSWORD: "db-password", PGDATABASE: "insights" });
  await handle.done;
  const [command, args, options] = calls[0] as [string, string[], { shell: boolean; env: NodeJS.ProcessEnv }];
  expect(command).toBe("pg_dump");
  expect(args).toEqual(["--format=custom", "--no-owner", "--no-privileges"]);
  expect(options.shell).toBe(false);
  expect(options.env.PGPASSWORD).toBe("db-password");
  expect(args.join(" ")).not.toContain("db-password");
});
