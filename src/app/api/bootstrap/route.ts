import { NextResponse, connection } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPublicServerConfigInfo } from "@/lib/server-config";
import { getUserApiConfig, listUserConversations } from "@/lib/server-db";

export async function GET() {
  await connection();
  const serverConfig = getPublicServerConfigInfo();
  const user = await getAuthenticatedUser();

  if (!user) {
    return NextResponse.json(
      { serverConfig, user: null, conversations: [], apiConfig: null },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const [conversations, apiConfig] = await Promise.all([
    listUserConversations(user.id),
    getUserApiConfig(user.id),
  ]);

  return NextResponse.json(
    { serverConfig, user, conversations, apiConfig },
    { headers: { "Cache-Control": "no-store" } },
  );
}
