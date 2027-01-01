import type { ChatMessage } from "@/types/chat";

export const MEDIA_KEEP_RECENT_MESSAGES = 4;

const SYSTEM_PROMPT_OVERHEAD_CHARS = 1100;
const CHARS_PER_TOKEN_ESTIMATE = 3.3;
const ACTIVE_MEDIA_TOKENS_ESTIMATE = 1000;
const PRUNED_MEDIA_TOKENS_ESTIMATE = 25;

export function getModelContextWindow(model?: string | null): number {
  const m = (model ?? "").toLowerCase().trim();
  if (!m) return 128_000;

  if (
    m.includes("gemini-2.5") ||
    m.includes("gemini-2.0") ||
    m.includes("gemini-1.5") ||
    m.includes("deepseek-v4") ||
    m.includes("qwen3") ||
    m.includes("gpt-4.1")
  ) {
    return 1_000_000;
  }

  if (
    m.includes("claude-3") ||
    m.includes("claude-4") ||
    m.includes("claude-sonnet") ||
    m.includes("claude-opus") ||
    m.includes("claude-haiku")
  ) {
    return 200_000;
  }

  if (
    m.includes("gpt-4o") ||
    m.includes("gpt-5") ||
    m.includes("o1") ||
    m.includes("o3") ||
    m.includes("o4") ||
    m.includes("deepseek-v3") ||
    m.includes("deepseek-r1") ||
    m.includes("deepseek-chat") ||
    m.includes("deepseek-reasoner") ||
    m.includes("llama-3.3") ||
    m.includes("llama-3.1") ||
    m.includes("mistral")
  ) {
    return 128_000;
  }

  return 128_000;
}

export function formatTokenCount(tokens: number): string {
  const n = Math.max(0, Number.isFinite(tokens) ? tokens : 0);
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  }
  return `${Math.round(n)}`;
}

export interface ContextUsageSummary {
  messageCount: number;
  userChars: number;
  assistantChars: number;
  attachmentChars: number;
  totalImageCount: number;
  activeImageCount: number;
  prunedImageCount: number;
  totalAudioCount: number;
  activeAudioCount: number;
  tokens: number;
  estimatedTokens: number;
  limitTokens: number;
  rawPercent: number;
  percent: number;
  isExact: boolean;
  status: "normal" | "warning" | "danger";
}

export function estimateConversationContext(
  messages: ChatMessage[],
  systemPrompt?: string,
  model?: string | null,
  reportedPromptTokens?: number | null,
  knownContextWindow?: number | null,
): ContextUsageSummary {
  const validMessages = messages.filter(
    (m) => m && !m.error && (m.content || m.attachments?.length),
  );

  // Identify user messages containing image or audio attachments
  const mediaUserIndices: number[] = [];
  for (let i = 0; i < validMessages.length; i++) {
    const msg = validMessages[i];
    if (msg.role !== "user" || !Array.isArray(msg.attachments)) continue;
    if (
      msg.attachments.some(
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

  let userChars = 0;
  let assistantChars = 0;
  let attachmentChars = 0;
  let totalImageCount = 0;
  let activeImageCount = 0;
  let totalAudioCount = 0;
  let activeAudioCount = 0;

  for (let i = 0; i < validMessages.length; i++) {
    const msg = validMessages[i];
    const contentLen = typeof msg.content === "string" ? msg.content.length : 0;

    if (msg.role === "user") {
      userChars += contentLen;
    } else if (msg.role === "assistant") {
      assistantChars += contentLen;
    } else {
      userChars += contentLen;
    }

    if (msg.role === "user" && Array.isArray(msg.attachments)) {
      const keepMedia = activeMediaIndexSet.has(i);
      for (const att of msg.attachments) {
        if (
          (att.kind === "text" || att.kind === "document") &&
          typeof att.textContent === "string"
        ) {
          attachmentChars += att.textContent.length;
        } else if (att.kind === "image" && typeof att.dataUrl === "string") {
          totalImageCount++;
          if (keepMedia) activeImageCount++;
        } else if (att.kind === "audio" && typeof att.dataUrl === "string") {
          totalAudioCount++;
          if (keepMedia) activeAudioCount++;
        }
      }
    }
  }

  const prunedImageCount = Math.max(0, totalImageCount - activeImageCount);
  const prunedAudioCount = Math.max(0, totalAudioCount - activeAudioCount);

  const totalChars =
    userChars +
    assistantChars +
    attachmentChars +
    (systemPrompt?.trim().length ?? 0) +
    SYSTEM_PROMPT_OVERHEAD_CHARS;

  const estimatedTokens =
    Math.round(totalChars / CHARS_PER_TOKEN_ESTIMATE) +
    (activeImageCount + activeAudioCount) * ACTIVE_MEDIA_TOKENS_ESTIMATE +
    (prunedImageCount + prunedAudioCount) * PRUNED_MEDIA_TOKENS_ESTIMATE;

  const isExact =
    typeof reportedPromptTokens === "number" &&
    Number.isFinite(reportedPromptTokens) &&
    reportedPromptTokens > 0;
  const tokens = isExact ? Math.round(reportedPromptTokens) : estimatedTokens;

  const limitTokens =
    typeof knownContextWindow === "number" &&
    Number.isFinite(knownContextWindow) &&
    knownContextWindow > 0
      ? Math.round(knownContextWindow)
      : getModelContextWindow(model);
  const rawPercent =
    limitTokens > 0 ? Math.round((tokens / limitTokens) * 100) : 0;
  const percent = Math.min(100, Math.max(0, rawPercent));
  const status: "normal" | "warning" | "danger" =
    rawPercent >= 85 ? "danger" : rawPercent >= 65 ? "warning" : "normal";

  return {
    messageCount: validMessages.length,
    userChars,
    assistantChars,
    attachmentChars,
    totalImageCount,
    activeImageCount,
    prunedImageCount,
    totalAudioCount,
    activeAudioCount,
    tokens,
    estimatedTokens,
    limitTokens,
    rawPercent,
    percent,
    isExact,
    status,
  };
}
