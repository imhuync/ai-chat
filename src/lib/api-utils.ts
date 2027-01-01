import type { CustomHeaderEntry } from "@/types/chat";

export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, "");
}

export function validateExternalUrl(rawUrl: string): {
  valid: boolean;
  url?: URL;
  error?: string;
} {
  const cleaned = normalizeBaseUrl(rawUrl);
  if (!cleaned) {
    return { valid: false, error: "Chưa nhập Base URL của API." };
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        valid: false,
        error: "Base URL chỉ hỗ trợ giao thức http:// hoặc https://.",
      };
    }
    return { valid: true, url: parsed };
  } catch {
    return {
      valid: false,
      error: "Base URL không hợp lệ. Ví dụ: https://portal.domain.com/v1",
    };
  }
}

export function resolveChatEndpoint(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) return "";
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

export function resolveModelsEndpoint(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) return "";
  if (clean.endsWith("/chat/completions")) {
    return clean.replace(/\/chat\/completions$/, "/models");
  }
  if (clean.endsWith("/models")) return clean;
  return `${clean}/models`;
}

export function extractHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(normalizeBaseUrl(rawUrl));
    return parsed.host;
  } catch {
    return null;
  }
}

export function buildUpstreamHeaders(
  apiKey?: string,
  customHeaders?: CustomHeaderEntry[],
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  let hasCustomAuth = false;
  if (Array.isArray(customHeaders)) {
    for (const entry of customHeaders) {
      const k = entry?.key?.trim();
      const v = entry?.value?.trim();
      if (!k || !v) continue;
      if (k.toLowerCase() === "host" || k.toLowerCase() === "content-length") {
        continue;
      }
      if (k.toLowerCase() === "authorization") {
        hasCustomAuth = true;
      }
      headers[k] = v;
    }
  }

  const trimmedKey = apiKey?.trim();
  if (trimmedKey && !hasCustomAuth) {
    headers["Authorization"] = `Bearer ${trimmedKey}`;
  }

  return headers;
}

/**
 * Extracts `<think>...</think>` reasoning blocks (including partially streamed
 * unclosed `<think>` tags) so inline reasoning models render in the same
 * collapsible panel as models returning `reasoning_content`.
 */
export function parseThinkTags(rawText: string): {
  reasoning: string;
  content: string;
  isThinking: boolean;
} {
  if (!rawText) {
    return { reasoning: "", content: "", isThinking: false };
  }

  const reasoningParts: string[] = [];
  let content = "";
  let cursor = 0;
  let isThinking = false;

  while (cursor < rawText.length) {
    const openIdx = rawText.indexOf("<think>", cursor);
    if (openIdx === -1) {
      content += rawText.slice(cursor);
      break;
    }

    content += rawText.slice(cursor, openIdx);
    const afterOpen = openIdx + "<think>".length;
    const closeIdx = rawText.indexOf("</think>", afterOpen);

    if (closeIdx === -1) {
      reasoningParts.push(rawText.slice(afterOpen));
      isThinking = true;
      break;
    }

    reasoningParts.push(rawText.slice(afterOpen, closeIdx));
    cursor = closeIdx + "</think>".length;
  }

  return {
    reasoning: reasoningParts.join("\n\n").trim(),
    content: content.replace(/^\n+/, ""),
    isThinking,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatLatency(ms?: number): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function formatShortModelName(model?: string | null): string {
  const cleaned = model?.trim() ?? "";
  if (!cleaned) return "";
  const slashIdx = cleaned.lastIndexOf("/");
  if (slashIdx !== -1 && slashIdx < cleaned.length - 1) {
    return cleaned.slice(slashIdx + 1);
  }
  return cleaned;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return "vừa xong";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} ngày trước`;

  const date = new Date(timestamp);
  const currentYear = new Date(now).getFullYear();
  return date.toLocaleDateString("vi-VN", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== currentYear ? { year: "numeric" } : {}),
  });
}

export function formatFullDateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const date = new Date(timestamp);
  const datePart = date.toLocaleDateString("vi-VN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timePart = date.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${datePart} lúc ${timePart}`;
}
