import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import type { StorageConfig } from "./logic";
import { isProviderError } from "./logic";
import type { BackupStorage } from "./run";
import { BackupError } from "./reasons";

const DEFAULT_PART_SIZE = 8 * 1024 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_ABORT_TIMEOUT_MS = 10_000;

export interface S3StorageOptions {
  partSize?: number;
  requestTimeoutMs?: number;
  abortTimeoutMs?: number;
}

export class BackupKeyTakenError extends Error {
  readonly keyTaken = true;
  readonly objectMayExist = false;
  constructor() {
    super("An object with this backup key already exists.");
    this.name = "BackupKeyTakenError";
  }
}

export class ConditionalWriteUnsupportedError extends Error {
  readonly conditionalUnsupported = true;
  readonly objectMayExist = false;
  constructor() {
    super("This store does not support conditional object creation.");
    this.name = "ConditionalWriteUnsupportedError";
  }
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
}

function nameOf(error: unknown): string {
  if (!error || typeof error !== "object" || !("name" in error)) return "";
  return String((error as { name?: string }).name ?? "");
}

function isMissing(error: unknown): boolean {
  const name = nameOf(error);
  return name === "NotFound" || name === "NoSuchKey" || name === "NoSuchUpload" || statusOf(error) === 404;
}

function isPrecondition(error: unknown): boolean {
  return statusOf(error) === 412 || nameOf(error) === "PreconditionFailed";
}

function isConditionalUnsupported(error: unknown): boolean {
  const status = statusOf(error);
  const name = nameOf(error);
  if (status === 501 || name === "NotImplemented") return true;
  const message = error instanceof Error ? error.message : "";
  return (status === 400 || status === 501) && /If-None-Match|NotImplemented|not implemented/i.test(message);
}

/** A response that proves the write was rejected and did not store an object. */
function isDefinitiveRejection(error: unknown): boolean {
  const status = statusOf(error);
  if (status === undefined) return false;
  if (status === 408 || status === 412 || status === 429 || status >= 500) return false;
  return status >= 400 && status < 500;
}

function isWriteCommand(command: unknown): boolean {
  return command instanceof PutObjectCommand || command instanceof UploadPartCommand || command instanceof CompleteMultipartUploadCommand;
}

function requestSignal(parent: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!parent) return timeout;
  if (parent.aborted) return parent;
  return AbortSignal.any([parent, timeout]);
}

function safeUploadError(error: unknown, objectMayExist: boolean, writeOutcomeUnknown: boolean, uploadId?: string): Error {
  const extras = { objectMayExist, writeOutcomeUnknown, ...(uploadId ? { uploadId } : {}) };
  if (error instanceof BackupKeyTakenError || error instanceof ConditionalWriteUnsupportedError) return Object.assign(error, extras);
  const wrapped = isProviderError(error) ? new BackupError("storage-rejected")
    : error instanceof Error && error.message.trim() ? error : new BackupError("upload-failed");
  return Object.assign(wrapped, extras);
}

/**
 * Uploads only to the configured backup bucket. Path-style addressing keeps the endpoint the
 * operator set, which is what R2 and other S3-compatible stores expect.
 * Each request has its own deadline. A PUT or completion whose outcome is unknown may have stored the object.
 */
