import type { ApiConfig, Conversation, ThemeMode } from "@/types/chat";

export const STORAGE_KEYS = {
  conversations: "ai-chat-conversations-v1",
  apiConfig: "ai-chat-api-config-v1",
  theme: "ai-chat-theme",
  sidebarOpen: "ai-chat-sidebar-open",
} as const;

export const DEFAULT_API_CONFIG: ApiConfig = {
  mode: "custom",
  providerId: "deploy-portal",
  baseUrl: "",
  apiKey: "",
  model: "",
  systemPrompt: "",
  temperature: 0.7,
  maxTokens: undefined,
  customHeaders: [],
};

export function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createConversation(model?: string): Conversation {
  const now = Date.now();
  return {
    id: createId(),
    title: "Cuộc trò chuyện mới",
    pinned: false,
    model,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function generateTitleFromPrompt(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Cuộc trò chuyện mới";
  if (cleaned.length <= 52) return cleaned;
  return `${cleaned.slice(0, 52).trimEnd()}…`;
}

export function loadConversations(): Conversation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.conversations);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Conversation =>
        item &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        Array.isArray(item.messages),
    );
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEYS.conversations,
      JSON.stringify(conversations),
    );
  } catch {
    // Storage quota exceeded (e.g., many large base64 images)
  }
}

export function loadApiConfig(): ApiConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.apiConfig);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      mode: parsed.mode === "server" ? "server" : "custom",
      providerId:
        typeof parsed.providerId === "string"
          ? parsed.providerId
          : "deploy-portal",
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      model: typeof parsed.model === "string" ? parsed.model : "",
      systemPrompt:
        typeof parsed.systemPrompt === "string" ? parsed.systemPrompt : "",
      temperature:
        typeof parsed.temperature === "number" &&
        Number.isFinite(parsed.temperature)
          ? Math.min(2, Math.max(0, parsed.temperature))
          : 0.7,
      maxTokens:
        typeof parsed.maxTokens === "number" &&
        Number.isFinite(parsed.maxTokens) &&
        parsed.maxTokens > 0
          ? Math.round(parsed.maxTokens)
          : undefined,
      customHeaders: Array.isArray(parsed.customHeaders)
        ? parsed.customHeaders
            .filter(
              (h: unknown): h is { key: string; value: string } =>
                Boolean(h) &&
                typeof (h as { key?: unknown }).key === "string" &&
                typeof (h as { value?: unknown }).value === "string",
            )
        : [],
    };
  } catch {
    return null;
  }
}

export function saveApiConfig(config: ApiConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.apiConfig, JSON.stringify(config));
  } catch {
    // Ignore storage errors
  }
}

export function loadTheme(): ThemeMode {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.theme);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
    return "system";
  } catch {
    return "system";
  }
}

export function saveTheme(theme: ThemeMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.theme, theme);
  } catch {
    // Ignore storage errors
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportConversationMarkdown(conv: Conversation): void {
  const lines: string[] = [
    `# ${conv.title}`,
    "",
    `> Xuất lúc: ${new Date().toLocaleString("vi-VN")}`,
    "",
    "---",
    "",
  ];

  for (const msg of conv.messages) {
    const heading =
      msg.role === "user"
        ? "### Bạn"
        : `### Trợ lý${msg.model ? ` (${msg.model})` : ""}`;
    lines.push(heading, "");
    if (msg.attachments && msg.attachments.length > 0) {
      lines.push(
        `*Đính kèm: ${msg.attachments.map((a) => a.name).join(", ")}*`,
        "",
      );
    }
    if (msg.reasoning) {
      lines.push(
        "<details><summary>Quá trình suy nghĩ</summary>",
        "",
        msg.reasoning,
        "",
        "</details>",
        "",
      );
    }
    if (msg.error) {
      lines.push(`> **Lỗi:** ${msg.error}`, "");
    }
    if (msg.content) {
      lines.push(msg.content, "");
    }
    lines.push("---", "");
  }

  const blob = new Blob([lines.join("\n")], {
    type: "text/markdown;charset=utf-8",
  });
  const safeName = conv.title
    .toLowerCase()
    .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  triggerBlobDownload(blob, `${safeName || "cuoc-tro-chuyen"}.md`);
}

export function exportAllConversationsJson(conversations: Conversation[]): void {
  const blob = new Blob([JSON.stringify(conversations, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  triggerBlobDownload(
    blob,
    `ai-chat-history-${new Date().toISOString().slice(0, 10)}.json`,
  );
}
