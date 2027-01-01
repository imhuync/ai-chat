import { NextResponse } from "next/server";
import { resolveChatEndpoint } from "@/lib/api-utils";
import { getAuthenticatedUser } from "@/lib/auth";
import { MEDIA_KEEP_RECENT_MESSAGES } from "@/lib/context-window";
import {
  createParallelChatResponse,
  decideAutoParallel,
  mightNeedParallelGeneration,
} from "@/lib/parallel-chat";
import {
  extractUpstreamErrorMessage,
  resolveUpstreamCredentials,
  type IncomingApiConfig,
} from "@/lib/server-config";
import { getUserConversation } from "@/lib/server-db";
import { parseSlashCommand } from "@/lib/slash-commands";
import { formatWebSearchPromptBlock, searchWeb } from "@/lib/web-search";
import type { ChatTaskStep, MessageAttachment } from "@/types/chat";

interface IncomingMessage {
  id?: string;
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: MessageAttachment[];
}

interface ChatRequestBody {
  conversationId?: string;
  historyCount?: number;
  newMessages?: IncomingMessage[];
  messages?: IncomingMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
  systemPrompt?: string;
  apiConfig?: IncomingApiConfig;
}

type OpenAIContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "input_audio"; input_audio: { data: string; format: "mp3" | "wav" } };

interface OpenAIMessage {
  role: "user" | "assistant" | "system";
  content: string | OpenAIContentPart[];
}

const FILE_GENERATION_PROMPT = `[Khả năng tạo tệp tải xuống]
Khi người dùng yêu cầu tạo, xuất hoặc gửi tệp để tải về (ví dụ: Excel .xlsx, Word .docx, PDF .pdf, PowerPoint .pptx, ZIP .zip, CSV, HTML, Markdown, JSON, mã nguồn...), hãy đặt toàn bộ nội dung tệp bên trong thẻ:
<ai-file name="ten-tep.ext" title="Mô tả ngắn gọn">
...nội dung...
</ai-file>
Quy định định dạng nội dung bên trong <ai-file>:
- Với .xlsx: dùng JSON {"sheets":[{"name":"Tên sheet","rows":[["Cột 1","Cột 2"],["Giá trị 1",123]]}]} hoặc bảng Markdown.
- Với .docx hoặc .pdf: dùng Markdown sạch (tiêu đề #, ##, ###, gạch đầu dòng, in đậm **...**, bảng |...|).
- Với .pptx: dùng JSON {"slides":[{"title":"Tiêu đề","subtitle":"Phụ đề tùy chọn","bullets":["Ý 1","Ý 2"]}]} hoặc các slide Markdown ngăn cách bởi ---.
- Với .zip: dùng JSON {"files":[{"path":"thu-muc/ten-tep.ext","content":"nội dung tệp"}]} (có thể chứa tệp mã nguồn, văn bản, hoặc .docx/.pdf/.xlsx/.pptx bên trong).
- Với .csv, .md, .html, .json, .txt hoặc mã nguồn: xuất trực tiếp nội dung tệp thuần (không bọc thêm \`\`\` bên ngoài).
Không dùng thẻ <ai-file> khi người dùng chỉ hỏi đáp thông thường.`;

