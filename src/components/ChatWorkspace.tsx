"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertCircle, ArrowDown, Loader2, RefreshCw, X } from "lucide-react";
import type {
  ApiConfig,
  AuthUser,
  ChatMessage,
  ChatTaskStep,
  Conversation,
  InitialBootstrapData,
  MessageAttachment,
  ModelInfo,
  ServerConfigInfo,
} from "@/types/chat";
import { PROVIDER_PRESETS } from "@/lib/presets";
import { extractHost, parseThinkTags } from "@/lib/api-utils";
import { parseSlashCommand } from "@/lib/slash-commands";
import {
  DEFAULT_API_CONFIG,
  clearAccountShellCache,
  createConversation,
  createId,
  exportAllConversationsJson,
  exportConversationMarkdown,
  generateTitleFromPrompt,
  loadAccountShellCache,
  loadApiConfig,
  loadCachedModels,
  saveAccountShellCache,
  saveApiConfig,
  saveCachedModels,
} from "@/lib/storage";
import {
  clearAccountCacheAsync,
  clearConversationsAsync,
  loadAccountCacheAsync,
  loadConversationsAsync,
  saveAccountCacheAsync,
  saveConversationsAsync,
} from "@/lib/db";
import { extractLibraryItems } from "@/lib/library";
import { estimateConversationContext } from "@/lib/context-window";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { WELCOME_GREETINGS, WelcomeScreen } from "./WelcomeScreen";
import { MessageItem } from "./MessageItem";
import { ChatComposer } from "./ChatComposer";
import { SettingsModal } from "./SettingsModal";
import { AuthModal } from "./AuthModal";
import { LibraryView } from "./LibraryView";
import { ChatMinimap } from "./ChatMinimap";
import { SelectionActionToolbar } from "./SelectionActionToolbar";
import { SideQuestionPanel } from "./SideQuestionPanel";

function pickNextGreetingIndex(prev: number): number {
  const len = WELCOME_GREETINGS.length;
  if (len <= 1) return 0;
  let next = prev;
  while (next === prev) {
    next = Math.floor(Math.random() * len);
  }
  return next;
}

const EMPTY_SERVER_CONFIG: ServerConfigInfo = {
  hasServerApiKey: false,
  hasServerBaseUrl: false,
  defaultModel: "",
  providerName: "Deploy Portal",
  baseUrlHost: null,
};

async function fetchAccountData(): Promise<{
  conversations: Conversation[];
  apiConfig: ApiConfig | null;
}> {
  const [convRes, settingsRes] = await Promise.all([
    fetch("/api/conversations", { cache: "no-store" }),
    fetch("/api/user-settings", { cache: "no-store" }),
  ]);
  const convJson = convRes.ok
    ? ((await convRes.json()) as { conversations?: Conversation[] })
    : { conversations: [] };
  const settingsJson = settingsRes.ok
    ? ((await settingsRes.json()) as { apiConfig?: ApiConfig | null })
    : { apiConfig: null };
  return {
    conversations: Array.isArray(convJson.conversations)
      ? convJson.conversations
      : [],
    apiConfig: settingsJson.apiConfig ?? null,
  };
}

const ACTIVE_ID_STORAGE_KEY = "ai-chat-active-id-v1";

