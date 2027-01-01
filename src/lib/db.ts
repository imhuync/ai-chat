import type {
  ApiConfig,
  AuthUser,
  Conversation,
  ServerConfigInfo,
} from "@/types/chat";
import {
  STORAGE_KEYS,
  loadConversations as loadLegacyConversations,
  saveConversations as saveLegacyConversations,
} from "./storage";

const DB_NAME = "ai-chat-db";
const DB_VERSION = 1;
const STORE_NAME = "kv";
const CONVERSATIONS_KEY = "conversations";
const ACCOUNT_CACHE_KEY = "account-cache-v1";

export interface AccountCacheSnapshot {
  user: AuthUser;
  conversations: Conversation[];
  apiConfig: ApiConfig | null;
  serverConfig: ServerConfigInfo;
  activeId: string | null;
  cachedAt: number;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB không khả dụng."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("Không thể mở IndexedDB."));
  });
}

function idbGet<T>(key: string): Promise<T | undefined> {
  return openDatabase().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          db.close();
          resolve(req.result as T | undefined);
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      }),
  );
}

function idbSet<T>(key: string, value: T): Promise<void> {
  return openDatabase().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.put(value, key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error("IndexedDB write failed."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error || new Error("IndexedDB write aborted."));
        };
      }),
  );
}

function idbDelete(key: string): Promise<void> {
  return openDatabase().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.delete(key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error("IndexedDB delete failed."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error || new Error("IndexedDB delete aborted."));
        };
      }),
  );
}

function isValidConversationList(value: unknown): value is Conversation[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof (item as Conversation).id === "string" &&
        typeof (item as Conversation).title === "string" &&
        Array.isArray((item as Conversation).messages),
    )
  );
}

export async function loadConversationsAsync(): Promise<Conversation[]> {
  if (typeof window === "undefined") return [];
  try {
    const stored = await idbGet<unknown>(CONVERSATIONS_KEY);
    if (isValidConversationList(stored) && stored.length > 0) {
      return stored;
    }

    // Migrate legacy localStorage conversations once if present
    const legacy = loadLegacyConversations();
    if (legacy.length > 0) {
      await idbSet(CONVERSATIONS_KEY, legacy);
      try {
        window.localStorage.removeItem(STORAGE_KEYS.conversations);
      } catch {
        // Ignore removal errors
      }
      return legacy;
    }

    return isValidConversationList(stored) ? stored : [];
  } catch {
    return loadLegacyConversations();
  }
}

export async function saveConversationsAsync(
  conversations: Conversation[],
): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await idbSet(CONVERSATIONS_KEY, conversations);
  } catch {
    saveLegacyConversations(conversations);
  }
}

export async function clearConversationsAsync(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await idbDelete(CONVERSATIONS_KEY);
  } catch {
    // Ignore IndexedDB errors
  }
  try {
    window.localStorage.removeItem(STORAGE_KEYS.conversations);
  } catch {
    // Ignore localStorage errors
  }
}

export async function loadAccountCacheAsync(): Promise<AccountCacheSnapshot | null> {
  if (typeof window === "undefined") return null;
  try {
    const raw = await idbGet<unknown>(ACCOUNT_CACHE_KEY);
    if (!raw || typeof raw !== "object") return null;
    const candidate = raw as Partial<AccountCacheSnapshot>;
    if (
      !candidate.user ||
      typeof candidate.user !== "object" ||
      typeof candidate.user.id !== "string" ||
      !candidate.user.id
    ) {
      return null;
    }
    if (!isValidConversationList(candidate.conversations)) {
      return null;
    }
    return {
      user: candidate.user,
      conversations: candidate.conversations,
      apiConfig: candidate.apiConfig ?? null,
      serverConfig: candidate.serverConfig ?? {
        hasServerApiKey: false,
        hasServerBaseUrl: false,
        defaultModel: "",
        providerName: "Deploy Portal",
        baseUrlHost: null,
      },
      activeId:
        typeof candidate.activeId === "string" ? candidate.activeId : null,
      cachedAt:
        typeof candidate.cachedAt === "number" ? candidate.cachedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function saveAccountCacheAsync(
  snapshot: AccountCacheSnapshot,
): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await idbSet(ACCOUNT_CACHE_KEY, snapshot);
  } catch {
    // Ignore IndexedDB errors
  }
}

export async function clearAccountCacheAsync(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await idbDelete(ACCOUNT_CACHE_KEY);
  } catch {
    // Ignore IndexedDB errors
  }
}
