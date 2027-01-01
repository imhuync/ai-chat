import { cookies } from "next/headers";
import { NextResponse, connection } from "next/server";
import { SESSION_COOKIE_NAME, hashSessionToken } from "@/lib/auth";
import { getPublicServerConfigInfo } from "@/lib/server-config";
import { getBootstrapBySessionTokenHash } from "@/lib/server-db";

export async function GET() {
  await connection();
  const serverConfig = getPublicServerConfigInfo();
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!token) {
    return NextResponse.json(
      { serverConfig, user: null, conversations: [], apiConfig: null },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { user, conversations, apiConfig } = await getBootstrapBySessionTokenHash(
    hashSessionToken(token),
  );

  return NextResponse.json(
    { serverConfig, user, conversations, apiConfig },
    { headers: { "Cache-Control": "no-store" } },
  );
}
