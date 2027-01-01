import type {
  ApiConfig,
  AuthUser,
  Conversation,
  ModelInfo,
  ServerConfigInfo,
  ThemeMode,
} from "@/types/chat";

export const STORAGE_KEYS = {
  conversations: "ai-chat-conversations-v1",
  apiConfig: "ai-chat-api-config-v1",
  accountShell: "ai-chat-account-shell-v1",
  modelsCache: "ai-chat-models-cache-v1",
  theme: "ai-chat-theme",
  sidebarOpen: "ai-chat-sidebar-open",
} as const;

export interface AccountShellCache {
  user: AuthUser;
  serverConfig: ServerConfigInfo;
  apiConfig: ApiConfig | null;
  activeId: string | null;
  conversationMeta: Array<{
    id: string;
    title: string;
    pinned?: boolean;
    model?: string;
    createdAt: number;
    updatedAt: number;
  }>;
  activeConversation?: Conversation | null;
  cachedAt: number;
}

const MAX_SHELL_ACTIVE_CONV_CHARS = 250_000;

export function loadAccountShellCache(): AccountShellCache | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.accountShell);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AccountShellCache>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.user ||
      typeof parsed.user.id !== "string" ||
      !parsed.user.id ||
      !Array.isArray(parsed.conversationMeta)
    ) {
      return null;
    }
    return {
      user: parsed.user,
      serverConfig: parsed.serverConfig ?? {
        hasServerApiKey: false,
        hasServerBaseUrl: false,
        defaultModel: "",
        providerName: "Deploy Portal",
        baseUrlHost: null,
      },
      apiConfig: parsed.apiConfig ?? null,
      activeId: typeof parsed.activeId === "string" ? parsed.activeId : null,
      conversationMeta: parsed.conversationMeta.filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.title === "string",
      ),
      activeConversation:
        parsed.activeConversation &&
        typeof parsed.activeConversation.id === "string" &&
        Array.isArray(parsed.activeConversation.messages)
          ? parsed.activeConversation
          : null,
      cachedAt: typeof parsed.cachedAt === "number" ? parsed.cachedAt : 0,
    };
  } catch {
    return null;
  }
}

export function saveAccountShellCache(cache: AccountShellCache): void {
  if (typeof window === "undefined") return;
  try {
    let activeConversation = cache.activeConversation ?? null;
    if (activeConversation) {
      const serialized = JSON.stringify(activeConversation);
      if (serialized.length > MAX_SHELL_ACTIVE_CONV_CHARS) {
        activeConversation = null;
      }
    }
    const payload: AccountShellCache = {
      ...cache,
      activeConversation,
    };
    window.localStorage.setItem(
      STORAGE_KEYS.accountShell,
      JSON.stringify(payload),
    );
  } catch {
    // Ignore quota errors
  }
}

export function clearAccountShellCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEYS.accountShell);
  } catch {
    // Ignore storage errors
  }
}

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
      reasoningEffort:
        parsed.reasoningEffort === "none" ||
        parsed.reasoningEffort === "low" ||
        parsed.reasoningEffort === "medium" ||
        parsed.reasoningEffort === "high" ||
        parsed.reasoningEffort === "default"
          ? parsed.reasoningEffort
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

interface ModelsCacheEntry {
  models: ModelInfo[];
  cachedAt: number;
}

export function loadCachedModels(
  cacheKey: string,
): ModelsCacheEntry | null {
  if (typeof window === "undefined" || !cacheKey) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.modelsCache);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ModelsCacheEntry>;
    const entry = map?.[cacheKey];
    if (
      !entry ||
      !Array.isArray(entry.models) ||
      typeof entry.cachedAt !== "number"
    ) {
      return null;
    }
    return {
      models: entry.models.filter(
        (m) => m && typeof m.id === "string" && m.id.trim().length > 0,
      ),
      cachedAt: entry.cachedAt,
    };
  } catch {
    return null;
  }
}

export function saveCachedModels(
  cacheKey: string,
  models: ModelInfo[],
): void {
  if (typeof window === "undefined" || !cacheKey) return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.modelsCache);
    const map = raw ? (JSON.parse(raw) as Record<string, ModelsCacheEntry>) : {};
    map[cacheKey] = {
      models,
      cachedAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEYS.modelsCache, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}
