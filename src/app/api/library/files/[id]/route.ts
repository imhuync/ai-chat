import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createPresignedDownloadUrl, deleteR2Object, isR2Configured } from "@/lib/r2";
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
    const downloadUrl = await createPresignedDownloadUrl(file.r2Key, file.name);
    return NextResponse.json({ downloadUrl, name: file.name });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: "Không thể tạo liên kết tải tệp từ Cloudflare R2.", details: detail },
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
    await deleteR2Object(deleted.r2Key);
  } catch {
    // DB record is already removed; R2 lifecycle will clean up any leftover object
  }

  return NextResponse.json({ ok: true });
}
