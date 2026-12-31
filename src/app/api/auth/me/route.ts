import { NextResponse, connection } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";

export async function GET() {
  await connection();
  const user = await getAuthenticatedUser();
  return NextResponse.json(
    { user },
    { headers: { "Cache-Control": "no-store" } },
  );
}
