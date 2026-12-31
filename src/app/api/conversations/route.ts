import { NextResponse, connection } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  clearUserConversations,
  listUserConversations,
  upsertUserConversation,
  upsertUserConversationsBulk,
} from "@/lib/server-db";
import type { Conversation } from "@/types/chat";

function isValidConversation(value: unknown): value is Conversation {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as Conversation).id === "string" &&
    (value as Conversation).id.length > 0 &&
    typeof (value as Conversation).title === "string" &&
    Array.isArray((value as Conversation).messages)
  );
}

export async function GET() {
  await connection();
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  const conversations = await listUserConversations(user.id);
  return NextResponse.json(
    { conversations },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }

  let body: { conversation?: unknown; conversations?: unknown };
  try {
    body = (await req.json()) as {
      conversation?: unknown;
      conversations?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu không hợp lệ." },
      { status: 400 },
    );
  }

  if (Array.isArray(body.conversations)) {
    const valid = body.conversations.filter(isValidConversation);
    await upsertUserConversationsBulk(user.id, valid);
    return NextResponse.json({ ok: true, count: valid.length });
  }

  if (isValidConversation(body.conversation)) {
    await upsertUserConversation(user.id, body.conversation);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json(
    { error: "Thiếu dữ liệu cuộc trò chuyện hợp lệ." },
    { status: 400 },
  );
}

export async function DELETE() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  await clearUserConversations(user.id);
  return NextResponse.json({ ok: true });
}