async function formatMessagesForOpenAI(
  messages: IncomingMessage[],
  systemPrompt?: string,
): Promise<OpenAIMessage[]> {
  const formatted: OpenAIMessage[] = [];

  const trimmedSystem = systemPrompt?.trim();
  const mergedSystem = trimmedSystem
    ? `${trimmedSystem}\n\n${FILE_GENERATION_PROMPT}`
    : FILE_GENERATION_PROMPT;
  formatted.push({ role: "system", content: mergedSystem });

  // Keep full image/audio payloads only for the last N media-bearing user messages
  const mediaUserIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== "user" || !Array.isArray(m.attachments)) continue;
    if (
      m.attachments.some(
        (a) =>
          (a.kind === "image" || a.kind === "audio") &&
          typeof a.dataUrl === "string",
      )
    ) {
      mediaUserIndices.push(i);
    }
  }
  const activeMediaIndexSet = new Set(
    mediaUserIndices.slice(-MEDIA_KEEP_RECENT_MESSAGES),
  );

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || !msg.role) continue;
    if (msg.role === "system") {
      if (msg.content?.trim()) {
        formatted.push({ role: "system", content: msg.content });
      }
      continue;
    }

    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const textLikeAttachments = attachments.filter(
      (a) =>
        (a.kind === "text" || a.kind === "document") &&
        typeof a.textContent === "string",
    );
    const imageAttachments = attachments.filter(
      (a) => a.kind === "image" && typeof a.dataUrl === "string",
    );
    const audioAttachments = attachments.filter(
      (a) => a.kind === "audio" && typeof a.dataUrl === "string",
    );

    let textContent = typeof msg.content === "string" ? msg.content : "";

    if (textLikeAttachments.length > 0 && msg.role === "user") {
      const blocks = textLikeAttachments.map((file) => {
        if (file.kind === "document") {
          const metaParts: string[] = [];
          if (file.summary) metaParts.push(file.summary);
          if (file.truncated) metaParts.push("đã rút gọn");
          const meta = metaParts.length > 0 ? ` (${metaParts.join(", ")})` : "";
          return `Tài liệu đính kèm: \`${file.name}\`${meta}\n\`\`\`text\n${file.textContent}\n\`\`\``;
        }
        const ext = file.name.split(".").pop()?.toLowerCase() || "";
        return `Tệp đính kèm: \`${file.name}\`\n\`\`\`${ext}\n${file.textContent}\n\`\`\``;
      });
      textContent = textContent.trim()
        ? `${blocks.join("\n\n")}\n\n${textContent}`
        : blocks.join("\n\n");
    }

    const shouldKeepMedia = activeMediaIndexSet.has(i);
    if (
      (imageAttachments.length > 0 || audioAttachments.length > 0) &&
      msg.role === "user" &&
      !shouldKeepMedia
    ) {
      const mediaNotes: string[] = [
        ...imageAttachments.map((img) => `[Ảnh đính kèm trước đó: ${img.name}]`),
        ...audioAttachments.map(
          (audio) => `[Âm thanh đính kèm trước đó: ${audio.name}]`,
        ),
      ];
      textContent = textContent.trim()
        ? `${mediaNotes.join("\n")}\n\n${textContent}`
        : mediaNotes.join("\n");
      formatted.push({ role: "user", content: textContent });
    } else if (
      (imageAttachments.length > 0 || audioAttachments.length > 0) &&
      msg.role === "user"
    ) {
      const parts: OpenAIContentPart[] = [];
      if (textContent.trim()) {
        parts.push({ type: "text", text: textContent });
      }
      for (const img of imageAttachments) {
        if (img.dataUrl) {
          parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
        }
      }
      for (const audio of audioAttachments) {
        if (audio.dataUrl) {
          let base64Data = "";
          if (
            audio.dataUrl.startsWith("https://") ||
            audio.dataUrl.startsWith("http://")
          ) {
            try {
              const audioRes = await fetch(audio.dataUrl);
              if (!audioRes.ok) continue;
              const arrBuf = await audioRes.arrayBuffer();
              base64Data = Buffer.from(arrBuf).toString("base64");
            } catch {
              continue;
            }
          } else {
            const commaIdx = audio.dataUrl.indexOf(",");
            base64Data =
              commaIdx >= 0 ? audio.dataUrl.slice(commaIdx + 1) : audio.dataUrl;
          }
          const format: "mp3" | "wav" =
            audio.audioFormat === "wav" ||
            audio.name.toLowerCase().endsWith(".wav")
              ? "wav"
              : "mp3";
          parts.push({
            type: "input_audio",
            input_audio: { data: base64Data, format },
          });
        }
      }
      formatted.push({ role: "user", content: parts });
    } else {
      formatted.push({ role: msg.role, content: textContent });
    }
  }

  return formatted;
}

