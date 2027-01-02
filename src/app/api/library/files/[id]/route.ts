import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  buildContentDisposition,
  deleteR2ObjectsForRecord,
  getChunkPartKey,
  getR2ObjectStream,
  isR2Configured,
  parseChunkedR2Key,
} from "@/lib/r2";
import { deleteUserLibraryFile, getUserLibraryFile } from "@/lib/server-db";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  if (!isR2Configured()) {
    return NextResponse.json(
      { error: "Cloudflare R2 chưa được cấu hình trên máy chủ." },
      { status: 503 },
    );
  }
  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: "Thiếu mã tệp." }, { status: 400 });
  }

  const file = await getUserLibraryFile(user.id, id);
  if (!file) {
    return NextResponse.json(
      { error: "Không tìm thấy tệp hoặc tệp đã hết hạn 30 ngày." },
      { status: 404 },
    );
  }

  try {
    const chunked = parseChunkedR2Key(file.r2Key);
    const headers: Record<string, string> = {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": buildContentDisposition(file.name),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    };
    if (Number.isFinite(file.size) && file.size >= 0) {
      headers["Content-Length"] = String(file.size);
    }

    if (!chunked) {
      const bodyStream = await getR2ObjectStream(file.r2Key);
      return new Response(bodyStream, { status: 200, headers });
    }

    // Concatenate chunked parts sequentially into one raw byte stream
    const combinedStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (let i = 0; i < chunked.partCount; i++) {
            const partKey = getChunkPartKey(chunked.prefix, i);
            const partStream = await getR2ObjectStream(partKey);
            const reader = partStream.getReader();
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  controller.enqueue(value);
                }
              }
            } finally {
              reader.releaseLock();
            }
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return new Response(combinedStream, { status: 200, headers });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: "Không thể tải tệp từ Cloudflare R2.", details: detail },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: "Thiếu mã tệp." }, { status: 400 });
  }

  const deleted = await deleteUserLibraryFile(user.id, id);
  if (!deleted) {
    return NextResponse.json(
      { error: "Không tìm thấy tệp." },
      { status: 404 },
    );
  }

  try {
    await deleteR2ObjectsForRecord(deleted.r2Key);
  } catch {
    // DB record is already removed; R2 lifecycle will clean up any leftover objects
  }

  return NextResponse.json({ ok: true });
}
