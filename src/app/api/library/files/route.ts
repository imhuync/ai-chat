import crypto from "node:crypto";
import { NextResponse, connection } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  isR2Configured,
  LIBRARY_CHUNK_BYTES,
  LIBRARY_RETENTION_MS,
  MAX_LIBRARY_FILE_BYTES,
  sanitizeR2Filename,
} from "@/lib/r2";
import {
  createUserLibraryFile,
  listUserLibraryFiles,
} from "@/lib/server-db";
import type { StoredLibraryFile } from "@/types/chat";

function toPublicFile(rec: {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  expiresAt: number;
}): StoredLibraryFile {
  return {
    id: rec.id,
    name: rec.name,
    mimeType: rec.mimeType,
    size: rec.size,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
  };
}

function isOwnedR2Key(userId: string, r2Key: string): boolean {
  const prefix = `users/${userId}/`;
  if (r2Key.startsWith(prefix)) return true;
  const chunkedMatch = /^chunked:\d+:(.+)$/.exec(r2Key);
  return Boolean(chunkedMatch && chunkedMatch[1].startsWith(prefix));
}

export async function GET() {
  await connection();
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  const files = await listUserLibraryFiles(user.id);
  return NextResponse.json(
    {
      files: files.map(toPublicFile),
      r2Configured: isR2Configured(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: "Vui lòng đăng nhập để tải tệp lưu trữ lên Thư viện." },
      { status: 401 },
    );
  }
  if (!isR2Configured()) {
    return NextResponse.json(
      { error: "Cloudflare R2 chưa được cấu hình đầy đủ trên máy chủ." },
      { status: 503 },
    );
  }

  let body: { name?: string; size?: number; mimeType?: string };
  try {
    body = (await req.json()) as {
      name?: string;
      size?: number;
      mimeType?: string;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const size = typeof body.size === "number" ? body.size : NaN;
  const mimeType =
    typeof body.mimeType === "string" && body.mimeType.trim()
      ? body.mimeType.trim()
      : "application/octet-stream";

  if (!name) {
    return NextResponse.json({ error: "Thiếu tên tệp." }, { status: 400 });
  }
  if (!Number.isFinite(size) || size < 0) {
    return NextResponse.json(
      { error: "Kích thước tệp không hợp lệ." },
      { status: 400 },
    );
  }
  if (size > MAX_LIBRARY_FILE_BYTES) {
    return NextResponse.json(
      { error: `Tệp "${name}" vượt quá giới hạn tối đa 500 MB.` },
      { status: 413 },
    );
  }

  const id = crypto.randomUUID();
  const safeName = sanitizeR2Filename(name);
  const totalParts = Math.max(1, Math.ceil(size / LIBRARY_CHUNK_BYTES));
  const prefix = `users/${user.id}/${id}`;
  const r2Key =
    totalParts === 1
      ? `${prefix}/${safeName}`
      : `chunked:${totalParts}:${prefix}`;
  const createdAt = Date.now();
  const expiresAt = createdAt + LIBRARY_RETENTION_MS;

  return NextResponse.json({
    chunkSize: LIBRARY_CHUNK_BYTES,
    totalParts,
    file: {
      id,
      r2Key,
      name,
      mimeType,
      size,
      createdAt,
      expiresAt,
    },
  });
}

export async function PUT(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }

  let body: {
    id?: string;
    r2Key?: string;
    name?: string;
    mimeType?: string;
    size?: number;
    createdAt?: number;
    expiresAt?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu lưu tệp không hợp lệ." },
      { status: 400 },
    );
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const r2Key = typeof body.r2Key === "string" ? body.r2Key.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const mimeType =
    typeof body.mimeType === "string" && body.mimeType.trim()
      ? body.mimeType.trim()
      : "application/octet-stream";
  const size = typeof body.size === "number" ? body.size : NaN;
  const createdAt =
    typeof body.createdAt === "number" && Number.isFinite(body.createdAt)
      ? body.createdAt
      : Date.now();
  const expiresAt =
    typeof body.expiresAt === "number" && Number.isFinite(body.expiresAt)
      ? body.expiresAt
      : createdAt + LIBRARY_RETENTION_MS;

  if (!id || !name || !isOwnedR2Key(user.id, r2Key)) {
    return NextResponse.json(
      { error: "Thông tin tệp không hợp lệ." },
      { status: 400 },
    );
  }
  if (!Number.isFinite(size) || size < 0 || size > MAX_LIBRARY_FILE_BYTES) {
    return NextResponse.json(
      { error: "Kích thước tệp không hợp lệ." },
      { status: 400 },
    );
  }

  const record = {
    id,
    r2Key,
    name,
    mimeType,
    size,
    createdAt,
    expiresAt,
  };
  await createUserLibraryFile(user.id, record);
  return NextResponse.json({ ok: true, file: toPublicFile(record) });
}
