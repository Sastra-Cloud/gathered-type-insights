import { spawn, type ChildProcess } from "node:child_process";
import { PassThrough, Readable } from "node:stream";

export interface DumpExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: NodeJS.ErrnoException;
}

export interface DumpHandle {
  stdout: Readable;
  stderr: Readable;
  kill(): void;
  /** Resolves on exit or a spawn error. Never rejects. */
  done: Promise<DumpExit>;
}

function endQuietly(stream: PassThrough) {
  if (!stream.destroyed && !stream.writableEnded) stream.end();
}

/**
 * Spawn pg_dump with no shell. The error listener is attached in the same turn as spawn, so a
 * missing executable (ENOENT) cannot become an uncaught exception.
 */
export function spawnPgDump(args: string[], env: NodeJS.ProcessEnv): DumpHandle {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdout.on("error", () => undefined);
  stderr.on("error", () => undefined);

  let child: ChildProcess | undefined;
  let settled = false;
  const done = new Promise<DumpExit>((resolve) => {
    const finish = (result: DumpExit) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    try {
      child = spawn("pg_dump", args, {
        env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      const errno = error as NodeJS.ErrnoException;
      endQuietly(stdout);
      endQuietly(stderr);
      finish({ code: null, signal: null, error: errno });
      return;
    }
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);
    child.stdout?.pipe(stdout);
    child.stderr?.pipe(stderr);
    child.on("error", (error: NodeJS.ErrnoException) => {
      endQuietly(stdout);
      endQuietly(stderr);
      finish({ code: null, signal: null, error });
    });
    child.once("exit", (code, signal) => finish({ code, signal }));
  });

  return {
    stdout,
    stderr,
    kill() {
      try {
        if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      } catch {
        // The process already exited, or it never started (for example pg_dump is missing).
      }
    },
    done,
  };
}
