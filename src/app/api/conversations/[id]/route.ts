import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { deleteUserConversation } from "@/lib/server-db";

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
