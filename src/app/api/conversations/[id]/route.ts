import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  deleteUserConversation,
  patchUserConversation,
  type ConversationDeltaPatch,
} from "@/lib/server-db";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  const { id } = await context.params;
  if (!id) {
    return NextResponse.json(
      { error: "Thiếu mã cuộc trò chuyện." },
      { status: 400 },
    );
  }

  let body: ConversationDeltaPatch;
  try {
    body = (await req.json()) as ConversationDeltaPatch;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 },
    );
  }

  const ok = await patchUserConversation(user.id, id, body);
  if (!ok) {
    return NextResponse.json(
      { error: "Không tìm thấy cuộc trò chuyện." },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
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
    return NextResponse.json(
      { error: "Thiếu mã cuộc trò chuyện." },
      { status: 400 },
    );
  }
  await deleteUserConversation(user.id, id);
  return NextResponse.json({ ok: true });
}
