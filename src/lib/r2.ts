import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const LIBRARY_RETENTION_DAYS = 30;
export const LIBRARY_RETENTION_MS =
  LIBRARY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_LIBRARY_FILE_BYTES = 500 * 1024 * 1024; // 500 MB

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

function buildContentDisposition(filename: string): string {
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

export async function createPresignedUploadUrl(
  key: string,
  expiresInSeconds = 900,
): Promise<string> {
  const { client, bucketName } = getR2Client();
  const cmd = new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    // Always store raw binary bytes without transformation or MIME sniffing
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
