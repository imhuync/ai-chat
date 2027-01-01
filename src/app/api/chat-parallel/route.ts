import { NextResponse } from "next/server";
import {
  createParallelChatResponse,
  type ChatParallelRequestBody,
} from "@/lib/parallel-chat";

export async function POST(req: Request) {
  let body: ChatParallelRequestBody;
  try {
    body = (await req.json()) as ChatParallelRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ (JSON lỗi)." },
      { status: 400 },
    );
  }

  return createParallelChatResponse(req, body);
}
