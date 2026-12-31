import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  SESSION_TTL_MS,
  attachSessionCookie,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
} from "@/lib/auth";
import {
  createSession,
  createUser,
  findUserByEmail,
} from "@/lib/server-db";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  let body: { name?: string; email?: string; password?: string };
  try {
    body = (await req.json()) as {
      name?: string;
      email?: string;
      password?: string;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!name || name.length > 60) {
    return NextResponse.json(
      { error: "Vui lòng nhập tên hiển thị (1–60 ký tự)." },
      { status: 400 },
    );
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "Địa chỉ email không hợp lệ." },
      { status: 400 },
    );
  }
  if (password.length < 6) {
    return NextResponse.json(
      { error: "Mật khẩu phải có ít nhất 6 ký tự." },
      { status: 400 },
    );
  }

  if (await findUserByEmail(email)) {
    return NextResponse.json(
      { error: "Email này đã được đăng ký." },
      { status: 409 },
    );
  }

  try {
    const user = await createUser({
      id: crypto.randomUUID(),
      email,
      name,
      passwordHash: hashPassword(password),
    });

    const token = generateSessionToken();
    await createSession({
      tokenHash: hashSessionToken(token),
      userId: user.id,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });

    const res = NextResponse.json({ user }, { status: 201 });
    attachSessionCookie(res, req, token);
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505" || msg.includes("UNIQUE constraint failed")) {
      return NextResponse.json(
        { error: "Email này đã được đăng ký." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Không thể tạo tài khoản lúc này. Vui lòng thử lại." },
      { status: 500 },
    );
  }
}
