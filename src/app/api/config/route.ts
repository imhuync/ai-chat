import { NextResponse, connection } from "next/server";
import { getPublicServerConfigInfo } from "@/lib/server-config";

export async function GET() {
  await connection();
  return NextResponse.json(getPublicServerConfigInfo(), {
    headers: { "Cache-Control": "no-store" },
  });
}
