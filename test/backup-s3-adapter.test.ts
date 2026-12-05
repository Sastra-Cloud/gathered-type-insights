import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { Readable } from "node:stream";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import type { StorageConfig } from "@/backup/logic";
import { executeBackup } from "@/backup/run";
import { backupDetailsEnglish } from "@/backup/reasons";
import { createS3Storage } from "@/backup/s3";

interface StubControl {
  delayPutMs: number;
  allowPut?: Promise<void>;
  putStored: Promise<void>;
  delayCompleteMs: number;
  delayAbortMs: number;
  precondition: boolean;
  objects: Map<string, { size: number; runId: string | null }>;
  ifNoneMatch: string[];
  runIds: string[];
  aborts: number;
  completes: number;
  bodyReceived: Promise<void>;
  created: Promise<void>;
  close: () => Promise<void>;
  url: string;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function startStub(): Promise<StubControl> {
  const objects = new Map<string, { size: number; runId: string | null }>();
  const control: StubControl = {
    delayPutMs: 0,
    delayCompleteMs: 0,
    delayAbortMs: 0,
    precondition: false,
    objects,
    ifNoneMatch: [],
    runIds: [],
    aborts: 0,
    completes: 0,
    bodyReceived: Promise.resolve(),
    putStored: Promise.resolve(),
    created: Promise.resolve(),
    url: "",
    close: async () => undefined,
  };
  let markBody: () => void = () => {};
  let markCreated: () => void = () => {};
  let markStored: () => void = () => {};
  control.bodyReceived = new Promise<void>((resolve) => {
    markBody = resolve;
  });
  control.putStored = new Promise<void>((resolve) => { markStored = resolve; });
  control.created = new Promise<void>((resolve) => {
    markCreated = resolve;
  });
  const sockets = new Set<Socket>();
  const server: Server = createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pieces = decodeURIComponent(url.pathname).split("/").filter(Boolean);
    const key = pieces.slice(1).join("/");
    const header = (name: string) => {
      const value = req.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    if (req.method === "HEAD") {
      const found = objects.get(key);
      if (!found) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, {
        "content-length": String(found.size),
        etag: '"stored"',
        ...(found.runId ? { "x-amz-meta-backup-run-id": found.runId } : {}),
      });
      res.end();
      return;
    }
    if (req.method === "DELETE") {
      control.aborts += 1;
      await new Promise((resolve) => setTimeout(resolve, control.delayAbortMs));
      objects.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      res.writeHead(200, { "content-type": "application/xml" });
      res.end(`<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>backups</Bucket><Key>${key}</Key><UploadId>mp-1</UploadId></InitiateMultipartUploadResult>`);
      markCreated();
      return;
    }
    if (req.method === "POST" && url.searchParams.has("uploadId")) {
      control.completes += 1;
      await readBody(req);
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, control.delayCompleteMs);
        req.on("close", () => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
      if (res.destroyed || req.destroyed) return;
      objects.set(key, { size: 1, runId: header("x-amz-meta-backup-run-id") ?? null });
      res.writeHead(200, { "content-type": "application/xml" });
      res.end(`<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult><Bucket>backups</Bucket><Key>${key}</Key><ETag>&quot;done&quot;</ETag></CompleteMultipartUploadResult>`);
      return;
    }
    if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      const body = await readBody(req);
      markBody();
      res.writeHead(200, { etag: '"part"' });
      res.end();
      void body;
      return;
    }
    if (req.method === "PUT") {
      const match = header("if-none-match");
      if (match) control.ifNoneMatch.push(match);
      const runId = header("x-amz-meta-backup-run-id") ?? null;
      if (runId) control.runIds.push(runId);
      const body = await readBody(req);
      markBody();
      if (control.precondition || objects.has(key)) {
        res.writeHead(412, { "content-type": "application/xml" });
        res.end("<Error><Code>PreconditionFailed</Code><Message>precondition failed</Message></Error>");
        return;
      }
      await (control.allowPut ?? new Promise((resolve) => setTimeout(resolve, control.delayPutMs)));
      objects.set(key, { size: body.length, runId });
      markStored();
      if (res.destroyed || req.destroyed) return;
      res.writeHead(200, { etag: '"put"' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  }

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("stub failed to listen");
  control.url = `http://127.0.0.1:${address.port}`;
  control.close = () => new Promise((resolve, reject) => {
    for (const socket of sockets) socket.destroy();
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return control;
}

function storageConfig(url: string): StorageConfig {
  return {
    configured: true,
    missing: [],
    endpoint: url,
    bucket: "backups",
    accessKeyId: "test-access",
    secretAccessKey: "test-secret",
    region: "us-east-1",
    prefix: "prefix",
  };
}

describe("S3 storage adapter", () => {
  it("treats a delayed PUT that the client aborted as an object that may exist", async () => {
    const stub = await startStub();
    stub.delayPutMs = 800;
    try {
      const storage = createS3Storage(storageConfig(stub.url), { requestTimeoutMs: 5_000, abortTimeoutMs: 1_000 });
      const controller = new AbortController();
      const key = "prefix/insights-20261205T030405Z.dump";
      const pending = storage.upload(key, Readable.from([Buffer.from("PGDMP-bytes")]), controller.signal, { runId: 4 });
      await stub.bodyReceived;
      controller.abort();
      await expect(pending).rejects.toMatchObject({ objectMayExist: true });
      await new Promise((resolve) => setTimeout(resolve, 900));
      expect(stub.ifNoneMatch).toContain("*");
      expect(stub.runIds).toContain("4");
      expect(stub.objects.get(key)?.runId).toBe("4");
    } finally {
      await stub.close();
    }
  });

  it("does not claim a key that the store rejected with a precondition", async () => {
    const stub = await startStub();
    stub.precondition = true;
    stub.objects.set("prefix/taken.dump", { size: 3, runId: "other" });
    try {
      const storage = createS3Storage(storageConfig(stub.url), { requestTimeoutMs: 5_000 });
      const controller = new AbortController();
      const pending = storage.upload("prefix/taken.dump", Readable.from([Buffer.from("PGDMP")]), controller.signal, { runId: 5 });
      await expect(pending).rejects.toMatchObject({ keyTaken: true, objectMayExist: false });
      expect(stub.objects.get("prefix/taken.dump")?.runId).toBe("other");
    } finally {
      await stub.close();
    }
  });

  it("sends an abort for a withheld completion and does not wait on a withheld abort response", async () => {
    const stub = await startStub();
    stub.delayCompleteMs = 20_000;
    stub.delayAbortMs = 5_000;
    const partSize = 5 * 1024 * 1024;
    const body = Buffer.alloc(partSize + 1024, 7);
    try {
      const storage = createS3Storage(storageConfig(stub.url), { partSize, requestTimeoutMs: 5_000, abortTimeoutMs: 300 });
      const controller = new AbortController();
      const started = Date.now();
      const pending = storage.upload("prefix/large.dump", Readable.from([body]), controller.signal, { runId: 8 });
      await stub.created;
      await new Promise((resolve) => setTimeout(resolve, 100));
      controller.abort();
      await expect(pending).rejects.toMatchObject({ objectMayExist: true });
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(stub.aborts).toBeGreaterThan(0);
    } finally {
      await stub.close();
    }
  });
  it("records the key when an aborted PUT commits after both cleanup checks", async () => {
    const stub = await startStub();
    let finishPut!: () => void;
    stub.allowPut = new Promise((resolve) => { finishPut = resolve; });
    let loseLock!: (error: Error) => void;
    const config = storageConfig(stub.url);
    const key = "prefix/insights-20261205T030405Z.dump";
    try {
      const pending = executeBackup({
        trigger: "manual", now: new Date("2026-12-05T03:04:05Z"), timeoutMs: 4_000,
        config, databaseName: "insights", pgEnv: { NODE_ENV: "test" }, retention: 12, secrets: [],
        spawn(args) {
          return { stdout: Readable.from([args.includes("--version") ? "pg_dump (PostgreSQL) 19.0" : "PGDMP"]),
            stderr: Readable.from([]), done: Promise.resolve({ code: 0, signal: null }), kill() {} };
        },
        storage: createS3Storage(config),
        lock: {
          async tryAcquire() { return true; },
          onLost(handler) { loseLock = handler; },
          async stillHeld() { return true; },
          async recordSuccess() { return true; },
          async failStale() {},
          async release() {},
        },
        runs: {
          async hasFreshRunning() { return false; },
          async serverVersionNum() { return 190000; },
          async start() { return 101; },
          async finish() {},
        },
      });
      await stub.bodyReceived;
      loseLock(new Error("fixture lock lost"));
      const result = await pending;
      if (result.outcome !== "failed") throw new Error("Expected failed backup");
      expect(backupDetailsEnglish(result.error)).toContain(`The write may still finish. Check the object at ${key}.`);
      expect(stub.objects.has(key)).toBe(false);
      finishPut();
      await stub.putStored;
      expect(stub.objects.get(key)).toEqual({ size: 5, runId: "101" });
    } finally {
      finishPut();
      await stub.close();
    }
  });

});
