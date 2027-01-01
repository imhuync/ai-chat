import { NextResponse } from "next/server";
import { parseThinkTags, resolveChatEndpoint } from "@/lib/api-utils";
import {
  extractUpstreamErrorMessage,
  resolveUpstreamCredentials,
  type IncomingApiConfig,
} from "@/lib/server-config";
import type { ChatTaskStep, MessageAttachment } from "@/types/chat";

const MAX_FILES = 12;
const CONCURRENCY = 4;

export interface IncomingParallelMessage {
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: MessageAttachment[];
}

export interface ChatParallelRequestBody {
  messages?: IncomingParallelMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  apiConfig?: IncomingApiConfig;
}

interface PlannedFile {
  path: string;
  task: string;
}

interface PlanResult {
  archiveName: string;
  summary: string;
  files: PlannedFile[];
}

const encoder = new TextEncoder();

function encodeSseEvent(payload: {
  content?: string;
  reasoning?: string;
  tasks?: ChatTaskStep[];
}): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
}

function sanitizeArchivePath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => segment.replace(/[\u0000-\u001f<>:"|?*]/g, "_").trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .join("/");
  return cleaned || "file.txt";
}

function ensureZipName(rawName?: string): string {
  const cleaned = (rawName || "project-bundle.zip")
    .replace(/[/\\:*?"<>|]/g, "-")
    .trim();
  const withExt = cleaned.toLowerCase().endsWith(".zip")
    ? cleaned
    : `${cleaned || "project-bundle"}.zip`;
  return withExt;
}

function stripOuterCodeFence(raw: string, ext: string): string {
  const trimmed = raw.trim();
  if (ext === "md" || ext === "markdown") return trimmed;
  const match = /^```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function extractFirstJsonObject(raw: string): string {
  const trimmed = parseThinkTags(raw).content.trim();
  const fenceMatch = /^```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end > start) {
    return candidate.slice(start, end + 1);
  }
  return candidate;
}

function formatHistoryText(messages: IncomingParallelMessage[]): string {
  const lines: string[] = [];
  for (const msg of messages) {
    if (!msg || !msg.role || msg.role === "system") continue;
    const roleLabel = msg.role === "user" ? "Người dùng" : "Trợ lý";
    const attNames = Array.isArray(msg.attachments)
      ? msg.attachments.map((a) => a.name).filter(Boolean)
      : [];
    const textAttachments = Array.isArray(msg.attachments)
      ? msg.attachments
          .filter(
            (a) =>
              (a.kind === "text" || a.kind === "document") &&
              typeof a.textContent === "string",
          )
          .map(
            (a) =>
              `[Tệp đính kèm: ${a.name}]\n${(a.textContent || "").slice(0, 6000)}`,
          )
      : [];

    const parts: string[] = [];
    if (textAttachments.length > 0) parts.push(textAttachments.join("\n\n"));
    if (msg.content?.trim()) parts.push(msg.content.trim());
    else if (attNames.length > 0) parts.push(`(Đính kèm: ${attNames.join(", ")})`);

    if (parts.length > 0) {
      lines.push(`### ${roleLabel}\n${parts.join("\n\n")}`);
    }
  }
  return lines.join("\n\n---\n\n");
}

function formatGuidanceForExtension(ext: string): string {
  if (ext === "xlsx") {
    return 'Trả về DUY NHẤT JSON hợp lệ theo dạng {"sheets":[{"name":"Tên sheet","rows":[["Cột 1","Cột 2"],["Giá trị 1",123]]}]} (không bọc markdown).';
  }
  if (ext === "pptx") {
    return 'Trả về DUY NHẤT JSON hợp lệ theo dạng {"slides":[{"title":"Tiêu đề","subtitle":"Phụ đề tùy chọn","bullets":["Ý 1","Ý 2"]}]} (không bọc markdown).';
  }
  if (ext === "docx" || ext === "pdf") {
    return "Trả về nội dung Markdown sạch, có cấu trúc rõ ràng (#, ##, gạch đầu dòng, **in đậm**, bảng |...|). Không thêm lời giải thích ngoài tài liệu.";
  }
  return "Trả về DUY NHẤT nội dung hoàn chỉnh của tệp (không bọc ``` bên ngoài, không thêm lời chào hay giải thích thừa).";
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function callUpstreamOnce({
  endpoint,
  headers,
  model,
  messages,
  temperature,
  maxTokens,
  signal,
}: {
  endpoint: string;
  headers: Record<string, string>;
  model: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal: AbortSignal;
}): Promise<string> {
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: false,
  };
  if (typeof temperature === "number" && Number.isFinite(temperature)) {
    payload.temperature = Math.min(2, Math.max(0, temperature));
  }
  if (
    typeof maxTokens === "number" &&
    Number.isFinite(maxTokens) &&
    maxTokens > 0
  ) {
    payload.max_tokens = Math.round(maxTokens);
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...headers,
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const rawErr = await res.text().catch(() => "");
    const { message } = extractUpstreamErrorMessage(rawErr, res.status);
    throw new Error(message);
  }

  const json = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };
  const rawContent = json.choices?.[0]?.message?.content;
  if (typeof rawContent === "string") return rawContent;
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function parsePlanResponse(raw: string): PlanResult | null {
  try {
    const jsonStr = extractFirstJsonObject(raw);
    const parsed = JSON.parse(jsonStr) as {
      archiveName?: unknown;
      summary?: unknown;
      files?: unknown;
    };
    if (!parsed || !Array.isArray(parsed.files)) return null;

    const seen = new Set<string>();
    const files: PlannedFile[] = [];
    for (const item of parsed.files) {
      if (!item || typeof item !== "object") continue;
      const obj = item as { path?: unknown; name?: unknown; task?: unknown };
      const rawPath =
        typeof obj.path === "string" && obj.path.trim()
          ? obj.path.trim()
          : typeof obj.name === "string" && obj.name.trim()
            ? obj.name.trim()
            : "";
      if (!rawPath) continue;
      const safePath = sanitizeArchivePath(rawPath);
      if (seen.has(safePath)) continue;
      seen.add(safePath);
      const task =
        typeof obj.task === "string" && obj.task.trim()
          ? obj.task.trim()
          : `Viết nội dung hoàn chỉnh cho ${safePath}`;
      files.push({ path: safePath, task });
      if (files.length >= MAX_FILES) break;
    }
    if (files.length === 0) return null;

    return {
      archiveName: ensureZipName(
        typeof parsed.archiveName === "string" ? parsed.archiveName : undefined,
      ),
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : `Gói ${files.length} tệp tạo song song`,
      files,
    };
  } catch {
    return null;
  }
}

const STRONG_ARCHIVE_CUE_REGEX = /(?:\.zip\b|\bzip\b|đóng gói|nén thành)/i;
const CREATE_VERB_REGEX =
  /(?:tạo|viết|xuất|sinh|làm|xây dựng|build|create|generate|export|scaffold|gộp)/i;
const MULTI_FILE_CUE_REGEX =
  /(?:zip|nhiều file|nhiều tệp|các file|các tệp|bộ file|bộ tệp|bộ tài liệu|dự án|project|thư mục|folder|source code|mã nguồn|trọn bộ|full code|repo|\b[2-9]\s*(?:file|tệp)\b|\b\d{2,}\s*(?:file|tệp)\b)/i;

/**
 * Fast 0ms pre-filter to decide whether to ask the LLM router if parallel
 * multi-file generation is appropriate. Normal chat turns skip the router completely.
 */
export function mightNeedParallelGeneration(latestUserText: string): boolean {
  const text = latestUserText.trim();
  if (!text) return false;
  if (STRONG_ARCHIVE_CUE_REGEX.test(text)) return true;
  return CREATE_VERB_REGEX.test(text) && MULTI_FILE_CUE_REGEX.test(text);
}

/**
 * Lightweight LLM router called only when the pre-filter matches.
 * Returns true ONLY when the user wants an actual .zip archive or 2+ generated files.
 */
export async function decideAutoParallel({
  endpoint,
  headers,
  model,
  latestUserText,
  signal,
}: {
  endpoint: string;
  headers: Record<string, string>;
  model: string;
  latestUserText: string;
  signal: AbortSignal;
}): Promise<boolean> {
  if (signal.aborted) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);
  const onParentAbort = () => controller.abort();
  signal.addEventListener("abort", onParentAbort, { once: true });

  try {
    const raw = await callUpstreamOnce({
      endpoint,
      headers,
      model,
      messages: [
        {
          role: "system",
          content: `Bạn là bộ định tuyến yêu cầu (Router). Trả về DUY NHẤT JSON hợp lệ: {"parallel":true} hoặc {"parallel":false}.
Chọn {"parallel":true} CHỈ KHI người dùng đang yêu cầu bạn trực tiếp TẠO/SINH RA một gói tệp .zip HOẶC từ 2 tệp/tài liệu riêng biệt trở lên ngay bây giờ.
Chọn {"parallel":false} nếu người dùng chỉ:
- Hỏi cách làm, khái niệm, giải thích (ví dụ: "cách tạo file zip bằng Python")
- Review/debug/chỉnh sửa đoạn code có sẵn
- Chỉ cần 1 câu trả lời văn bản hoặc 1 tệp duy nhất.`,
        },
        {
          role: "user",
          content: latestUserText.slice(0, 1000),
        },
      ],
      temperature: 0,
      maxTokens: 256,
      signal: controller.signal,
    });

    const jsonStr = extractFirstJsonObject(raw);
    const parsed = JSON.parse(jsonStr) as { parallel?: unknown };
    return parsed?.parallel === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", onParentAbort);
  }
}

export async function createParallelChatResponse(
  req: Request,
  body: ChatParallelRequestBody,
): Promise<Response> {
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
      {
        error:
          "Chưa chọn mô hình (Model ID). Vui lòng nhập hoặc chọn model trước khi chạy chế độ song song.",
      },
      { status: 400 },
    );
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  if (rawMessages.length === 0) {
    return NextResponse.json(
      { error: "Không có tin nhắn nào để gửi." },
      { status: 400 },
    );
  }

  const endpoint = resolveChatEndpoint(creds.baseUrl);
  const historyContext = formatHistoryText(rawMessages);
  const userSystemPrompt = body.systemPrompt?.trim();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const startedAllAt = Date.now();
      const send = (payload: {
        content?: string;
        reasoning?: string;
        tasks?: ChatTaskStep[];
      }) => {
        try {
          controller.enqueue(encodeSseEvent(payload));
        } catch {
          // Stream closed
        }
      };

      const finish = () => {
        try {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch {
          // Already closed
        }
      };

      const tasks: ChatTaskStep[] = [
        {
          id: "plan",
          title: "Phân tích yêu cầu & chia danh sách tệp",
          status: "in_progress",
        },
      ];
      const emitTasks = () => {
        send({ tasks: tasks.map((t) => ({ ...t })) });
      };
      const updateTask = (id: string, patch: Partial<ChatTaskStep>) => {
        const found = tasks.find((t) => t.id === id);
        if (found) {
          Object.assign(found, patch);
        }
        emitTasks();
      };

      try {
        // Stage 1: Plan the archive structure and per-file tasks
        const planStartedAt = Date.now();
        emitTasks();

        const plannerSystem = [
          userSystemPrompt,
          `Bạn là bộ lập kế hoạch kiến trúc tệp (Planner). Hãy phân tích yêu cầu của người dùng và chia thành các tệp độc lập để nhiều worker LLM viết song song rồi đóng gói thành 1 file .zip.
Trả về DUY NHẤT JSON hợp lệ (không thêm lời giải thích, không bọc \`\`\`):
{
  "archiveName": "ten-goi.zip",
  "summary": "Mô tả ngắn gọn bằng tiếng Việt (tối đa 80 ký tự)",
  "files": [
    { "path": "thu-muc/ten-tep.ext", "task": "Mô tả chi tiết nội dung cần viết, các hàm/export/giao diện để khớp với các tệp khác" }
  ]
}
Quy tắc:
- Tối đa ${MAX_FILES} tệp, chọn số lượng vừa đủ và thực tế.
- Đường dẫn dùng dấu \`/\`, không có \`..\` hoặc dấu \`/\` ở đầu.
- Hỗ trợ mọi tệp văn bản/mã nguồn cũng như .xlsx, .docx, .pdf, .pptx.`,
        ]
          .filter(Boolean)
          .join("\n\n");

        const planRaw = await callUpstreamOnce({
          endpoint,
          headers: creds.headers,
          model,
          messages: [
            { role: "system", content: plannerSystem },
            { role: "user", content: historyContext },
          ],
          temperature: 0.3,
          maxTokens: 2048,
          signal: req.signal,
        });

        const plan = parsePlanResponse(planRaw);
        if (!plan) {
          updateTask("plan", {
            status: "failed",
            detail: "Không thể phân tách danh sách tệp",
            durationMs: Date.now() - planStartedAt,
          });
          send({
            content:
              "Không thể tự động chia danh sách tệp từ yêu cầu này. Bạn hãy thử mô tả cụ thể hơn các tệp cần tạo nhé.",
          });
          finish();
          return;
        }

        const workerCount = Math.min(CONCURRENCY, plan.files.length);
        const planTask = tasks.find((t) => t.id === "plan");
        if (planTask) {
          planTask.status = "done";
          planTask.title = `Chia thành ${plan.files.length} tệp (tối đa ${workerCount} luồng song song)`;
          planTask.durationMs = Date.now() - planStartedAt;
        }
        for (let i = 0; i < plan.files.length; i++) {
          tasks.push({
            id: `file-${i}`,
            title: `Tạo ${plan.files[i].path}`,
            status: "pending",
          });
        }
        tasks.push({
          id: "pack",
          title: `Đóng gói ${plan.archiveName}`,
          status: "pending",
        });
        emitTasks();

        // Stage 2: Parallel fan-out worker pool
        const fullTreeText = plan.files
          .map((f) => `- ${f.path}: ${f.task}`)
          .join("\n");

        const results: Array<{
          path: string;
          content: string;
          error?: string;
        }> = new Array(plan.files.length);

        let nextIndex = 0;

        const runWorker = async () => {
          while (true) {
            if (req.signal.aborted) return;
            const currentIdx = nextIndex++;
            if (currentIdx >= plan.files.length) return;

            const file = plan.files[currentIdx];
            const ext = file.path.split(".").pop()?.toLowerCase() || "";
            const fileStart = Date.now();
            updateTask(`file-${currentIdx}`, { status: "in_progress" });

            const workerSystem = [
              userSystemPrompt,
              `Bạn là Worker chuyên trách viết DUY NHẤT tệp \`${file.path}\` trong một gói dự án/tài liệu gồm nhiều tệp chạy song song.`,
              formatGuidanceForExtension(ext),
              "Đảm bảo tên hàm, import/export, đường dẫn và nội dung nhất quán với cây tệp đã hoạch định.",
            ]
              .filter(Boolean)
              .join("\n\n");

            const workerUser = [
              `## Yêu cầu gốc\n${historyContext}`,
              `## Toàn bộ cây tệp\n${fullTreeText}`,
              `## Nhiệm vụ của riêng bạn\nTệp: \`${file.path}\`\nYêu cầu chi tiết: ${file.task}`,
            ].join("\n\n");

            try {
              const rawFileContent = await callUpstreamOnce({
                endpoint,
                headers: creds.headers,
                model,
                messages: [
                  { role: "system", content: workerSystem },
                  { role: "user", content: workerUser },
                ],
                temperature: body.temperature,
                maxTokens: body.maxTokens,
                signal: req.signal,
              });
              const cleanedContent = stripOuterCodeFence(rawFileContent, ext);
              results[currentIdx] = {
                path: file.path,
                content: cleanedContent,
              };
              updateTask(`file-${currentIdx}`, {
                status: "done",
                durationMs: Date.now() - fileStart,
              });
            } catch (err) {
              if (req.signal.aborted) return;
              const message =
                err instanceof Error ? err.message : "Lỗi không xác định";
              results[currentIdx] = {
                path: file.path,
                content: "",
                error: message,
              };
              updateTask(`file-${currentIdx}`, {
                status: "failed",
                detail: message,
                durationMs: Date.now() - fileStart,
              });
            }
          }
        };

        await Promise.all(
          Array.from({ length: workerCount }, () => runWorker()),
        );

        if (req.signal.aborted) {
          finish();
          return;
        }

        // Stage 3: Assemble summary + <ai-file name="*.zip"> block
        const succeeded = results.filter((r) => r && !r.error);
        const failed = results.filter((r) => r && r.error);
        const totalSec = ((Date.now() - startedAllAt) / 1000).toFixed(1);

        if (succeeded.length === 0) {
          updateTask("pack", {
            status: "failed",
            detail: "Không có tệp nào tạo thành công",
          });
          send({
            content:
              "Tất cả các tác vụ tạo tệp song song đều gặp lỗi.\n\n" +
              failed.map((f) => `- \`${f.path}\`: ${f.error}`).join("\n"),
          });
          finish();
          return;
        }

        const packStart = Date.now();
        updateTask("pack", { status: "in_progress" });

        const summaryLines: string[] = [
          `Đã tự động chia task và tạo song song **${succeeded.length}/${plan.files.length}** tệp trong **${totalSec}s** (tối đa ${workerCount} luồng đồng thời):`,
          "",
          ...succeeded.map((f) => `- \`${f.path}\``),
        ];
        if (failed.length > 0) {
          summaryLines.push(
            "",
            "**Tệp gặp lỗi:**",
            ...failed.map((f) => `- \`${f.path}\`: ${f.error}`),
          );
        }

        const zipPayload = JSON.stringify({
          files: succeeded.map((f) => ({
            path: f.path,
            content: f.content,
          })),
        });

        const safeTitle = escapeXmlAttr(plan.summary);
        const finalContent = [
          summaryLines.join("\n"),
          "",
          `<ai-file name="${escapeXmlAttr(plan.archiveName)}" title="${safeTitle}">`,
          zipPayload,
          `</ai-file>`,
        ].join("\n");

        updateTask("pack", {
          status: "done",
          durationMs: Date.now() - packStart,
        });
        send({ content: finalContent });
        finish();
      } catch (err) {
        if (!req.signal.aborted) {
          const message =
            err instanceof Error
              ? err.message
              : "Lỗi không xác định khi chạy chế độ song song.";
          send({ content: `Không thể hoàn tất tạo tệp song song: ${message}` });
        }
        finish();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
