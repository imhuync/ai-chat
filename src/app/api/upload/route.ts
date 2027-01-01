import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { getAuthenticatedUser } from "@/lib/auth";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export async function POST(req: Request): Promise<NextResponse> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { error: "Blob storage chưa được cấu hình." },
      { status: 503 },
    );
  }

  let body: HandleUploadBody;
  try {
    body = (await req.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu tải lên không hợp lệ." },
      { status: 400 },
    );
  }

  try {
    const jsonResponse = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => {
        const user = await getAuthenticatedUser();
        if (!user) {
          throw new Error("AUTH_REQUIRED");
        }
        return {
          addRandomSuffix: true,
          maximumSizeInBytes: MAX_UPLOAD_BYTES,
          tokenPayload: JSON.stringify({ userId: user.id }),
        };
      },
      onUploadCompleted: async () => {
        // Blob URL is stored directly in conversation attachments by the client
      },
    });

    return NextResponse.json(jsonResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === "AUTH_REQUIRED") {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập để lưu tệp lên đám mây." },
        { status: 401 },
      );
    }
    return NextResponse.json(
      { error: "Không thể khởi tạo phiên tải tệp." },
      { status: 400 },
    );
  }
}