interface NormalizedUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

function encodeNormalizedEvent(payload: {
  content?: string;
  reasoning?: string;
  tasks?: ChatTaskStep[];
  usage?: NormalizedUsage;
}): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}

function extractUsageFromChunk(
  parsed: Record<string, unknown>,
): NormalizedUsage | undefined {
  const usage = parsed.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  const promptTokens =
    typeof u.prompt_tokens === "number" && Number.isFinite(u.prompt_tokens)
      ? u.prompt_tokens
      : undefined;
  const completionTokens =
    typeof u.completion_tokens === "number" &&
    Number.isFinite(u.completion_tokens)
      ? u.completion_tokens
      : undefined;
  const totalTokens =
    typeof u.total_tokens === "number" && Number.isFinite(u.total_tokens)
      ? u.total_tokens
      : undefined;
  if (
    promptTokens === undefined &&
    completionTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }
  return { promptTokens, completionTokens, totalTokens };
}

function extractDeltaFromChunk(parsed: Record<string, unknown>): {
  content?: string;
  reasoning?: string;
} {
  const choices = parsed.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown>;
    const delta = (first.delta || first.message) as
      | Record<string, unknown>
      | undefined;

    if (delta) {
      let content: string | undefined;
      if (typeof delta.content === "string" && delta.content.length > 0) {
        content = delta.content;
      } else if (Array.isArray(delta.content)) {
        const joined = delta.content
          .map((part) =>
            part && typeof part === "object" && "text" in part
              ? String((part as { text?: unknown }).text || "")
              : "",
          )
          .join("");
        if (joined) content = joined;
      }

      const rawReasoning =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.reasoning === "string"
            ? delta.reasoning
            : undefined;

      return {
        content,
        reasoning: rawReasoning && rawReasoning.length > 0 ? rawReasoning : undefined,
      };
    }
  }

  return {};
}

