import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  getChunkPartKey,
  isR2Configured,
  putR2Object,
  sanitizeR2Filename,
} from "@/lib/r2";

const MAX_CHUNK_BODY_BYTES = 4 * 1024 * 1024; // 4 MB safety ceiling
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

export async function PUT(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: "Vui lòng đăng nhập để tải tệp lưu trữ lên Thư viện." },
      { status: 401 },
    );
  }
  if (!isR2Configured()) {
    return NextResponse.json(
      { error: "Cloudflare R2 chưa được cấu hình trên máy chủ." },
      { status: 503 },
    );
  }

  const url = new URL(req.url);
  const id = (url.searchParams.get("id") || "").trim();
  const name = (url.searchParams.get("name") || "file").trim();
  const part = Number(url.searchParams.get("part") ?? "0");
  const total = Number(url.searchParams.get("total") ?? "1");

  if (!SAFE_ID_RE.test(id)) {
    return NextResponse.json({ error: "Mã tệp không hợp lệ." }, { status: 400 });
  }
  if (!Number.isInteger(total) || total < 1 || total > 200) {
    return NextResponse.json(
      { error: "Số phần tải lên không hợp lệ." },
      { status: 400 },
    );
  }
  if (!Number.isInteger(part) || part < 0 || part >= total) {
    return NextResponse.json(
      { error: "Thứ tự phần tải lên không hợp lệ." },
      { status: 400 },
    );
  }

  let bytes: Uint8Array;
  try {
    const ab = await req.arrayBuffer();
    if (ab.byteLength > MAX_CHUNK_BODY_BYTES) {
      return NextResponse.json(
        { error: "Dung lượng phần tải lên vượt giới hạn cho phép." },
        { status: 413 },
      );
    }
    // Preserve exact binary bytes with zero transformation or re-encoding
    bytes = new Uint8Array(ab);
  } catch {
    return NextResponse.json(
      { error: "Không đọc được dữ liệu tệp gửi lên." },
      { status: 400 },
    );
  }

  const prefix = `users/${user.id}/${id}`;
  const key =
    total === 1
      ? `${prefix}/${sanitizeR2Filename(name)}`
      : getChunkPartKey(prefix, part);

  try {
    await putR2Object(key, bytes);
    return NextResponse.json({ ok: true, part, bytes: bytes.byteLength });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: "Không thể lưu phần tệp lên Cloudflare R2.", details: detail },
      { status: 500 },
    );
  }
}
