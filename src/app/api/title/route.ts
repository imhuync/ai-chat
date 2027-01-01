import { NextResponse } from "next/server";
import { parseThinkTags, resolveChatEndpoint } from "@/lib/api-utils";
import {
  resolveUpstreamCredentials,
  type IncomingApiConfig,
} from "@/lib/server-config";

interface TitleRequestBody {
  userMessage?: string;
  assistantMessage?: string;
  attachmentNames?: string[];
  conversationSnippet?: string;
  model?: string;
  apiConfig?: IncomingApiConfig;
}

const MAX_TITLE_LENGTH = 64;

function sanitizeTitle(raw: string): string | null {
  if (!raw) return null;
  const withoutThink = parseThinkTags(raw).content;
  const firstLine = withoutThink
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  let cleaned = firstLine
    .replace(/^(?:tiêu\s*đề|title)\s*:\s*/i, "")
    .replace(/^[#\-*•]+\s*/, "")
    .replace(/^["'`«“‘]+|["'`»”’]+$/g, "")
    .replace(/[\s]+/g, " ")
    .replace(/[.。:：;；]+$/g, "")
    .trim();

  if (cleaned.startsWith('"') || cleaned.startsWith("'")) {
    cleaned = cleaned.replace(/^["'`]+|["'`]+$/g, "").trim();
  }

  if (!cleaned) return null;
  if (cleaned.length > MAX_TITLE_LENGTH) {
    cleaned = `${cleaned.slice(0, MAX_TITLE_LENGTH).trimEnd()}…`;
  }
  return cleaned;
}

function extractMessageText(json: Record<string, unknown>): string {
  const choices = json.choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const first = choices[0] as Record<string, unknown>;
  const message = (first.message || first.delta) as
    | Record<string, unknown>
    | undefined;
  if (!message) return "";

  if (typeof message.content === "string") {
    return message.content;
  }
  if (Array.isArray(message.content)) {
    return message.content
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
  let body: TitleRequestBody;
  try {
    body = (await req.json()) as TitleRequestBody;
  } catch {
    return NextResponse.json({ title: null });
  }

  const creds = resolveUpstreamCredentials(body.apiConfig);
  if (!creds.ok) {
    return NextResponse.json({ title: null });
  }

  const model = (
    body.model ||
    body.apiConfig?.model ||
    creds.defaultModel ||
    ""
  ).trim();
  if (!model) {
    return NextResponse.json({ title: null });
  }

  const userText = (body.userMessage || "").trim().slice(0, 600);
  const assistantText = (body.assistantMessage || "").trim().slice(0, 600);
  const snippetText = (body.conversationSnippet || "").trim().slice(0, 1200);
  const attachments = Array.isArray(body.attachmentNames)
    ? body.attachmentNames.filter((n) => typeof n === "string" && n.trim()).slice(0, 5)
    : [];

  if (!userText && !assistantText && !snippetText && attachments.length === 0) {
    return NextResponse.json({ title: null });
  }

  const promptParts: string[] = [];
  if (attachments.length > 0) {
    promptParts.push(`Tệp đính kèm: ${attachments.join(", ")}`);
  }
  if (snippetText) {
    promptParts.push(`Tóm tắt hội thoại:\n${snippetText}`);
  } else {
    if (userText) {
      promptParts.push(`Người dùng: ${userText}`);
    }
    if (assistantText) {
      promptParts.push(`Trợ lý: ${assistantText}`);
    }
  }

  const endpoint = resolveChatEndpoint(creds.baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: creds.headers,
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0.3,
        max_tokens: 512,
        messages: [
          {
            role: "system",
            content:
              "Hãy đặt MỘT tiêu đề cực ngắn (3–7 từ) cho cuộc trò chuyện sau, cùng ngôn ngữ với người dùng. Chỉ trả về đúng tiêu đề, không dấu ngoặc kép, không markdown, không tiền tố như 'Tiêu đề:', không dấu chấm ở cuối.",
          },
          {
            role: "user",
            content: promptParts.join("\n\n"),
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return NextResponse.json({ title: null });
    }

    const json = (await res.json()) as Record<string, unknown>;
    const raw = extractMessageText(json);
    return NextResponse.json({ title: sanitizeTitle(raw) });
  } catch {
    return NextResponse.json({ title: null });
  } finally {
    clearTimeout(timeout);
  }
}