export function createS3Storage(config: StorageConfig, options: S3StorageOptions = {}): BackupStorage {
  if (!config.configured || !config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
    throw new Error("Storage is not configured.");
  }
  const bucket = config.bucket;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const abortTimeoutMs = options.abortTimeoutMs ?? DEFAULT_ABORT_TIMEOUT_MS;
  const partSize = options.partSize ?? DEFAULT_PART_SIZE;
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    forcePathStyle: true,
    // Retrying an ambiguous write can hide a successful first attempt behind a 412.
    maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  const send = (command: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> =>
    (client.send as (command: unknown, options?: { abortSignal?: AbortSignal }) => Promise<Record<string, unknown>>)(
      command,
      { abortSignal: requestSignal(signal, requestTimeoutMs) },
    );

  return {
    async upload(key: string, body: Readable, signal: AbortSignal, uploadOptions?: { conditional?: boolean; runId?: number; onUploadId?: (id: string) => void }): Promise<void> {
      const conditional = uploadOptions?.conditional !== false;
      const runId = uploadOptions?.runId;
      let uploadId: string | undefined;
      let objectMayExist = false;
      let writeOutcomeUnknown = false;
      let putDispatched = false;
      let completeDispatched = false;
      const original = client.send.bind(client);
      const stopRequests = new AbortController();
      const uploadSignal = AbortSignal.any([signal, stopRequests.signal]);
      const pending = new Set<Promise<unknown>>();

      const abortMultipart = async () => {
        if (!uploadId) return;
        const abortSignal = AbortSignal.timeout(abortTimeoutMs);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            original(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }), { abortSignal }),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(Object.assign(new BackupError("storage-stalled"), { name: "TimeoutError" })), abortTimeoutMs);
            }),
          ]);
          if (!putDispatched && !completeDispatched) objectMayExist = false;
        } catch (abortError) {
          if (!isMissing(abortError)) objectMayExist = true;
        } finally {
          if (timer) clearTimeout(timer);
        }
      };

      client.send = (async (command: Parameters<S3Client["send"]>[0], sendOptions?: Parameters<S3Client["send"]>[1]) => {
        const writing = isWriteCommand(command);
        const completing = command instanceof CompleteMultipartUploadCommand;
        const putting = command instanceof PutObjectCommand;
        if (putting) putDispatched = true;
        if (completing) completeDispatched = true;
        if (uploadSignal.aborted) throw new BackupError("upload-failed");
        const abortSignal = requestSignal(uploadSignal, requestTimeoutMs);
        const request = original(command, { ...sendOptions, abortSignal });
        pending.add(request);
        try {
          const result = await request;
          const createdId = (result as { UploadId?: string }).UploadId;
          if (command instanceof CreateMultipartUploadCommand && createdId) {
            uploadId = createdId;
            uploadOptions?.onUploadId?.(createdId);
          }
          if (writing) objectMayExist = true;
          return result;
        } catch (error) {
          if (conditional && (putting || completing) && isPrecondition(error) && !writeOutcomeUnknown) {
            objectMayExist = false;
            throw new BackupKeyTakenError();
          }
          if (conditional && (putting || completing) && isConditionalUnsupported(error) && !writeOutcomeUnknown) {
            objectMayExist = false;
            throw new ConditionalWriteUnsupportedError();
          }
          // A PUT or completion that timed out, aborted, or never answered may still have been stored.
          if (writing && !isDefinitiveRejection(error)) objectMayExist = true;
          if ((putting || completing) && !isDefinitiveRejection(error)) writeOutcomeUnknown = true;
          throw error;
        } finally {
          pending.delete(request);
        }
      }) as typeof client.send;

      const upload = new Upload({
        client,
        params: {
          Bucket: bucket,
          Key: key,
          Body: body,
          ...(runId != null ? { Metadata: { "backup-run-id": String(runId) } } : {}),
          ...(conditional ? { IfNoneMatch: "*" } : {}),
        },
        queueSize: 4,
        partSize,
        leavePartsOnError: false,
      });
      const abortUpload = () => {
        stopRequests.abort();
        void upload.abort().catch(() => undefined);
      };
      try {
        if (signal.aborted) {
          abortUpload();
          throw Object.assign(new BackupError("upload-failed"), { objectMayExist });
        }
        signal.addEventListener("abort", abortUpload, { once: true });
        await upload.done();
      } catch (error) {
        // A dispatched PUT, part, or completion that was aborted or timed out may already be stored.
        // A precondition failure or a store that rejected the conditional header did not create one.
        const settledWrite = error instanceof BackupKeyTakenError || error instanceof ConditionalWriteUnsupportedError;
        abortUpload();
        await Promise.allSettled([...pending]);
        if (!settledWrite && (putDispatched || completeDispatched) && !isDefinitiveRejection(error)) {
          objectMayExist = true;
          writeOutcomeUnknown = true;
        }
        await abortMultipart();
        throw safeUploadError(error, objectMayExist, writeOutcomeUnknown, uploadId);
      } finally {
        client.send = original as typeof client.send;
        signal.removeEventListener("abort", abortUpload);
      }
    },

    async head(key: string, signal?: AbortSignal): Promise<{ size: number; runId: string | null } | null> {
      try {
        const result = await send(new HeadObjectCommand({ Bucket: bucket, Key: key }), signal);
        const metadata = result.Metadata;
        const runId = metadata && typeof metadata === "object" && "backup-run-id" in metadata ? String((metadata as { "backup-run-id"?: string })["backup-run-id"] ?? "") : "";
        return { size: typeof result.ContentLength === "number" ? result.ContentLength : 0, runId: runId || null };
      } catch (error) {
        if (signal?.aborted) throw error;
        if (isMissing(error)) return null;
        throw error;
      }
    },

    async list(prefix: string, signal?: AbortSignal): Promise<string[]> {
      const keys: string[] = [];
      let token: string | undefined;
      const listed = prefix.endsWith("/") ? prefix : `${prefix}/`;
      do {
        const page = await send(new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: listed,
          ContinuationToken: token,
        }), signal) as { Contents?: Array<{ Key?: string }>; IsTruncated?: boolean; NextContinuationToken?: string | undefined };
        for (const item of page.Contents ?? []) if (item.Key) keys.push(item.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },

    async remove(key: string, signal?: AbortSignal): Promise<void> {
      try {
        await send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        if (isMissing(error)) return;
        throw error;
      }
    },
  };
}
