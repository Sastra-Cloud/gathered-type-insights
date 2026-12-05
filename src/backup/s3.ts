import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import type { StorageConfig } from "./logic";
import type { BackupStorage } from "./run";

function isMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: string }).name;
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return name === "NotFound" || name === "NoSuchKey" || name === "NoSuchUpload" || status === 404;
}

/**
 * Uploads only to the configured backup bucket. Path-style addressing keeps the endpoint the
 * operator set, which is what R2 and other S3-compatible stores expect.
 */
export function createS3Storage(config: StorageConfig): BackupStorage {
  if (!config.configured || !config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
    throw new Error("Storage is not configured.");
  }
  const bucket = config.bucket;
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  return {
    async upload(key: string, body: Readable, signal: AbortSignal): Promise<void> {
      let uploadId: string | undefined;
      let objectMayExist = false;
      const original = client.send.bind(client);
      client.send = (async (command: Parameters<S3Client["send"]>[0], options?: Parameters<S3Client["send"]>[1]) => {
        const result = await original(command, options);
        const createdId = (result as { UploadId?: string }).UploadId;
        if (command instanceof CreateMultipartUploadCommand && createdId) {
          uploadId = createdId;
          objectMayExist = true;
        }
        if (command instanceof CompleteMultipartUploadCommand) objectMayExist = true;
        return result;
      }) as typeof client.send;

      const upload = new Upload({
        client,
        params: { Bucket: bucket, Key: key, Body: body },
        queueSize: 4,
        partSize: 8 * 1024 * 1024,
        leavePartsOnError: false,
      });
      const abortUpload = () => {
        void upload.abort().catch(() => undefined);
      };
      try {
        if (signal.aborted) {
          abortUpload();
          throw Object.assign(new Error("Upload aborted"), { objectMayExist });
        }
        signal.addEventListener("abort", abortUpload, { once: true });
        await upload.done();
      } catch (error) {
        // CompleteMultipartUpload can fail after parts exist. Abort that upload id explicitly.
        if (uploadId) {
          try {
            await original(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
          } catch (abortError) {
            if (!isMissing(abortError)) objectMayExist = true;
          }
        }
        const wrapped = error instanceof Error ? error : new Error("Upload failed.");
        throw Object.assign(wrapped, { objectMayExist });
      } finally {
        client.send = original as typeof client.send;
        signal.removeEventListener("abort", abortUpload);
      }
    },

    async head(key: string, signal?: AbortSignal): Promise<{ size: number } | null> {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal });
        return { size: result.ContentLength ?? 0 };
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
        const page = await client.send(new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: listed,
          ContinuationToken: token,
        }), { abortSignal: signal });
        for (const item of page.Contents ?? []) if (item.Key) keys.push(item.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },

    async remove(key: string, signal?: AbortSignal): Promise<void> {
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        if (isMissing(error)) return;
        throw error;
      }
    },
  };
}
