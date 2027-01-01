import { NextResponse } from "next/server";
import { parseThinkTags, resolveChatEndpoint } from "@/lib/api-utils";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  extractUpstreamErrorMessage,
  resolveUpstreamCredentials,
  type IncomingApiConfig,
} from "@/lib/server-config";
import { getUserConversation } from "@/lib/server-db";
import type { ChatMessage } from "@/types/chat";

interface CompactRequestBody {
  conversationId?: string;
  messages?: ChatMessage[];
  keepRecentCount?: number;
  model?: string;
  apiConfig?: IncomingApiConfig;
}

const MAX_TRANSCRIPT_CHARS = 180_000;
const MIN_PER_MSG_CHARS = 1_200;

function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const headLen = Math.floor(maxChars * 0.7);
  const tailLen = Math.max(200, maxChars - headLen);
  const omitted = text.length - headLen - tailLen;
  return `${text.slice(0, headLen)}\n...[đã lược bớt ${omitted.toLocaleString("vi-VN")} ký tự]...\n${text.slice(text.length - tailLen)}`;
}

function buildCompactTranscript(messages: ChatMessage[]): string {
  const count = Math.max(1, messages.length);
  const perMsgCap = Math.max(
    MIN_PER_MSG_CHARS,
    Math.floor(160_000 / count),
  );

  const sections: string[] = [];
  let totalLen = 0;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || msg.error) continue;
    const roleLabel =
      msg.role === "user"
        ? "Người dùng"
        : msg.role === "assistant"
          ? "Trợ lý"
          : "Hệ thống";

    const parts: string[] = [];
    if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
      const attNotes = msg.attachments.map((att) => {
        if (att.kind === "image") return `[Ảnh: ${att.name}]`;
        if (att.kind === "audio") return `[Âm thanh: ${att.name}]`;
        if (typeof att.textContent === "string" && att.textContent.trim()) {
          return `[Tệp: ${att.name}]\n${truncateMiddle(att.textContent.trim(), Math.min(perMsgCap, 3000))}`;
        }
        return `[Tệp: ${att.name}]`;
      });
      parts.push(attNotes.join("\n"));
    }

    const content = typeof msg.content === "string" ? msg.content.trim() : "";
    if (content) {
      parts.push(truncateMiddle(content, perMsgCap));
    }

    if (parts.length === 0) continue;
    const block = `### #${i + 1} ${roleLabel}\n${parts.join("\n\n")}`;
    if (totalLen + block.length > MAX_TRANSCRIPT_CHARS) {
      const remaining = MAX_TRANSCRIPT_CHARS - totalLen;
      if (remaining > 500) {
        sections.push(truncateMiddle(block, remaining));
      }
      sections.push("...[Phần còn lại đã lược bớt do giới hạn độ dài bản tóm tắt]...");
      break;
    }
    sections.push(block);
    totalLen += block.length + 2;
  }

  return sections.join("\n\n");
}

function extractMessageText(json: Record<string, unknown>): string {
  const choices = json.choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const first = choices[0] as Record<string, unknown>;
  const msg = (first.message || first.delta) as
    | Record<string, unknown>
    | undefined;
  if (!msg) return "";
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((part) =>
        part && typeof part === "object" && "text" in part
          ? String((part as { text?: unknown }).text || "")
          : "",
      )
      .join("");
  }
  return "";
}

