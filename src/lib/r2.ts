import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const LIBRARY_RETENTION_DAYS = 30;
export const LIBRARY_RETENTION_MS =
  LIBRARY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_LIBRARY_FILE_BYTES = 500 * 1024 * 1024; // 500 MB
export const LIBRARY_CHUNK_BYTES = 3 * 1024 * 1024; // 3 MB (safely under Vercel 4.5 MB limit)

interface R2Config {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function getR2Config(): R2Config | null {
  const accountId = (process.env.R2_ACCOUNT_ID || "").trim();
  const bucketName = (process.env.R2_BUCKET_NAME || "").trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  if (!accountId || !bucketName || !accessKeyId || !secretAccessKey) {
    return null;
  }
  return { accountId, bucketName, accessKeyId, secretAccessKey };
}

export function isR2Configured(): boolean {
  return Boolean(getR2Config());
}

const globalForR2 = globalThis as unknown as {
  __aiChatR2Client?: S3Client;
  __aiChatR2Fingerprint?: string;
};

function getR2Client(): { client: S3Client; bucketName: string } {
  const cfg = getR2Config();
  if (!cfg) {
    throw new Error("Cloudflare R2 chưa được cấu hình trên máy chủ.");
  }
  const fp = `${cfg.accountId}:${cfg.bucketName}:${cfg.accessKeyId.slice(0, 6)}`;
  if (!globalForR2.__aiChatR2Client || globalForR2.__aiChatR2Fingerprint !== fp) {
    globalForR2.__aiChatR2Client = new S3Client({
      region: "auto",
      endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
      // Avoid extra checksum headers that break browser presigned PUT requests on R2
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
    globalForR2.__aiChatR2Fingerprint = fp;
  }
  return { client: globalForR2.__aiChatR2Client, bucketName: cfg.bucketName };
}

export function sanitizeR2Filename(rawName: string): string {
  const trimmed = (rawName || "file").trim();
  const cleaned = trimmed
    .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 120) || "file";
}

export function buildContentDisposition(filename: string): string {
  const asciiFallback =
    filename
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\]/g, "_")
      .trim() || "file";
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function parseChunkedR2Key(
  r2Key: string,
): { prefix: string; partCount: number } | null {
  const match = /^chunked:(\d+):(.+)$/.exec(r2Key);
  if (!match) return null;
  const partCount = Number(match[1]);
  const prefix = match[2];
  if (!Number.isInteger(partCount) || partCount < 1 || !prefix) return null;
  return { prefix, partCount };
}

export function getChunkPartKey(prefix: string, partIndex: number): string {
  return `${prefix}/part-${String(partIndex).padStart(6, "0")}`;
}

export async function putR2Object(
  key: string,
  body: Uint8Array,
): Promise<void> {
  const { client, bucketName } = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: body,
      // Always store raw binary bytes without transformation or MIME sniffing
      ContentType: "application/octet-stream",
    }),
  );
}

export async function getR2ObjectStream(
  key: string,
): Promise<ReadableStream<Uint8Array>> {
  const { client, bucketName } = getR2Client();
  const res = await client.send(
    new GetObjectCommand({
      Bucket: bucketName,
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error("Tệp trên R2 không có nội dung.");
  }
  return res.Body.transformToWebStream() as ReadableStream<Uint8Array>;
}

export async function createPresignedUploadUrl(
  key: string,
  expiresInSeconds = 900,
): Promise<string> {
  const { client, bucketName } = getR2Client();
  const cmd = new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    ContentType: "application/octet-stream",
  });
  return getSignedUrl(client, cmd, { expiresIn: expiresInSeconds });
}

export async function createPresignedDownloadUrl(
  key: string,
  filename: string,
  expiresInSeconds = 900,
): Promise<string> {
  const { client, bucketName } = getR2Client();
  const cmd = new GetObjectCommand({
    Bucket: bucketName,
    Key: key,
    ResponseContentType: "application/octet-stream",
    ResponseContentDisposition: buildContentDisposition(filename),
  });
  return getSignedUrl(client, cmd, { expiresIn: expiresInSeconds });
}

export async function deleteR2Object(key: string): Promise<void> {
  if (!isR2Configured()) return;
  const { client, bucketName } = getR2Client();
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucketName,
      Key: key,
    }),
  );
}

export async function deleteR2ObjectsForRecord(r2Key: string): Promise<void> {
  if (!isR2Configured()) return;
  const chunked = parseChunkedR2Key(r2Key);
  if (!chunked) {
    await deleteR2Object(r2Key);
    return;
  }

  const { client, bucketName } = getR2Client();
  const keys: string[] = [];
  for (let i = 0; i < chunked.partCount; i++) {
    keys.push(getChunkPartKey(chunked.prefix, i));
  }

  const BATCH_SIZE = 1000;
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    const batch = keys.slice(i, i + BATCH_SIZE);
    await client.send(
      new DeleteObjectsCommand({
        Bucket: bucketName,
        Delete: {
          Objects: batch.map((Key) => ({ Key })),
          Quiet: true,
        },
      }),
    );
  }
}
