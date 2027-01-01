import { NextResponse } from "next/server";
import {
  SESSION_TTL_MS,
  attachSessionCookie,
  generateSessionToken,
  hashSessionToken,
  verifyPassword,
} from "@/lib/auth";
import {
  createSession,
  findUserByEmail,
  getUserApiConfig,
  listUserConversations,
} from "@/lib/server-db";

export async function POST(req: Request) {
  let body: { email?: string; password?: string };
  try {
    body = (await req.json()) as { email?: string; password?: string };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json(
      { error: "Vui lòng nhập đầy đủ email và mật khẩu." },
      { status: 400 },
    );
  }

  const existing = await findUserByEmail(email);
  if (!existing || !verifyPassword(password, existing.password_hash)) {
    return NextResponse.json(
      { error: "Email hoặc mật khẩu không đúng." },
      { status: 401 },
    );
  }

  const token = generateSessionToken();
  const [, conversations, apiConfig] = await Promise.all([
    createSession({
      tokenHash: hashSessionToken(token),
      userId: existing.id,
      expiresAt: Date.now() + SESSION_TTL_MS,
    }),
    listUserConversations(existing.id),
    getUserApiConfig(existing.id),
  ]);

  const res = NextResponse.json({
    user: {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      createdAt: existing.created_at,
    },
    conversations,
    apiConfig,
  });
  attachSessionCookie(res, req, token);
  return res;
}