export async function POST(req: Request) {
  let body: CompactRequestBody;
  try {
    body = (await req.json()) as CompactRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const creds = resolveUpstreamCredentials(body.apiConfig);
  if (!creds.ok) {
    return NextResponse.json({ error: creds.error }, { status: creds.status });
  }

  const model = (
    body.model ||
    body.apiConfig?.model ||
    creds.defaultModel ||
    ""
  ).trim();
  if (!model) {
    return NextResponse.json(
      { error: "Chưa chọn mô hình để nén hội thoại." },
      { status: 400 },
    );
  }

  let messages: ChatMessage[] = [];
  if (
    body.conversationId &&
    (!Array.isArray(body.messages) || body.messages.length === 0)
  ) {
    const user = await getAuthenticatedUser();
    const dbConv = user
      ? await getUserConversation(user.id, body.conversationId)
      : null;
    if (!dbConv) {
      return NextResponse.json(
        { error: "Không tìm thấy cuộc trò chuyện trên máy chủ." },
        { status: 404 },
      );
    }
    messages = dbConv.messages;
  } else if (Array.isArray(body.messages)) {
    messages = body.messages;
  }

  const validMessages = messages.filter(
    (m) => m && !m.error && (m.content?.trim() || m.attachments?.length),
  );
  const keepRecent = Math.max(
    2,
    Math.min(12, Math.floor(body.keepRecentCount ?? 6)),
  );

  if (validMessages.length < 4) {
    return NextResponse.json(
      { error: "Cuộc trò chuyện chưa đủ dài để nén." },
      { status: 400 },
    );
  }

  let splitIdx = Math.max(2, validMessages.length - keepRecent);
  // Prefer starting kept messages on a user turn for clean alternating context
  while (splitIdx > 2 && validMessages[splitIdx]?.role !== "user") {
    splitIdx--;
  }
  if (splitIdx < 2) {
    return NextResponse.json(
      { error: "Cuộc trò chuyện chưa đủ dài để nén." },
      { status: 400 },
    );
  }

  const olderMessages = validMessages.slice(0, splitIdx);
  const keptCount = validMessages.length - splitIdx;
  const transcript = buildCompactTranscript(olderMessages);

  const endpoint = resolveChatEndpoint(creds.baseUrl);
  const systemPrompt =
    "Bạn là chuyên gia nén ngữ cảnh cho cuộc trò chuyện kỹ thuật. Hãy tóm tắt đầy đủ, chính xác và cô đọng bằng tiếng Việt để trợ lý AI có thể tiếp tục công việc liền mạch mà không mất thông tin quan trọng. Không bịa thêm thông tin ngoài nội dung đã có.";
  const userPrompt = `Hãy tóm tắt phần lịch sử hội thoại cũ bên dưới (${olderMessages.length} tin nhắn) theo đúng cấu trúc Markdown sau:

## 1. Mục tiêu & bối cảnh
- Mục đích chính của người dùng, phạm vi dự án, ràng buộc quan trọng.

## 2. Kiến trúc, tệp & quyết định kỹ thuật
- Các tên tệp, đường dẫn, schema, hàm, API, công nghệ, và quyết định thiết kế đã chốt (giữ nguyên tên chính xác).

## 3. Những gì đã hoàn thành
- Các bước, đoạn code, cấu hình hoặc sửa lỗi đã xong.

## 4. Vấn đề tồn đọng & bước tiếp theo
- Lỗi chưa giải quyết, câu hỏi mở, và việc cần làm tiếp theo.

---
LỊCH SỬ CẦN NÉN:
${transcript}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 55_000);

  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        ...creds.headers,
        Accept: "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 4096,
        stream: false,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: `Không thể gọi API nén hội thoại: ${detail}` },
      { status: 502 },
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!upstream.ok) {
    const rawErr = await upstream.text().catch(() => "");
    const { message } = extractUpstreamErrorMessage(rawErr, upstream.status);
    return NextResponse.json(
      { error: message || `Lỗi API nén hội thoại (HTTP ${upstream.status}).` },
      { status: upstream.status },
    );
  }

  let rawJson: Record<string, unknown>;
  try {
    rawJson = (await upstream.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "API trả về JSON không hợp lệ khi nén hội thoại." },
      { status: 502 },
    );
  }

  const rawText = extractMessageText(rawJson);
  const summary = parseThinkTags(rawText).content.trim();
  if (!summary) {
    return NextResponse.json(
      { error: "Model không trả về nội dung tóm tắt. Vui lòng thử lại." },
      { status: 502 },
    );
  }

  // Compute the exact split index in the original (unfiltered) messages array
  const splitAnchor = validMessages[splitIdx];
  const originalSplitIdx = splitAnchor
    ? messages.findIndex((m) => m.id === splitAnchor.id)
    : -1;
  const resolvedSplitIdx = originalSplitIdx >= 0 ? originalSplitIdx : splitIdx;

  return NextResponse.json({
    summary,
    splitIdx: resolvedSplitIdx,
    compactedCount: olderMessages.length,
    keptCount,
  });
}