function readSavedActiveId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACTIVE_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSavedActiveId(id: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_ID_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function persistAccountCache(params: {
  user: AuthUser;
  conversations: Conversation[];
  apiConfig: ApiConfig | null;
  serverConfig: ServerConfigInfo;
  activeId: string | null;
}): void {
  const cachedAt = Date.now();
  const activeConversation = params.activeId
    ? (params.conversations.find((c) => c.id === params.activeId) ?? null)
    : null;
  saveAccountShellCache({
    user: params.user,
    serverConfig: params.serverConfig,
    apiConfig: params.apiConfig,
    activeId: params.activeId,
    conversationMeta: params.conversations.map((c) => ({
      id: c.id,
      title: c.title,
      pinned: c.pinned,
      model: c.model,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    activeConversation,
    cachedAt,
  });
  void saveAccountCacheAsync({
    user: params.user,
    conversations: params.conversations,
    apiConfig: params.apiConfig,
    serverConfig: params.serverConfig,
    activeId: params.activeId,
    cachedAt,
  });
}

const MAX_SYNC_DATA_URL_CHARS = 150_000;

function stripOversizedDataUrls(conv: Conversation): Conversation {
  return {
    ...conv,
    messages: conv.messages.map((msg) => {
      if (!msg.attachments || msg.attachments.length === 0) return msg;
      return {
        ...msg,
        attachments: msg.attachments.map((att) =>
          att.dataUrl && att.dataUrl.length > MAX_SYNC_DATA_URL_CHARS
            ? { ...att, dataUrl: undefined }
            : att,
        ),
      };
    }),
  };
}

function isGenericGreetingTitle(title: string): boolean {
  return /^(xin\s*chào|chào(\s+bạn)?|hello|hi|hey|alo|test|cuộc trò chuyện mới)[!.?\s…]*$/i.test(
    title.trim(),
  );
}

function resolveInitialApiConfig(
  incomingConfig: ApiConfig | null | undefined,
  resolvedServer: ServerConfigInfo,
): ApiConfig {
  if (incomingConfig) return incomingConfig;
  if (resolvedServer.hasServerBaseUrl) {
    return {
      ...DEFAULT_API_CONFIG,
      mode: "server",
      model: resolvedServer.defaultModel || "",
    };
  }
  return DEFAULT_API_CONFIG;
}

export function ChatWorkspace({
  initialBootstrap,
}: {
  initialBootstrap?: InitialBootstrapData;
} = {}) {
  const initialUser = initialBootstrap?.user ?? null;
  const initialServerConfig =
    initialBootstrap?.serverConfig ?? EMPTY_SERVER_CONFIG;
  const initialConversations =
    initialUser && Array.isArray(initialBootstrap?.conversations)
      ? initialBootstrap.conversations
      : [];
  const initialActiveId =
    initialUser && initialConversations.length > 0
      ? initialConversations[0].id
      : null;

  const [hydrated, setHydrated] = useState(Boolean(initialUser));
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const [authModalMode, setAuthModalMode] = useState<
    "login" | "register" | null
  >(null);
  const [conversations, setConversations] =
    useState<Conversation[]>(initialConversations);
  const [activeId, setActiveId] = useState<string | null>(initialActiveId);
  const [activeView, setActiveView] = useState<"chat" | "library">("chat");
  const [apiConfig, setApiConfig] = useState<ApiConfig>(() =>
    initialUser
      ? resolveInitialApiConfig(initialBootstrap?.apiConfig, initialServerConfig)
      : DEFAULT_API_CONFIG,
  );
  const [serverConfig, setServerConfig] =
    useState<ServerConfigInfo>(initialServerConfig);
  const [fetchedModels, setFetchedModels] = useState<ModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(
    null,
  );
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [greetingIndex, setGreetingIndex] = useState(0);
  const [incomingQuote, setIncomingQuote] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [sideQuestion, setSideQuestion] = useState<{
    sessionKey: number;
    quotedText?: string;
    initialPrompt?: string;
  } | null>(null);
  const canCompactRef = useRef(false);
  const handleCompactRef = useRef<((mode: "direct" | "fork") => void) | null>(
    null,
  );

  useEffect(() => {
    setGreetingIndex(Math.floor(Math.random() * WELCOME_GREETINGS.length));
  }, []);
  const [scrollTrigger, setScrollTrigger] = useState(
    initialActiveId ? 1 : 0,
  );
  const [composerDraft, setComposerDraft] = useState<{
    id: number;
    text: string;
    attachments?: MessageAttachment[];
  } | null>(null);
  const [autoTitlingId, setAutoTitlingId] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [reportedUsageByConv, setReportedUsageByConv] = useState<
    Record<string, { promptTokens: number; messageCount: number }>
  >({});
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const userRef = useRef<AuthUser | null>(initialUser);
  const activeIdRef = useRef<string | null>(initialActiveId);
  const syncTimersRef = useRef<Map<string, number>>(new Map());
  const unsyncedIdsRef = useRef<Set<string>>(new Set());
  const syncedConvIdsRef = useRef<Set<string>>(
    new Set(initialConversations.map((c) => c.id)),
  );
  const conversationsRef = useRef<Conversation[]>(initialConversations);
  const autoTitledIdsRef = useRef<Set<string>>(new Set());
  const manuallyRenamedIdsRef = useRef<Set<string>>(new Set());
  const lastAutoFetchedModelsKeyRef = useRef<string | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    activeIdRef.current = activeId;
    if (hydrated) {
      writeSavedActiveId(activeId);
    }
  }, [activeId, hydrated]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const cancelAllSyncTimers = useCallback(() => {
    for (const timer of syncTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    syncTimersRef.current.clear();
  }, []);

  const syncConversationToServer = useCallback(
    async (conv: Conversation): Promise<boolean> => {
      if (!userRef.current) return true;
      try {
        const serializedFull = JSON.stringify({ conversation: conv });
        let res: Response;

        // If full payload approaches Vercel's 4.5 MB limit, create shell via PUT and append in chunks via PATCH
        if (serializedFull.length > 3_500_000) {
          res = await fetch("/api/conversations", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              conversation: { ...conv, messages: [] },
            }),
          });
          if (res.ok) {
            const CHUNK_CHAR_BUDGET = 2_000_000;
            let batch: ChatMessage[] = [];
            let batchChars = 0;
            const flushBatch = async (): Promise<boolean> => {
              if (batch.length === 0) return true;
              const patchRes = await fetch(
                `/api/conversations/${encodeURIComponent(conv.id)}`,
                {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    appendMessages: batch,
                    updatedAt: conv.updatedAt,
                  }),
                },
              );
              batch = [];
              batchChars = 0;
              return patchRes.ok;
            };

            let allChunksOk = true;
            for (const msg of conv.messages) {
              const msgLen = JSON.stringify(msg).length;
              if (batch.length > 0 && batchChars + msgLen > CHUNK_CHAR_BUDGET) {
                if (!(await flushBatch())) {
                  allChunksOk = false;
                  break;
                }
              }
              batch.push(msg);
              batchChars += msgLen;
            }
            if (allChunksOk) {
              allChunksOk = await flushBatch();
            }
            if (allChunksOk) {
              syncedConvIdsRef.current.add(conv.id);
              unsyncedIdsRef.current.delete(conv.id);
              if (unsyncedIdsRef.current.size === 0) setSyncError(null);
              return true;
            }
            unsyncedIdsRef.current.add(conv.id);
            setSyncError(
              "Không thể đồng bộ đầy đủ cuộc trò chuyện lớn lên máy chủ. Dữ liệu vẫn được giữ trên trình duyệt.",
            );
            return false;
          }
        } else {
          res = await fetch("/api/conversations", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: serializedFull,
          });
        }

        if (res.status === 413) {
          const compact = stripOversizedDataUrls(conv);
          res = await fetch("/api/conversations", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversation: compact }),
          });
          if (res.ok) {
            syncedConvIdsRef.current.add(conv.id);
            unsyncedIdsRef.current.delete(conv.id);
            setSyncError(
              "Đoạn chat có nhiều ảnh/tệp lớn (>4.5 MB): đã đồng bộ toàn bộ nội dung văn bản lên máy chủ (các ảnh quá lớn chỉ lưu tạm trên thiết bị này).",
            );
            return true;
          }
        }

        if (!res.ok) {
          unsyncedIdsRef.current.add(conv.id);
          setSyncError(
            `Không thể đồng bộ cuộc trò chuyện lên máy chủ (HTTP ${res.status}). Dữ liệu vẫn được giữ trên trình duyệt.`,
          );
          return false;
        }

        syncedConvIdsRef.current.add(conv.id);
        unsyncedIdsRef.current.delete(conv.id);
        if (unsyncedIdsRef.current.size === 0) {
          setSyncError(null);
        }
        return true;
      } catch {
        unsyncedIdsRef.current.add(conv.id);
        setSyncError(
          "Không thể đồng bộ cuộc trò chuyện lên máy chủ (lỗi mạng). Dữ liệu vẫn được giữ trên trình duyệt.",
        );
        return false;
      }
    },
    [],
  );

  const syncConversationDelta = useCallback(
    async (
      convId: string,
      patch: {
        title?: string;
        pinned?: boolean;
        model?: string;
        updatedAt?: number;
        truncateFromIndex?: number;
        appendMessages?: ChatMessage[];
        updateMessage?: ChatMessage;
      },
    ): Promise<boolean> => {
      if (!userRef.current) return true;
      if (!syncedConvIdsRef.current.has(convId)) {
        const found = conversationsRef.current.find((c) => c.id === convId);
        return found ? syncConversationToServer(found) : true;
      }
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(convId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patch),
          },
        );
        if (res.status === 404) {
          syncedConvIdsRef.current.delete(convId);
          const found = conversationsRef.current.find((c) => c.id === convId);
          return found ? syncConversationToServer(found) : false;
        }
        if (!res.ok) {
          unsyncedIdsRef.current.add(convId);
          setSyncError(
            `Không thể đồng bộ cuộc trò chuyện lên máy chủ (HTTP ${res.status}). Dữ liệu vẫn được giữ trên trình duyệt.`,
          );
          return false;
        }
        unsyncedIdsRef.current.delete(convId);
        if (unsyncedIdsRef.current.size === 0) setSyncError(null);
        return true;
      } catch {
        unsyncedIdsRef.current.add(convId);
        setSyncError(
          "Không thể đồng bộ cuộc trò chuyện lên máy chủ (lỗi mạng). Dữ liệu vẫn được giữ trên trình duyệt.",
        );
        return false;
      }
    },
    [syncConversationToServer],
  );

  const retryUnsyncedConversations = useCallback(async () => {
    if (!userRef.current) return;
    const ids = Array.from(unsyncedIdsRef.current);
    const targets =
      ids.length > 0
        ? conversationsRef.current.filter((c) => ids.includes(c.id))
        : activeIdRef.current
          ? conversationsRef.current.filter((c) => c.id === activeIdRef.current)
          : [];
    if (targets.length === 0) {
      setSyncError(null);
      return;
    }
    await Promise.all(targets.map((c) => syncConversationToServer(c)));
  }, [syncConversationToServer]);

  const scheduleConversationSync = useCallback(
    (convId: string, immediate = false) => {
      if (!userRef.current) return;
      const existingTimer = syncTimersRef.current.get(convId);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        syncTimersRef.current.delete(convId);
      }

      const flush = () => {
        syncTimersRef.current.delete(convId);
        const found = conversationsRef.current.find((c) => c.id === convId);
        if (found) {
          void syncConversationToServer(found);
        }
      };

      if (immediate) {
        // Flush on next microtask so latest state ref is populated
        window.setTimeout(flush, 0);
      } else {
        const timer = window.setTimeout(flush, 400);
        syncTimersRef.current.set(convId, timer);
      }
    },
    [syncConversationToServer],
  );

  const hydratedFromShellRef = useRef(false);
  const fullConversationsLoadedRef = useRef(Boolean(initialUser));

  // Instant Frame-1 synchronous hydration from localStorage shell cache
  useIsomorphicLayoutEffect(() => {
    if (initialBootstrap) return;
    const shell = loadAccountShellCache();
    if (!shell) return;

    hydratedFromShellRef.current = true;
    setServerConfig(shell.serverConfig);
    setUser(shell.user);
    userRef.current = shell.user;
    setApiConfig(resolveInitialApiConfig(shell.apiConfig, shell.serverConfig));

    const savedId = readSavedActiveId() || shell.activeId;
    const resolvedActiveId =
      savedId && shell.conversationMeta.some((c) => c.id === savedId)
        ? savedId
        : (shell.conversationMeta[0]?.id ?? null);

    setActiveId(resolvedActiveId);
    activeIdRef.current = resolvedActiveId;

    const shellConversations: Conversation[] = shell.conversationMeta.map(
      (meta) => {
        if (
          shell.activeConversation &&
          shell.activeConversation.id === meta.id
        ) {
          return shell.activeConversation;
        }
        return {
          ...meta,
          messages: [],
        };
      },
    );
    setConversations(shellConversations);
    conversationsRef.current = shellConversations;

    const hasActiveMessages =
      shell.conversationMeta.length === 0 ||
      Boolean(
        shell.activeConversation &&
          shell.activeConversation.id === resolvedActiveId,
      );
    if (hasActiveMessages) {
      setHydrated(true);
      if (resolvedActiveId) {
        setScrollTrigger((n) => n + 1);
      }
    }
  }, [initialBootstrap]);

  // Hydrate full conversations from IndexedDB, then silently revalidate via /api/bootstrap
  useEffect(() => {
    let active = true;

    const pickActiveId = (
      list: Conversation[],
      preferredId: string | null,
    ): string | null => {
      if (preferredId && list.some((c) => c.id === preferredId)) {
        return preferredId;
      }
      return list.length > 0 ? list[0].id : null;
    };

    const loadGuestState = async (resolvedServer: ServerConfigInfo) => {
      const storedConfig = loadApiConfig();
      if (storedConfig) {
        setApiConfig(
          storedConfig.mode === "server" &&
            !storedConfig.model &&
            resolvedServer.defaultModel
            ? { ...storedConfig, model: resolvedServer.defaultModel }
            : storedConfig,
        );
      } else if (resolvedServer.hasServerBaseUrl) {
        setApiConfig({
          ...DEFAULT_API_CONFIG,
          mode: "server",
          model: resolvedServer.defaultModel || "",
        });
      }

      const storedConversations = await loadConversationsAsync();
      if (!active) return;
      setConversations(storedConversations);
      if (storedConversations.length > 0) {
        const savedId = readSavedActiveId();
        const latest = [...storedConversations].sort(
          (a, b) => b.updatedAt - a.updatedAt,
        )[0];
        const nextId =
          savedId && storedConversations.some((c) => c.id === savedId)
            ? savedId
            : latest.id;
        setActiveId(nextId);
        activeIdRef.current = nextId;
        setScrollTrigger((n) => n + 1);
      }
    };

    // Fast path: server component already loaded initial bootstrap data
    if (initialBootstrap) {
      if (initialBootstrap.user) {
        const savedId = readSavedActiveId();
        const nextActiveId = pickActiveId(
          initialBootstrap.conversations,
          savedId,
        );
        if (nextActiveId && nextActiveId !== activeIdRef.current) {
          setActiveId(nextActiveId);
          activeIdRef.current = nextActiveId;
          setScrollTrigger((n) => n + 1);
        }
        const resolvedConfig = resolveInitialApiConfig(
          initialBootstrap.apiConfig,
          initialBootstrap.serverConfig,
        );
        persistAccountCache({
          user: initialBootstrap.user,
          conversations: initialBootstrap.conversations,
          apiConfig: initialBootstrap.apiConfig ?? resolvedConfig,
          serverConfig: initialBootstrap.serverConfig,
          activeId: nextActiveId,
        });
        fullConversationsLoadedRef.current = true;
        setHydrated(true);
        return () => {
          active = false;
        };
      }

      clearAccountShellCache();
      void clearAccountCacheAsync();
      void loadGuestState(initialBootstrap.serverConfig).finally(() => {
        if (active) setHydrated(true);
      });
      return () => {
        active = false;
      };
    }

    // Static shell path: read full IndexedDB cache + revalidate /api/bootstrap in parallel
    let bootstrapDone = false;
    let hydratedFromCache = hydratedFromShellRef.current;

    void loadAccountCacheAsync().then((snapshot) => {
      if (!active || bootstrapDone || !snapshot) return;
      hydratedFromCache = true;
      fullConversationsLoadedRef.current = true;
      setServerConfig(snapshot.serverConfig);
      setUser(snapshot.user);
      userRef.current = snapshot.user;
      setConversations(snapshot.conversations);
      conversationsRef.current = snapshot.conversations;
      const nextActiveId = pickActiveId(
        snapshot.conversations,
        activeIdRef.current || readSavedActiveId() || snapshot.activeId,
      );
      setActiveId(nextActiveId);
      activeIdRef.current = nextActiveId;
      setApiConfig(
        resolveInitialApiConfig(snapshot.apiConfig, snapshot.serverConfig),
      );
      setHydrated(true);
      if (nextActiveId) {
        setScrollTrigger((n) => n + 1);
      }
    });

    fetch("/api/bootstrap", { cache: "no-store" })
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{
              serverConfig?: ServerConfigInfo;
              user?: AuthUser | null;
              conversations?: Conversation[];
              apiConfig?: ApiConfig | null;
            }>)
          : null,
      )
      .catch(() => null)
      .then(async (payload) => {
        if (!active) return;
        bootstrapDone = true;

        if (!payload && hydratedFromCache) {
          return;
        }

        const resolvedServer = payload?.serverConfig ?? EMPTY_SERVER_CONFIG;
        if (payload?.serverConfig) setServerConfig(payload.serverConfig);

        const loggedInUser = payload?.user ?? null;
        if (loggedInUser) {
          setUser(loggedInUser);
          userRef.current = loggedInUser;

          const accountConversations = Array.isArray(payload?.conversations)
            ? payload.conversations
            : [];
          for (const srv of accountConversations) {
            syncedConvIdsRef.current.add(srv.id);
          }
          const hasLocalEdits =
            Boolean(abortControllerRef.current) ||
            syncTimersRef.current.size > 0;

          const prevActiveId = activeIdRef.current;
          const prevActiveCount = prevActiveId
            ? (conversationsRef.current.find((c) => c.id === prevActiveId)
                ?.messages.length ?? 0)
            : 0;

          const unsyncedIds = unsyncedIdsRef.current;
          const mergedServerConversations = (() => {
            if (unsyncedIds.size === 0) return accountConversations;
            const localById = new Map(
              conversationsRef.current.map((c) => [c.id, c]),
            );
            const seen = new Set<string>();
            const merged: Conversation[] = [];
            for (const srv of accountConversations) {
              seen.add(srv.id);
              const local = localById.get(srv.id);
              if (local && unsyncedIds.has(srv.id)) {
                merged.push(local);
              } else {
                merged.push(srv);
              }
            }
            for (const id of unsyncedIds) {
              if (!seen.has(id)) {
                const local = localById.get(id);
                if (local) merged.push(local);
              }
            }
            merged.sort((a, b) => b.updatedAt - a.updatedAt);
            return merged;
          })();

          const effectiveConversations = hasLocalEdits
            ? conversationsRef.current
            : mergedServerConversations;

          let nextActiveId = prevActiveId;
          if (!hasLocalEdits) {
            setConversations(mergedServerConversations);
            conversationsRef.current = mergedServerConversations;
            fullConversationsLoadedRef.current = true;
            nextActiveId = pickActiveId(
              mergedServerConversations,
              prevActiveId || readSavedActiveId(),
            );
            setActiveId(nextActiveId);
            activeIdRef.current = nextActiveId;

            const nextActiveCount = nextActiveId
              ? (mergedServerConversations.find((c) => c.id === nextActiveId)
                  ?.messages.length ?? 0)
              : 0;
            // Only snap-scroll if active chat changed or grew from shell placeholder
            if (
              nextActiveId !== prevActiveId ||
              nextActiveCount !== prevActiveCount
            ) {
              setScrollTrigger((n) => n + 1);
            }
          }

          const nextApiConfig = resolveInitialApiConfig(
            payload?.apiConfig,
            resolvedServer,
          );
          if (!hasLocalEdits) {
            setApiConfig(nextApiConfig);
          }

          persistAccountCache({
            user: loggedInUser,
            conversations: effectiveConversations,
            apiConfig: payload?.apiConfig ?? nextApiConfig,
            serverConfig: resolvedServer,
            activeId: nextActiveId,
          });
          return;
        }

        if (payload) {
          clearAccountShellCache();
          void clearAccountCacheAsync();
          setUser(null);
          userRef.current = null;
          fullConversationsLoadedRef.current = false;
        }

        await loadGuestState(resolvedServer);
      })
      .finally(() => {
        if (active) setHydrated(true);
      });

    return () => {
      active = false;
    };
  }, [initialBootstrap]);

  // Persist signed-in account cache (localStorage shell + full IndexedDB)
  useEffect(() => {
    if (!hydrated || !user || !fullConversationsLoadedRef.current) return;
    const delay = streamingMessageId ? 250 : 150;
    const timer = window.setTimeout(() => {
      persistAccountCache({
        user,
        conversations,
        apiConfig,
        serverConfig,
        activeId,
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    activeId,
    apiConfig,
    conversations,
    hydrated,
    serverConfig,
    streamingMessageId,
    user,
  ]);

  // Persist guest conversations to IndexedDB (only when logged out)
  useEffect(() => {
    if (!hydrated || user) return;
    if (!streamingMessageId) {
      void saveConversationsAsync(conversations);
      return;
    }
    const timer = window.setTimeout(() => {
      void saveConversationsAsync(conversations);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [conversations, hydrated, streamingMessageId, user]);

  // Persist guest API config to localStorage (only when logged out)
  useEffect(() => {
    if (!hydrated || user) return;
    saveApiConfig(apiConfig);
  }, [apiConfig, hydrated, user]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );

  const libraryData = useMemo(
    () => extractLibraryItems(conversations),
    [conversations],
  );
  const libraryCount = libraryData.documents.length + libraryData.media.length;

  const isConfigured = useMemo(() => {
    if (apiConfig.mode === "server") {
      return serverConfig.hasServerBaseUrl;
    }
    return Boolean(apiConfig.baseUrl.trim());
  }, [apiConfig.mode, apiConfig.baseUrl, serverConfig.hasServerBaseUrl]);

  const currentModel = useMemo(() => {
    return (
      apiConfig.model.trim() ||
      serverConfig.defaultModel ||
      fetchedModels[0]?.id ||
      ""
    );
  }, [apiConfig.model, serverConfig.defaultModel, fetchedModels]);

  const apiStatusLabel = useMemo(() => {
    if (apiConfig.mode === "server") {
      if (serverConfig.hasServerBaseUrl) {
        return serverConfig.baseUrlHost || serverConfig.providerName;
      }
      return "Deploy Portal";
    }
    if (apiConfig.baseUrl.trim()) {
      return (
        extractHost(apiConfig.baseUrl) ||
        PROVIDER_PRESETS.find((p) => p.id === apiConfig.providerId)?.shortName ||
        "API tùy chỉnh"
      );
    }
    return "Chưa kết nối API";
  }, [apiConfig, serverConfig]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;
    isNearBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom);
  }, []);

  // Smart auto-scroll when active messages update
  useEffect(() => {
    if (!isNearBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeConversation?.messages, streamingMessageId]);

  // Snap to bottom reliably whenever opening or switching conversations
  useEffect(() => {
    if (!hydrated || activeView !== "chat" || !activeId) return;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);

    const snap = () => {
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    };

    snap();
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      snap();
      raf2 = window.requestAnimationFrame(snap);
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [activeId, activeView, hydrated, scrollTrigger]);

  const stopStreaming = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const handleNewChat = useCallback(() => {
    stopStreaming();
    setActiveView("chat");
    setActiveId(null);
    setSideQuestion(null);
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    setGreetingIndex((prev) => pickNextGreetingIndex(prev));
    setFocusTrigger((n) => n + 1);
  }, [stopStreaming]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        handleNewChat();
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [handleNewChat]);

  const saveAccountApiConfig = useCallback(async (next: ApiConfig) => {
    if (!userRef.current) return;
    try {
      await fetch("/api/user-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiConfig: next }),
      });
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const handleAuthSuccess = useCallback(
    async (
      loggedInUser: AuthUser,
      importGuest: boolean,
      preloaded?: { conversations?: Conversation[]; apiConfig?: ApiConfig | null },
    ) => {
      stopStreaming();
      cancelAllSyncTimers();

      const guestConversations = conversationsRef.current;
      const guestConfig = apiConfig;

      userRef.current = loggedInUser;
      setUser(loggedInUser);
      setFetchedModels([]);
      setModelsError(null);

      let didImport = false;
      if (importGuest && guestConversations.length > 0) {
        didImport = true;
        try {
          await fetch("/api/conversations", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversations: guestConversations }),
          });
          await clearConversationsAsync();
        } catch {
          // Keep going to fetch account state
        }
      }

      const accountData =
        !didImport && preloaded?.conversations !== undefined
          ? {
              conversations: preloaded.conversations,
              apiConfig: preloaded.apiConfig ?? null,
            }
          : await fetchAccountData();

      setConversations(accountData.conversations);
      conversationsRef.current = accountData.conversations;
      syncedConvIdsRef.current = new Set(
        accountData.conversations.map((c) => c.id),
      );
      fullConversationsLoadedRef.current = true;
      const nextActiveId =
        accountData.conversations.length > 0
          ? accountData.conversations[0].id
          : null;
      setActiveId(nextActiveId);
      activeIdRef.current = nextActiveId;

      let resolvedConfig: ApiConfig;
      if (accountData.apiConfig) {
        resolvedConfig = accountData.apiConfig;
        setApiConfig(resolvedConfig);
      } else if (importGuest && guestConfig.baseUrl.trim()) {
        resolvedConfig = guestConfig;
        setApiConfig(resolvedConfig);
        void saveAccountApiConfig(resolvedConfig);
      } else if (serverConfig.hasServerBaseUrl) {
        resolvedConfig = {
          ...DEFAULT_API_CONFIG,
          mode: "server",
          model: serverConfig.defaultModel || "",
        };
        setApiConfig(resolvedConfig);
      } else {
        resolvedConfig = DEFAULT_API_CONFIG;
        setApiConfig(resolvedConfig);
      }

      persistAccountCache({
        user: loggedInUser,
        conversations: accountData.conversations,
        apiConfig: accountData.apiConfig ?? resolvedConfig,
        serverConfig,
        activeId: nextActiveId,
      });
    },
    [apiConfig, cancelAllSyncTimers, saveAccountApiConfig, serverConfig, stopStreaming],
  );

  const handleLogout = useCallback(async () => {
    stopStreaming();
    cancelAllSyncTimers();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network error during logout
    }
    userRef.current = null;
    setUser(null);
    syncedConvIdsRef.current.clear();
    setReportedUsageByConv({});
    setCompactError(null);
    fullConversationsLoadedRef.current = false;
    clearAccountShellCache();
    void clearAccountCacheAsync();
    setFetchedModels([]);
    setModelsError(null);
    setActiveId(null);

    const guestConversations = await loadConversationsAsync();
    setConversations(guestConversations);
    if (guestConversations.length > 0) {
      const latest = [...guestConversations].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      )[0];
      setActiveId(latest.id);
    }

    const storedConfig = loadApiConfig();
    if (storedConfig) {
      setApiConfig(storedConfig);
    } else if (serverConfig.hasServerBaseUrl) {
      setApiConfig({
        ...DEFAULT_API_CONFIG,
        mode: "server",
        model: serverConfig.defaultModel || "",
      });
    } else {
      setApiConfig(DEFAULT_API_CONFIG);
    }
  }, [cancelAllSyncTimers, serverConfig, stopStreaming]);

  const modelsCacheKey = useMemo(
    () =>
      apiConfig.mode === "server"
        ? "server"
        : apiConfig.baseUrl.trim().replace(/\/+$/, ""),
    [apiConfig.mode, apiConfig.baseUrl],
  );

  const handleRefreshModels = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isConfigured) return;
      const silent = Boolean(options?.silent);
      if (!silent) {
        setModelsLoading(true);
        setModelsError(null);
      }
      try {
        const res = await fetch("/api/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiConfig }),
        });
        const data = (await res.json()) as {
          models?: ModelInfo[];
          error?: string;
        };
        if (!res.ok) {
          if (!silent) {
            setModelsError(data.error || "Không thể tải danh sách model.");
          }
          return;
        }
        const list = Array.isArray(data.models) ? data.models : [];
        if (!silent || list.length > 0) {
          setFetchedModels(list);
          if (modelsCacheKey) {
            saveCachedModels(modelsCacheKey, list);
          }
        }
      } catch {
        if (!silent) {
          setModelsError("Lỗi kết nối khi tải danh sách model.");
        }
      } finally {
        if (!silent) {
          setModelsLoading(false);
        }
      }
    },
    [apiConfig, isConfigured, modelsCacheKey],
  );

  useEffect(() => {
    if (!hydrated || !isConfigured || !modelsCacheKey) return;
    const cached = loadCachedModels(modelsCacheKey);
    const hasCachedModels = Boolean(cached && cached.models.length > 0);
    if (hasCachedModels && cached) {
      setFetchedModels(cached.models);
    }

    const isStale =
      !cached ||
      cached.models.length === 0 ||
      Date.now() - cached.cachedAt > 24 * 60 * 60 * 1000;

    if (isStale && lastAutoFetchedModelsKeyRef.current !== modelsCacheKey) {
      lastAutoFetchedModelsKeyRef.current = modelsCacheKey;
      void handleRefreshModels({ silent: hasCachedModels });
    }
  }, [hydrated, isConfigured, modelsCacheKey, handleRefreshModels]);

  const updateAssistantMessage = useCallback(
    (
      convId: string,
      assistantId: string,
      updater: (msg: ChatMessage) => ChatMessage,
      immediateSync = false,
    ) => {
      const updatedAt = Date.now();
      let updatedMsg: ChatMessage | null = null;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          return {
            ...c,
            updatedAt,
            messages: c.messages.map((m) => {
              if (m.id !== assistantId) return m;
              const next = updater(m);
              updatedMsg = next;
              return next;
            }),
          };
        }),
      );
      if (userRef.current && syncedConvIdsRef.current.has(convId)) {
        if (immediateSync) {
          const existingTimer = syncTimersRef.current.get(convId);
          if (existingTimer) {
            window.clearTimeout(existingTimer);
            syncTimersRef.current.delete(convId);
          }
          window.setTimeout(() => {
            const found = conversationsRef.current
              .find((c) => c.id === convId)
              ?.messages.find((m) => m.id === assistantId);
            const target = found ?? updatedMsg;
            if (target) {
              void syncConversationDelta(convId, {
                updateMessage: target,
                updatedAt,
              });
            }
          }, 0);
        } else {
          const existingTimer = syncTimersRef.current.get(convId);
          if (existingTimer) {
            window.clearTimeout(existingTimer);
          }
          const timer = window.setTimeout(() => {
            syncTimersRef.current.delete(convId);
            const found = conversationsRef.current
              .find((c) => c.id === convId)
              ?.messages.find((m) => m.id === assistantId);
            if (found) {
              void syncConversationDelta(convId, {
                updateMessage: found,
                updatedAt,
              });
            }
          }, 600);
          syncTimersRef.current.set(convId, timer);
        }
        return;
      }
      scheduleConversationSync(convId, immediateSync);
    },
    [scheduleConversationSync, syncConversationDelta],
  );

  const requestAiTitle = useCallback(
    async (
      convId: string,
      userMessage: string,
      assistantMessage: string,
      attachmentNames: string[],
      modelToUse: string,
    ) => {
      try {
        const res = await fetch("/api/title", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userMessage,
            assistantMessage,
            attachmentNames,
            model: modelToUse,
            apiConfig,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { title?: string | null };
        const nextTitle =
          typeof data.title === "string" ? data.title.trim() : "";
        if (!nextTitle || manuallyRenamedIdsRef.current.has(convId)) return;

        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: nextTitle } : c)),
        );
        if (userRef.current && syncedConvIdsRef.current.has(convId)) {
          void syncConversationDelta(convId, { title: nextTitle });
        } else {
          scheduleConversationSync(convId, true);
        }
      } catch {
        // Keep fallback prompt-derived title silently
      }
    },
    [apiConfig, scheduleConversationSync, syncConversationDelta],
  );

  const streamCompletion = useCallback(
    async (
      convId: string,
      historyMessages: ChatMessage[],
      assistantId: string,
      modelToUse: string,
      shouldAutoTitle = false,
      dbSyncOptions?: { historyCount: number; newMessages: ChatMessage[] },
    ) => {
      stopStreaming();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStreamingMessageId(assistantId);
      isNearBottomRef.current = true;
      setShowScrollBottom(false);

      const startedAt = Date.now();
      let rawContent = "";
      let sseReasoning = "";
      let latestTasks: ChatTaskStep[] | undefined;

      const sanitizeOutgoing = (m: ChatMessage) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        attachments: m.attachments?.map((a) =>
          a.kind === "document" ? { ...a, dataUrl: undefined } : a,
        ),
      });

      const useDbHistory = Boolean(
        userRef.current &&
          syncedConvIdsRef.current.has(convId) &&
          dbSyncOptions,
      );

      try {
        const buildFullBody = () => ({
          messages: historyMessages
            .filter((m) => !m.error && (m.content || m.attachments?.length))
            .map(sanitizeOutgoing),
          model: modelToUse,
          temperature: apiConfig.temperature,
          maxTokens: apiConfig.maxTokens,
          reasoningEffort:
            apiConfig.reasoningEffort &&
            apiConfig.reasoningEffort !== "default"
              ? apiConfig.reasoningEffort
              : undefined,
          systemPrompt: apiConfig.systemPrompt,
          apiConfig,
        });

        let res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            useDbHistory && dbSyncOptions
              ? {
                  conversationId: convId,
                  historyCount: dbSyncOptions.historyCount,
                  newMessages: dbSyncOptions.newMessages
                    .filter(
                      (m) => !m.error && (m.content || m.attachments?.length),
                    )
                    .map(sanitizeOutgoing),
                  model: modelToUse,
                  temperature: apiConfig.temperature,
                  maxTokens: apiConfig.maxTokens,
                  reasoningEffort:
                    apiConfig.reasoningEffort &&
                    apiConfig.reasoningEffort !== "default"
                      ? apiConfig.reasoningEffort
                      : undefined,
                  systemPrompt: apiConfig.systemPrompt,
                  apiConfig,
                }
              : buildFullBody(),
          ),
          signal: controller.signal,
        });

        if (useDbHistory && res.status === 404) {
          syncedConvIdsRef.current.delete(convId);
          const fallbackBody = JSON.stringify(buildFullBody());
          if (fallbackBody.length < 4_000_000) {
            res = await fetch("/api/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: fallbackBody,
              signal: controller.signal,
            });
          } else {
            const convObj = conversationsRef.current.find(
              (c) => c.id === convId,
            );
            if (convObj && (await syncConversationToServer(convObj))) {
              res = await fetch("/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  conversationId: convId,
                  historyCount: dbSyncOptions?.historyCount,
                  newMessages: dbSyncOptions?.newMessages
                    .filter(
                      (m) => !m.error && (m.content || m.attachments?.length),
                    )
                    .map(sanitizeOutgoing),
                  model: modelToUse,
                  temperature: apiConfig.temperature,
                  maxTokens: apiConfig.maxTokens,
                  reasoningEffort:
                    apiConfig.reasoningEffort &&
                    apiConfig.reasoningEffort !== "default"
                      ? apiConfig.reasoningEffort
                      : undefined,
                  systemPrompt: apiConfig.systemPrompt,
                  apiConfig,
                }),
                signal: controller.signal,
              });
            }
          }
        }

        if (!res.ok) {
          let message = `Lỗi HTTP ${res.status} từ máy chủ.`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson?.error) message = errJson.error;
          } catch {
            // Keep generic message
          }
          updateAssistantMessage(
            convId,
            assistantId,
            (msg) => ({
              ...msg,
              error: message,
              latencyMs: Date.now() - startedAt,
            }),
            true,
          );
          return;
        }

        if (!res.body) {
          updateAssistantMessage(
            convId,
            assistantId,
            (msg) => ({
              ...msg,
              error: "Không nhận được luồng dữ liệu từ API.",
              latencyMs: Date.now() - startedAt,
            }),
            true,
          );
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamError: string | null = null;

        const applyDelta = () => {
          const parsed = parseThinkTags(rawContent);
          const combinedReasoning = [sseReasoning.trim(), parsed.reasoning]
            .filter(Boolean)
            .join("\n\n");

          updateAssistantMessage(convId, assistantId, (msg) => ({
            ...msg,
            content: parsed.content,
            reasoning: combinedReasoning || undefined,
            tasks: latestTasks ?? msg.tasks,
          }));
        };

        const handleSseLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) return;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === "[DONE]") return;

          try {
            const delta = JSON.parse(dataStr) as {
              content?: string;
              reasoning?: string;
              tasks?: ChatTaskStep[];
              usage?: {
                promptTokens?: number;
                completionTokens?: number;
                totalTokens?: number;
              };
              error?: string;
            };
            if (delta.error) {
              streamError = delta.error;
              return;
            }
            if (
              delta.usage &&
              typeof delta.usage.promptTokens === "number" &&
              delta.usage.promptTokens > 0
            ) {
              const promptTokens = delta.usage.promptTokens;
              setReportedUsageByConv((prev) => ({
                ...prev,
                [convId]: {
                  promptTokens,
                  messageCount: historyMessages.length,
                },
              }));
            }
            if (delta.reasoning) {
              sseReasoning += delta.reasoning;
            }
            if (Array.isArray(delta.tasks)) {
              latestTasks = delta.tasks;
            }
            if (delta.content) {
              rawContent += delta.content;
            }
            applyDelta();
          } catch {
            // Ignore malformed fragment
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            handleSseLine(line);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const line of buffer.split(/\r?\n/)) {
            handleSseLine(line);
          }
        }

        const elapsed = Date.now() - startedAt;
        const finalParsed = parseThinkTags(rawContent);
        const finalContent = finalParsed.content.trim();
        if (streamError) {
          updateAssistantMessage(
            convId,
            assistantId,
            (msg) => ({
              ...msg,
              error: streamError || undefined,
              latencyMs: elapsed,
            }),
            true,
          );
        } else {
          updateAssistantMessage(
            convId,
            assistantId,
            (msg) => ({
              ...msg,
              latencyMs: elapsed,
              error:
                !finalContent && !msg.reasoning && !msg.tasks?.length
                  ? "Mô hình trả về phản hồi rỗng. Hãy thử lại hoặc kiểm tra Model ID."
                  : undefined,
            }),
            true,
          );

          if (
            shouldAutoTitle &&
            finalContent &&
            !manuallyRenamedIdsRef.current.has(convId)
          ) {
            autoTitledIdsRef.current.add(convId);
            const userMessages = historyMessages.filter(
              (m) => m.role === "user",
            );
            const targetUser =
              userMessages.length > 1
                ? userMessages[userMessages.length - 1]
                : userMessages[0];
            void requestAiTitle(
              convId,
              targetUser?.content || "",
              finalContent,
              targetUser?.attachments?.map((a) => a.name) || [],
              modelToUse,
            );
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          updateAssistantMessage(
            convId,
            assistantId,
            (msg) => ({
              ...msg,
              latencyMs: Date.now() - startedAt,
            }),
            true,
          );
          return;
        }
        updateAssistantMessage(
          convId,
          assistantId,
          (msg) => ({
            ...msg,
            error:
              err instanceof Error
                ? err.message
                : "Không thể kết nối tới máy chủ chat.",
            latencyMs: Date.now() - startedAt,
          }),
          true,
        );
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setStreamingMessageId((prev) => (prev === assistantId ? null : prev));
      }
    },
    [
      apiConfig,
      requestAiTitle,
      stopStreaming,
      syncConversationToServer,
      updateAssistantMessage,
    ],
  );

  const handleSend = useCallback(
    (text: string, attachments: MessageAttachment[]) => {
      const parsedSlash = parseSlashCommand(text);
      if (parsedSlash && attachments.length === 0) {
        if (parsedSlash.command === "/btw") {
          setSideQuestion({
            sessionKey: Date.now(),
            initialPrompt: parsedSlash.args || undefined,
          });
          return;
        }
        if (parsedSlash.command === "/compact") {
          if (canCompactRef.current && handleCompactRef.current) {
            handleCompactRef.current(
              parsedSlash.args.toLowerCase() === "fork" ? "fork" : "direct",
            );
          } else {
            setSyncError(
              "Cần ít nhất 4 tin nhắn và không đang trả lời để nén hội thoại (/compact).",
            );
          }
          return;
        }
        if (parsedSlash.command === "/new") {
          handleNewChat();
          return;
        }
        if (parsedSlash.command === "/export") {
          const active = conversations.find((c) => c.id === activeId);
          if (active && active.messages.length > 0) {
            exportConversationMarkdown(active);
          } else {
            setSyncError("Chưa có tin nhắn nào để xuất Markdown.");
          }
          return;
        }
        if (parsedSlash.command === "/library") {
          setActiveView("library");
          return;
        }
        if (parsedSlash.command === "/settings") {
          setSettingsOpen(true);
          return;
        }
        if (parsedSlash.command === "/websearch" && !parsedSlash.args) {
          setSyncError(
            "Nhập từ khóa sau /websearch, ví dụ: /websearch giá vàng hôm nay",
          );
          return;
        }
      }

      const now = Date.now();
      const userMessage: ChatMessage = {
        id: createId(),
        role: "user",
        content: text,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: now,
      };
      const assistantMessage: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "",
        model: currentModel || undefined,
        createdAt: now + 1,
      };

      const titleSeed =
        text ||
        (attachments[0] ? `Tệp: ${attachments[0].name}` : "Cuộc trò chuyện mới");

      let targetConvId = activeId;
      let nextHistory: ChatMessage[] = [];
      let isFirstTurn = false;
      let shouldAutoTitle = false;
      let existingConvCount: number | null = null;
      let existingConvTitle: string | null = null;

      if (!targetConvId || !conversations.some((c) => c.id === targetConvId)) {
        isFirstTurn = true;
        shouldAutoTitle = true;
        const newConv = createConversation(currentModel || undefined);
        newConv.title = generateTitleFromPrompt(titleSeed);
        newConv.messages = [userMessage, assistantMessage];
        newConv.updatedAt = now;
        targetConvId = newConv.id;
        nextHistory = [userMessage];
        setConversations((prev) => [newConv, ...prev]);
        setActiveId(newConv.id);
      } else {
        const existing = conversations.find((c) => c.id === targetConvId)!;
        existingConvCount = existing.messages.length;
        isFirstTurn = existing.messages.length === 0;
        existingConvTitle = isFirstTurn
          ? generateTitleFromPrompt(titleSeed)
          : existing.title;
        const isSecondTurnAfterGreeting =
          existing.messages.length === 2 &&
          !manuallyRenamedIdsRef.current.has(targetConvId) &&
          isGenericGreetingTitle(existing.title);
        shouldAutoTitle = isFirstTurn || isSecondTurnAfterGreeting;
        nextHistory = [...existing.messages, userMessage];
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  title: isFirstTurn
                    ? generateTitleFromPrompt(titleSeed)
                    : c.title,
                  model: currentModel || c.model,
                  updatedAt: now,
                  messages: [...c.messages, userMessage, assistantMessage],
                }
              : c,
          ),
        );
      }

      if (!isConfigured) {
        updateAssistantMessage(
          targetConvId,
          assistantMessage.id,
          (msg) => ({
            ...msg,
            error:
              "Chưa cấu hình kết nối API bên ngoài. Hãy mở Cài đặt API để nhập Base URL và API Key của Deploy Portal.",
          }),
          true,
        );
        return;
      }

      const useDelta =
        existingConvCount !== null &&
        Boolean(userRef.current && syncedConvIdsRef.current.has(targetConvId));

      if (useDelta) {
        void syncConversationDelta(targetConvId, {
          title: existingConvTitle ?? undefined,
          model: currentModel || undefined,
          updatedAt: now,
          appendMessages: [userMessage, assistantMessage],
        });
      } else {
        scheduleConversationSync(targetConvId, true);
      }

      void streamCompletion(
        targetConvId,
        nextHistory,
        assistantMessage.id,
        currentModel,
        shouldAutoTitle,
        existingConvCount !== null
          ? { historyCount: existingConvCount, newMessages: [userMessage] }
          : undefined,
      );
    },
    [
      activeId,
      conversations,
      currentModel,
      handleNewChat,
      isConfigured,
      scheduleConversationSync,
      streamCompletion,
      syncConversationDelta,
      updateAssistantMessage,
    ],
  );

  const handleRegenerate = useCallback(
    (assistantMessageId: string) => {
      if (!activeConversation) return;
      const idx = activeConversation.messages.findIndex(
        (m) => m.id === assistantMessageId,
      );
      if (idx <= 0) return;

      const historyBefore = activeConversation.messages.slice(0, idx);
      const now = Date.now();
      const freshAssistant: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "",
        model: currentModel || undefined,
        createdAt: now,
      };

      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                updatedAt: now,
                messages: [...historyBefore, freshAssistant],
              }
            : c,
        ),
      );
      if (
        userRef.current &&
        syncedConvIdsRef.current.has(activeConversation.id)
      ) {
        void syncConversationDelta(activeConversation.id, {
          truncateFromIndex: idx,
          appendMessages: [freshAssistant],
          updatedAt: now,
        });
      } else {
        scheduleConversationSync(activeConversation.id, true);
      }

      void streamCompletion(
        activeConversation.id,
        historyBefore,
        freshAssistant.id,
        currentModel,
        false,
        { historyCount: idx, newMessages: [] },
      );
    },
    [
      activeConversation,
      currentModel,
      scheduleConversationSync,
      streamCompletion,
      syncConversationDelta,
    ],
  );

  const handleForkFromMessage = useCallback(
    (messageId: string) => {
      if (!activeConversation) return;
      const idx = activeConversation.messages.findIndex(
        (m) => m.id === messageId,
      );
      if (idx === -1) return;

      const now = Date.now();
      const clonedMessages: ChatMessage[] = activeConversation.messages
        .slice(0, idx + 1)
        .map((m) => ({
          ...m,
          id: createId(),
          attachments: m.attachments ? [...m.attachments] : undefined,
        }));

      const baseTitle =
        activeConversation.title.replace(/\s*\(Fork\)$/i, "").trim() ||
        "Cuộc trò chuyện mới";
      const forked = createConversation(
        activeConversation.model || currentModel || undefined,
      );
      forked.title = `${baseTitle} (Fork)`;
      forked.messages = clonedMessages;
      forked.createdAt = now;
      forked.updatedAt = now;

      setConversations((prev) => [forked, ...prev]);
      setActiveId(forked.id);
      setActiveView("chat");
      isNearBottomRef.current = true;
      scheduleConversationSync(forked.id, true);
    },
    [activeConversation, currentModel, scheduleConversationSync],
  );

  const handleEditUserMessage = useCallback(
    (messageId: string, newContent: string) => {
      if (!activeConversation) return;
      const idx = activeConversation.messages.findIndex(
        (m) => m.id === messageId,
      );
      if (idx === -1) return;

      const original = activeConversation.messages[idx];
      const editedUser: ChatMessage = {
        ...original,
        content: newContent,
      };
      const now = Date.now();
      const freshAssistant: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "",
        model: currentModel || undefined,
        createdAt: now,
      };
      const historyUpToEdited = [
        ...activeConversation.messages.slice(0, idx),
        editedUser,
      ];

      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                updatedAt: now,
                messages: [...historyUpToEdited, freshAssistant],
              }
            : c,
        ),
      );
      if (
        userRef.current &&
        syncedConvIdsRef.current.has(activeConversation.id)
      ) {
        void syncConversationDelta(activeConversation.id, {
          truncateFromIndex: idx,
          appendMessages: [editedUser, freshAssistant],
          updatedAt: now,
        });
      } else {
        scheduleConversationSync(activeConversation.id, true);
      }

      void streamCompletion(
        activeConversation.id,
        historyUpToEdited,
        freshAssistant.id,
        currentModel,
        false,
        { historyCount: idx, newMessages: [editedUser] },
      );
    },
    [
      activeConversation,
      currentModel,
      scheduleConversationSync,
      streamCompletion,
      syncConversationDelta,
    ],
  );

  const handleCompactConversation = useCallback(
    async (mode: "direct" | "fork") => {
      if (!activeConversation || isCompacting) return;
      if (activeConversation.messages.length < 4) return;
      stopStreaming();
      setIsCompacting(true);
      setCompactError(null);

      try {
        const useDb = Boolean(
          userRef.current &&
            syncedConvIdsRef.current.has(activeConversation.id),
        );
        const res = await fetch("/api/compact", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            useDb
              ? {
                  conversationId: activeConversation.id,
                  keepRecentCount: 6,
                  model: currentModel || activeConversation.model,
                  apiConfig,
                }
              : {
                  messages: activeConversation.messages,
                  keepRecentCount: 6,
                  model: currentModel || activeConversation.model,
                  apiConfig,
                },
          ),
        });

        const data = (await res.json().catch(() => ({}))) as {
          summary?: string;
          splitIdx?: number;
          compactedCount?: number;
          error?: string;
        };

        if (!res.ok || !data.summary) {
          setCompactError(
            data.error || `Không thể compact hội thoại (HTTP ${res.status}).`,
          );
          return;
        }

        const now = Date.now();
        const splitIdx =
          typeof data.splitIdx === "number" && data.splitIdx >= 0
            ? data.splitIdx
            : Math.max(0, activeConversation.messages.length - 6);
        const compactedCount = data.compactedCount ?? splitIdx;

        const summaryUserMsg: ChatMessage = {
          id: createId(),
          role: "user",
          content: `[Tóm tắt ngữ cảnh từ ${compactedCount} tin nhắn trước đó]\n\n${data.summary}`,
          createdAt: now - 1,
        };
        const summaryAsstMsg: ChatMessage = {
          id: createId(),
          role: "assistant",
          content:
            "Đã ghi nhớ toàn bộ ngữ cảnh sau khi compact. Bạn có thể tiếp tục cuộc trò chuyện.",
          model: currentModel || activeConversation.model || undefined,
          createdAt: now,
        };
        const keptMessages = activeConversation.messages
          .slice(splitIdx)
          .map((m) =>
            mode === "fork"
              ? {
                  ...m,
                  id: createId(),
                  attachments: m.attachments ? [...m.attachments] : undefined,
                }
              : m,
          );
        const compactedMessages = [
          summaryUserMsg,
          summaryAsstMsg,
          ...keptMessages,
        ];

        if (mode === "fork") {
          const baseTitle =
            activeConversation.title
              .replace(/\s*\((Fork|Đã nén|Compact)\)$/gi, "")
              .trim() || "Cuộc trò chuyện mới";
          const forked = createConversation(
            activeConversation.model || currentModel || undefined,
          );
          forked.title = `${baseTitle} (Compact)`;
          forked.messages = compactedMessages;
          forked.createdAt = now;
          forked.updatedAt = now;

          setConversations((prev) => [forked, ...prev]);
          setActiveId(forked.id);
          setActiveView("chat");
          isNearBottomRef.current = true;
          setScrollTrigger((n) => n + 1);
          setReportedUsageByConv((prev) => {
            const next = { ...prev };
            delete next[forked.id];
            return next;
          });
          scheduleConversationSync(forked.id, true);
        } else {
          const targetId = activeConversation.id;
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetId
                ? {
                    ...c,
                    updatedAt: now,
                    messages: compactedMessages,
                  }
                : c,
            ),
          );
          setReportedUsageByConv((prev) => {
            const next = { ...prev };
            delete next[targetId];
            return next;
          });
          scheduleConversationSync(targetId, true);
        }
      } catch {
        setCompactError("Lỗi mạng khi gọi API compact hội thoại.");
      } finally {
        setIsCompacting(false);
      }
    },
    [
      activeConversation,
      apiConfig,
      currentModel,
      isCompacting,
      scheduleConversationSync,
      stopStreaming,
    ],
  );

  const handleUndoToMessage = useCallback(
    (messageId: string) => {
      if (!activeConversation) return;
      stopStreaming();
      const idx = activeConversation.messages.findIndex(
        (m) => m.id === messageId,
      );
      if (idx === -1) return;

      const target = activeConversation.messages[idx];
      const nextMessages = activeConversation.messages.slice(0, idx);
      const updatedAt = Date.now();
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                updatedAt,
                messages: nextMessages,
              }
            : c,
        ),
      );
      if (
        userRef.current &&
        syncedConvIdsRef.current.has(activeConversation.id)
      ) {
        void syncConversationDelta(activeConversation.id, {
          truncateFromIndex: idx,
          updatedAt,
        });
      } else {
        scheduleConversationSync(activeConversation.id, true);
      }
      setComposerDraft({
        id: Date.now(),
        text: target.content,
        attachments: target.attachments,
      });
    },
    [
      activeConversation,
      scheduleConversationSync,
      stopStreaming,
      syncConversationDelta,
    ],
  );

  const handleRenameConversation = useCallback(
    (id: string, title: string) => {
      manuallyRenamedIdsRef.current.add(id);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title } : c)),
      );
      if (userRef.current && syncedConvIdsRef.current.has(id)) {
        void syncConversationDelta(id, { title });
      } else {
        scheduleConversationSync(id, true);
      }
    },
    [scheduleConversationSync, syncConversationDelta],
  );

  const handleAutoTitleConversation = useCallback(
    async (convId: string) => {
      const conv = conversationsRef.current.find((c) => c.id === convId);
      if (!conv || conv.messages.length === 0) return;

      setAutoTitlingId(convId);
      try {
        const userMessages = conv.messages.filter((m) => m.role === "user");
        const substantiveUser =
          userMessages.find(
            (m) => m.content.trim() && !isGenericGreetingTitle(m.content),
          ) ||
          userMessages[0];

        let assistantReply = "";
        if (substantiveUser) {
          const userIdx = conv.messages.findIndex(
            (m) => m.id === substantiveUser.id,
          );
          const nextMsg = conv.messages[userIdx + 1];
          if (nextMsg && nextMsg.role === "assistant") {
            assistantReply = nextMsg.content || "";
          }
        }

        const snippet = conv.messages
          .slice(0, 6)
          .filter((m) => !m.error && m.content?.trim())
          .map(
            (m) =>
              `${m.role === "user" ? "Người dùng" : "Trợ lý"}: ${m.content.trim().slice(0, 260)}`,
          )
          .join("\n");

        const res = await fetch("/api/title", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userMessage: substantiveUser?.content || "",
            assistantMessage: assistantReply,
            attachmentNames:
              substantiveUser?.attachments?.map((a) => a.name) || [],
            conversationSnippet: snippet || undefined,
            model: currentModel || conv.model,
            apiConfig,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { title?: string | null };
        const nextTitle =
          typeof data.title === "string" ? data.title.trim() : "";
        if (!nextTitle) return;

        manuallyRenamedIdsRef.current.delete(convId);
        autoTitledIdsRef.current.add(convId);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: nextTitle } : c)),
        );
        if (userRef.current && syncedConvIdsRef.current.has(convId)) {
          void syncConversationDelta(convId, { title: nextTitle });
        } else {
          scheduleConversationSync(convId, true);
        }
      } catch {
        // Ignore transient network errors
      } finally {
        setAutoTitlingId((cur) => (cur === convId ? null : cur));
      }
    },
    [apiConfig, currentModel, scheduleConversationSync, syncConversationDelta],
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      const target = conversationsRef.current.find((c) => c.id === id);
      const nextPinned = target ? !target.pinned : true;
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, pinned: nextPinned } : c)),
      );
      if (userRef.current && syncedConvIdsRef.current.has(id)) {
        void syncConversationDelta(id, { pinned: nextPinned });
      } else {
        scheduleConversationSync(id, true);
      }
    },
    [scheduleConversationSync, syncConversationDelta],
  );

  const handleDeleteConversation = useCallback(
    (id: string) => {
      if (id === activeId) {
        stopStreaming();
        setActiveId(null);
      }
      const timer = syncTimersRef.current.get(id);
      if (timer) {
        window.clearTimeout(timer);
        syncTimersRef.current.delete(id);
      }
      syncedConvIdsRef.current.delete(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (userRef.current) {
        void fetch(`/api/conversations/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => {});
      }
    },
    [activeId, stopStreaming],
  );

  const handleClearAll = useCallback(() => {
    stopStreaming();
    cancelAllSyncTimers();
    setConversations([]);
    setActiveId(null);
    if (userRef.current) {
      void fetch("/api/conversations", { method: "DELETE" }).catch(() => {});
    } else {
      void clearConversationsAsync();
    }
  }, [cancelAllSyncTimers, stopStreaming]);

  const handleSelectConversation = useCallback(
    (id: string) => {
      setActiveView("chat");
      isNearBottomRef.current = true;
      setShowScrollBottom(false);
      setScrollTrigger((n) => n + 1);
      if (id === activeId) return;
      stopStreaming();
      setSideQuestion(null);
      setActiveId(id);
    },
    [activeId, stopStreaming],
  );

  const handleSelectModel = useCallback(
    (model: string) => {
      setApiConfig((prev) => {
        const next = { ...prev, model };
        if (userRef.current) {
          void saveAccountApiConfig(next);
        }
        return next;
      });
    },
    [saveAccountApiConfig],
  );

  const messages = activeConversation?.messages ?? [];
  const isStreaming = Boolean(streamingMessageId);
  const contextUsage = useMemo(() => {
    if (!activeConversation || messages.length === 0 || activeView !== "chat") {
      return null;
    }
    const reported = reportedUsageByConv[activeConversation.id];
    const validReportedTokens =
      reported && reported.messageCount === messages.length - 1
        ? reported.promptTokens
        : null;
    const matchedModel = fetchedModels.find((m) => m.id === currentModel);
    return estimateConversationContext(
      messages,
      apiConfig.systemPrompt,
      currentModel,
      validReportedTokens,
      matchedModel?.contextLength,
    );
  }, [
    activeConversation,
    activeView,
    apiConfig.systemPrompt,
    currentModel,
    fetchedModels,
    messages,
    reportedUsageByConv,
  ]);
  const canCompact =
    Boolean(activeConversation) &&
    messages.length >= 4 &&
    !isStreaming &&
    isConfigured;

  useEffect(() => {
    canCompactRef.current = canCompact;
    handleCompactRef.current = (mode) => void handleCompactConversation(mode);
  }, [canCompact, handleCompactConversation]);

  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);

  const isEmptyChat = hydrated && messages.length === 0;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--surface-main)]">
      <Sidebar
        open={sidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onCollapseDesktop={() => setSidebarOpen(false)}
        conversations={conversations}
        activeId={activeId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onAutoTitleConversation={(id) => void handleAutoTitleConversation(id)}
        autoTitlingId={autoTitlingId}
        onDeleteConversation={handleDeleteConversation}
        onTogglePin={handleTogglePin}
        apiStatusLabel={apiStatusLabel}
        apiConfigured={isConfigured}
        onOpenSettings={() => setSettingsOpen(true)}
        activeView={activeView}
        onOpenLibrary={() => setActiveView("library")}
        libraryCount={libraryCount}
        user={user}
        onOpenAuth={(mode) => setAuthModalMode(mode)}
        onLogout={() => void handleLogout()}
        hydrated={hydrated}
      />

      <main className="relative flex min-w-0 flex-1 flex-col bg-[var(--surface-main)]">
        <TopBar
          sidebarOpen={sidebarOpen}
          onOpenSidebarDesktop={() => setSidebarOpen(true)}
          onOpenSidebarMobile={() => setMobileSidebarOpen(true)}
          onNewChat={handleNewChat}
          canExport={activeView === "chat" && messages.length > 0}
          onExportMarkdown={() => {
            if (activeConversation) {
              exportConversationMarkdown(activeConversation);
            }
          }}
          contextUsage={contextUsage}
          canCompact={canCompact}
          isCompacting={isCompacting}
          compactError={compactError}
          onCompactDirect={() => void handleCompactConversation("direct")}
          onForkAndCompact={() => void handleCompactConversation("fork")}
        />

        {syncError && (
          <div className="mt-14 flex shrink-0 items-center justify-between gap-2 border-b border-amber-300/70 bg-amber-50/90 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate sm:whitespace-normal">{syncError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {unsyncedIdsRef.current.size > 0 && (
                <button
                  type="button"
                  onClick={() => void retryUnsyncedConversations()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 transition-colors hover:bg-amber-100/70 dark:border-amber-500/40 dark:bg-transparent dark:text-amber-200 dark:hover:bg-amber-500/20"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Thử đồng bộ lại</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSyncError(null)}
                aria-label="Đóng cảnh báo đồng bộ"
                className="cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {activeView === "library" ? (
          <LibraryView
            documents={libraryData.documents}
            media={libraryData.media}
            user={user}
            onOpenAuth={(mode) => setAuthModalMode(mode)}
            onOpenConversation={handleSelectConversation}
            onNewChat={handleNewChat}
          />
        ) : (
          <>
            {/* Turn minimap scrubber rail */}
            {hydrated && activeConversation && (
              <ChatMinimap
                conversationId={activeConversation.id}
                messages={messages}
                scrollContainerRef={scrollContainerRef}
              />
            )}

            <SelectionActionToolbar
              containerRef={scrollContainerRef}
              onQuote={(text) => setIncomingQuote({ id: Date.now(), text })}
              onSideQuestion={(text) =>
                setSideQuestion({ sessionKey: Date.now(), quotedText: text })
              }
            />

            {/* Chat canvas + sliding composer */}
            <div className="relative flex min-h-0 flex-1 flex-col [container-type:size]">
              {/* Scrollable chat canvas */}
              <div
                ref={scrollContainerRef}
                onScroll={handleScroll}
                className="chat-scroll flex flex-1 flex-col overflow-y-auto"
              >
                {!hydrated ? (
                  <div className="flex flex-1 items-center justify-center">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--ink-muted)]" />
                  </div>
                ) : messages.length > 0 ? (
                  <div className="mx-auto w-full max-w-3xl space-y-6 px-3.5 pb-6 pt-12 sm:px-4">
                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        className="scroll-mt-4 [content-visibility:auto] [contain-intrinsic-size:auto_180px]"
                      >
                        <MessageItem
                          message={msg}
                          isStreaming={msg.id === streamingMessageId}
                          onRegenerate={
                            msg.role === "assistant" && !isStreaming
                              ? handleRegenerate
                              : undefined
                          }
                          onFork={
                            msg.role === "assistant" && !isStreaming
                              ? handleForkFromMessage
                              : undefined
                          }
                          onEditUserMessage={
                            msg.role === "user" && !isStreaming
                              ? handleEditUserMessage
                              : undefined
                          }
                          onUndoToMessage={
                            msg.role === "user" && !isStreaming
                              ? handleUndoToMessage
                              : undefined
                          }
                          onOpenSettings={handleOpenSettings}
                        />
                      </div>
                    ))}
                    <div className="h-2" />
                  </div>
                ) : null}
              </div>

              {/* Persistent sliding composer: centered on empty chat, docked at bottom otherwise */}
              <div
                className={`relative z-10 w-full shrink-0 will-change-transform ${
                  hydrated
                    ? "transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                    : ""
                } ${
                  isEmptyChat
                    ? "[transform:translateY(min(0px,calc(-50cqh+50%)))]"
                    : "translate-y-0"
                }`}
              >
                {/* Scroll-to-bottom floating action button */}
                {showScrollBottom && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      isNearBottomRef.current = true;
                      scrollToBottom("smooth");
                    }}
                    aria-label="Cuộn xuống cuối"
                    className="absolute bottom-full left-1/2 z-20 mb-2 flex h-8 w-8 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--ink-secondary)] shadow-[var(--shadow-popover)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                )}

                {/* Welcome heading anchored right above composer, fades smoothly */}
                <div
                  aria-hidden={!isEmptyChat}
                  className={`absolute inset-x-0 bottom-full z-0 transition-opacity duration-200 motion-reduce:transition-none ${
                    isEmptyChat
                      ? "pointer-events-auto opacity-100"
                      : "pointer-events-none opacity-0"
                  }`}
                >
                  <WelcomeScreen
                    isConfigured={isConfigured}
                    onOpenSettings={() => setSettingsOpen(true)}
                    greeting={WELCOME_GREETINGS[greetingIndex]}
                  />
                </div>

                <ChatComposer
                  isStreaming={isStreaming}
                  onSend={handleSend}
                  onStop={stopStreaming}
                  focusTrigger={focusTrigger}
                  externalDraft={composerDraft}
                  incomingQuote={incomingQuote}
                  currentModel={currentModel}
                  fetchedModels={fetchedModels}
                  modelsLoading={modelsLoading}
                  onSelectModel={handleSelectModel}
                  onRefreshModels={() => void handleRefreshModels()}
                  reasoningEffort={apiConfig.reasoningEffort ?? "default"}
                  onChangeReasoningEffort={(next) => {
                    setApiConfig((prev) => {
                      const updated = { ...prev, reasoningEffort: next };
                      if (userRef.current) {
                        void saveAccountApiConfig(updated);
                      }
                      return updated;
                    });
                  }}
                />
              </div>
            </div>
          </>
        )}
      </main>

      {sideQuestion && activeView === "chat" && (
        <SideQuestionPanel
          sessionKey={sideQuestion.sessionKey}
          quotedText={sideQuestion.quotedText}
          initialPrompt={sideQuestion.initialPrompt}
          parentMessages={messages}
          currentModel={currentModel}
          fetchedModels={fetchedModels}
          modelsLoading={modelsLoading}
          onRefreshModels={() => void handleRefreshModels()}
          apiConfig={apiConfig}
          onClose={() => setSideQuestion(null)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        apiConfig={apiConfig}
        serverConfig={serverConfig}
        fetchedModels={fetchedModels}
        onSave={(next) => {
          setApiConfig(next);
          setModelsError(null);
          if (userRef.current) {
            void saveAccountApiConfig(next);
          }
        }}
        onModelsFetched={(list) => {
          setFetchedModels(list);
          if (modelsCacheKey && list.length > 0) {
            saveCachedModels(modelsCacheKey, list);
          }
        }}
        onExportAll={() => exportAllConversationsJson(conversations)}
        onClearAll={handleClearAll}
        conversationsCount={conversations.length}
      />

      <AuthModal
        mode={authModalMode}
        onClose={() => setAuthModalMode(null)}
        onSwitchMode={(next) => setAuthModalMode(next)}
        guestConversationsCount={user ? 0 : conversations.length}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