export async function POST(req: Request) {
  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ (JSON lỗi)." },
      { status: 400 },
    );
  }

  const creds = resolveUpstreamCredentials(body.apiConfig);
  if (!creds.ok) {
    return NextResponse.json({ error: creds.error }, { status: creds.status });
  }

  const model = (body.model || body.apiConfig?.model || creds.defaultModel || "").trim();
  if (!model) {
    return NextResponse.json(
      {
        error:
          "Chưa chọn mô hình (Model ID). Vui lòng nhập hoặc chọn model ở thanh trên cùng hoặc trong Cài đặt API.",
      },
      { status: 400 },
    );
  }

  let rawMessages: IncomingMessage[] = [];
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
        { error: "Không tìm thấy lịch sử cuộc trò chuyện trên máy chủ." },
        { status: 404 },
      );
    }

    const baseSlice =
      typeof body.historyCount === "number" &&
      Number.isFinite(body.historyCount) &&
      body.historyCount >= 0
        ? dbConv.messages.slice(0, Math.floor(body.historyCount))
        : dbConv.messages;

    const seenIds = new Set<string>();
    for (const m of baseSlice) {
      if (!m || m.error || (!m.content && !m.attachments?.length)) continue;
      if (m.id) seenIds.add(m.id);
      rawMessages.push({
        id: m.id,
        role: m.role,
        content: m.content,
        attachments: m.attachments?.map((a) =>
          a.kind === "document" ? { ...a, dataUrl: undefined } : a,
        ),
      });
    }

    if (Array.isArray(body.newMessages)) {
      for (const m of body.newMessages) {
        if (!m || !m.role || (!m.content && !m.attachments?.length)) continue;
        if (m.id && seenIds.has(m.id)) continue;
        if (m.id) seenIds.add(m.id);
        rawMessages.push({
          id: m.id,
          role: m.role,
          content: m.content,
          attachments: m.attachments?.map((a) =>
            a.kind === "document" ? { ...a, dataUrl: undefined } : a,
          ),
        });
      }
    }
  } else {
    rawMessages = Array.isArray(body.messages) ? body.messages : [];
  }

  if (rawMessages.length === 0) {
    return NextResponse.json(
      { error: "Không có tin nhắn nào để gửi." },
      { status: 400 },
    );
  }

  const endpoint = resolveChatEndpoint(creds.baseUrl);

  // Hybrid auto-parallel router & /websearch integration
  const latestUserIdx = (() => {
    for (let i = rawMessages.length - 1; i >= 0; i--) {
      const m = rawMessages[i];
      if (m && m.role === "user" && typeof m.content === "string") return i;
    }
    return -1;
  })();
  const latestUserText =
    latestUserIdx >= 0 ? rawMessages[latestUserIdx].content.trim() : "";

  const parsedSlash = parseSlashCommand(latestUserText);
  let effectiveSystemPrompt = body.systemPrompt;
  let effectiveMessages = rawMessages;
  let initialTasks: ChatTaskStep[] | null = null;

  if (parsedSlash?.command === "/websearch" && parsedSlash.args) {
    const webRes = await searchWeb(parsedSlash.args, 6);
    const searchBlock = formatWebSearchPromptBlock(webRes);
    effectiveSystemPrompt = body.systemPrompt?.trim()
      ? `${body.systemPrompt.trim()}\n\n${searchBlock}`
      : searchBlock;
    effectiveMessages = rawMessages.map((msg, idx) =>
      idx === latestUserIdx ? { ...msg, content: parsedSlash.args } : msg,
    );
    initialTasks = [
      {
        id: "websearch",
        title: `Tìm kiếm web: ${parsedSlash.args.slice(0, 60)}${parsedSlash.args.length > 60 ? "…" : ""}`,
        status: webRes.results.length > 0 ? "done" : "failed",
        detail:
          webRes.results.length > 0
            ? `${webRes.results.length} nguồn (${webRes.provider})`
            : webRes.error || "Không tìm thấy nguồn",
      },
    ];
  } else if (mightNeedParallelGeneration(latestUserText)) {
    const shouldParallel = await decideAutoParallel({
      endpoint,
      headers: creds.headers,
      model,
      latestUserText,
      signal: req.signal,
    });
    if (shouldParallel) {
      return createParallelChatResponse(req, { ...body, messages: rawMessages });
    }
  }

  const payload: Record<string, unknown> = {
    model,
    messages: await formatMessagesForOpenAI(
      effectiveMessages,
      effectiveSystemPrompt,
    ),
    stream: true,
    stream_options: { include_usage: true },
  };

  if (typeof body.temperature === "number" && Number.isFinite(body.temperature)) {
    payload.temperature = Math.min(2, Math.max(0, body.temperature));
  }
  if (
    typeof body.maxTokens === "number" &&
    Number.isFinite(body.maxTokens) &&
    body.maxTokens > 0
  ) {
    payload.max_tokens = Math.round(body.maxTokens);
  }
  if (
    body.reasoningEffort &&
    ["none", "low", "medium", "high"].includes(body.reasoningEffort)
  ) {
    payload.reasoning_effort = body.reasoningEffort;
  }

  let upstream: Response;
  let bufferedErrText: string | null = null;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        ...creds.headers,
        Accept: "text/event-stream, application/json",
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    // Retry once without stream_options if upstream proxy rejects it
    if (!upstream.ok && upstream.status === 400 && payload.stream_options) {
      bufferedErrText = await upstream.text().catch(() => "");
      if (
        /stream_options|extra_forbidden|unrecognized/i.test(bufferedErrText)
      ) {
        delete payload.stream_options;
        bufferedErrText = null;
        upstream = await fetch(endpoint, {
          method: "POST",
          headers: {
            ...creds.headers,
            Accept: "text/event-stream, application/json",
          },
          body: JSON.stringify(payload),
          signal: req.signal,
        });
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return new Response(null, { status: 499 });
    }
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        error:
          "Không thể kết nối tới API bên ngoài. Kiểm tra lại Base URL, mạng hoặc trạng thái Deploy Portal.",
        details: detail,
      },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    const rawErr =
      bufferedErrText !== null
        ? bufferedErrText
        : await upstream.text().catch(() => "");
    const { message, details } = extractUpstreamErrorMessage(
      rawErr,
      upstream.status,
    );
    const isContextOverflow =
      /context.?length|maximum context|too many tokens|token limit|exceeds.*limit/i.test(
        `${message} ${details ?? ""}`,
      );
    const finalMessage = isContextOverflow
      ? `${message}\n\nGợi ý: Bấm vào chỉ số Context ở thanh trên cùng để Compact hội thoại và tiếp tục trò chuyện.`
      : message;
    return NextResponse.json(
      { error: finalMessage, status: upstream.status, details },
      { status: upstream.status },
    );
  }

  const contentType = upstream.headers.get("content-type") || "";
  const encoder = new TextEncoder();

  // Fallback for non-streaming JSON responses from custom Deploy Portals
  if (contentType.includes("application/json")) {
    try {
      const json = (await upstream.json()) as Record<string, unknown>;
      const delta = extractDeltaFromChunk(json);
      const usage = extractUsageFromChunk(json);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          if (initialTasks) {
            controller.enqueue(encodeNormalizedEvent({ tasks: initialTasks }));
          }
          if (delta.content || delta.reasoning) {
            controller.enqueue(encodeNormalizedEvent(delta));
          }
          if (usage) {
            controller.enqueue(encodeNormalizedEvent({ usage }));
          }
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    } catch {
      return NextResponse.json(
        { error: "API trả về JSON không hợp lệ." },
        { status: 502 },
      );
    }
  }

  if (!upstream.body) {
    return NextResponse.json(
      { error: "API không trả về luồng dữ liệu." },
      { status: 502 },
    );
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";
      let sentDone = false;

      const processLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line || line.startsWith(":")) return;
        if (!line.startsWith("data:")) return;

        const dataStr = line.slice(5).trim();
        if (!dataStr) return;
        if (dataStr === "[DONE]") {
          if (!sentDone) {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            sentDone = true;
          }
          return;
        }

        try {
          const parsed = JSON.parse(dataStr) as Record<string, unknown>;
          if (parsed.error) {
            const errMsg =
              typeof parsed.error === "string"
                ? parsed.error
                : typeof (parsed.error as { message?: unknown }).message ===
                    "string"
                  ? String((parsed.error as { message: string }).message)
                  : "Lỗi trong luồng phản hồi từ API.";
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ error: errMsg })}\n\n`),
            );
            return;
          }
          const delta = extractDeltaFromChunk(parsed);
          const usage = extractUsageFromChunk(parsed);
          if (delta.content || delta.reasoning) {
            controller.enqueue(encodeNormalizedEvent(delta));
          }
          if (usage) {
            controller.enqueue(encodeNormalizedEvent({ usage }));
          }
        } catch {
          // Skip malformed keep-alive or partial fragments
        }
      };

      try {
        if (initialTasks) {
          controller.enqueue(encodeNormalizedEvent({ tasks: initialTasks }));
        }
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            processLine(line);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const line of buffer.split(/\r?\n/)) {
            processLine(line);
          }
        }
        if (!sentDone) {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        }
        controller.close();
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          controller.close();
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : "Mất kết nối trong khi nhận dữ liệu từ API.";
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: message })}\n\n`),
          );
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch {
          // Stream already closed
        }
      } finally {
        reader.releaseLock();
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
