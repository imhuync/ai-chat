import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { attachDatabasePool } from "@vercel/functions";
import type { DatabaseSync } from "node:sqlite";
import type {
  ApiConfig,
  AuthUser,
  ChatMessage,
  Conversation,
  StoredLibraryFile,
} from "@/types/chat";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: number;
}

const globalForDb = globalThis as unknown as {
  __aiChatPgPool?: Pool;
  __aiChatPgUrl?: string;
  __aiChatPgSchemaReady?: Promise<void> | null;
  __aiChatSqliteDb?: DatabaseSync;
  __aiChatSqliteDbPath?: string;
};

function getPostgresUrl(): string {
  return (
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    ""
  ).trim();
}

export function isPostgresConfigured(): boolean {
  return Boolean(getPostgresUrl());
}

function normalizePgConfig(rawUrl: string): {
  connectionString: string;
  ssl: undefined | { rejectUnauthorized: boolean };
} {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const isLocalHost =
      host === "localhost" || host === "127.0.0.1" || host === "::1";
    parsed.searchParams.delete("sslmode");
    return {
      connectionString: parsed.toString(),
      ssl: isLocalHost ? undefined : { rejectUnauthorized: false },
    };
  } catch {
    return {
      connectionString: rawUrl,
      ssl: { rejectUnauthorized: false },
    };
  }
}

function getPgPool(): Pool {
  const rawUrl = getPostgresUrl();
  if (!rawUrl) {
    throw new Error("Thiếu POSTGRES_URL / DATABASE_URL.");
  }

  if (globalForDb.__aiChatPgPool && globalForDb.__aiChatPgUrl === rawUrl) {
    return globalForDb.__aiChatPgPool;
  }

  const { connectionString, ssl } = normalizePgConfig(rawUrl);
  const pool = new Pool({
    connectionString,
    ssl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  attachDatabasePool(pool);

  globalForDb.__aiChatPgPool = pool;
  globalForDb.__aiChatPgUrl = rawUrl;
  globalForDb.__aiChatPgSchemaReady = null;
  return pool;
}

async function ensurePgSchema(pool: Pool): Promise<void> {
  if (!globalForDb.__aiChatPgSchemaReady) {
    globalForDb.__aiChatPgSchemaReady = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          created_at BIGINT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL,
          created_at BIGINT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

        CREATE TABLE IF NOT EXISTS conversations (
          id TEXT NOT NULL,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          pinned BOOLEAN NOT NULL DEFAULT FALSE,
          model TEXT,
          messages_json TEXT NOT NULL,
          created_at BIGINT NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (id, user_id)
        );

        CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
          ON conversations(user_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS user_settings (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          api_config_json TEXT NOT NULL,
          updated_at BIGINT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS library_files (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          r2_key TEXT NOT NULL,
          name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size BIGINT NOT NULL,
          created_at BIGINT NOT NULL,
          expires_at BIGINT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_library_files_user_created
          ON library_files(user_id, created_at DESC);
      `);
    })().catch((err) => {
      globalForDb.__aiChatPgSchemaReady = null;
      throw err;
    });
  }
  await globalForDb.__aiChatPgSchemaReady;
}

async function getReadyPgPool(): Promise<Pool> {
  const pool = getPgPool();
  await ensurePgSchema(pool);
  return pool;
}

function isUndefinedTableError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as { code?: unknown }).code === "42P01",
  );
}

async function runPgQuery<T>(fn: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = getPgPool();
  try {
    return await fn(pool);
  } catch (err) {
    if (isUndefinedTableError(err)) {
      await ensurePgSchema(pool);
      return await fn(pool);
    }
    throw err;
  }
}

function getSqliteDbPath(): string {
  const configured = process.env.AI_CHAT_DB_PATH?.trim();
  if (configured) return configured;
  return path.join(process.cwd(), "data", "ai-chat.db");
}

function initSqliteSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      model TEXT,
      messages_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
      ON conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      api_config_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS library_files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      r2_key TEXT NOT NULL,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_library_files_user_created
      ON library_files(user_id, created_at DESC);
  `);
}

async function getSqliteDb(): Promise<DatabaseSync> {
  const dbPath = getSqliteDbPath();
  if (
    globalForDb.__aiChatSqliteDb &&
    globalForDb.__aiChatSqliteDbPath === dbPath
  ) {
    return globalForDb.__aiChatSqliteDb;
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqliteModule = await import("node:sqlite");
  const db = new sqliteModule.DatabaseSync(dbPath);
  initSqliteSchema(db);

  globalForDb.__aiChatSqliteDb = db;
  globalForDb.__aiChatSqliteDbPath = dbPath;
  return db;
}

function mapUserRow(row: Record<string, unknown>): AuthUser {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    createdAt: Number(row.created_at),
  };
}

function mapConversationRow(row: Record<string, unknown>): Conversation {
  let messages: ChatMessage[] = [];
  try {
    const parsed = JSON.parse(String(row.messages_json));
    if (Array.isArray(parsed)) {
      messages = parsed as ChatMessage[];
    }
  } catch {
    messages = [];
  }
  return {
    id: String(row.id),
    title: String(row.title),
    pinned: row.pinned === true || Number(row.pinned) === 1,
    model: row.model ? String(row.model) : undefined,
    messages,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        "SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1",
        [email],
      ),
    );
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      password_hash: String(row.password_hash),
      created_at: Number(row.created_at),
    };
  }

  const db = await getSqliteDb();
  const row = db
    .prepare(
      "SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?",
    )
    .get(email);
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    password_hash: String(row.password_hash),
    created_at: Number(row.created_at),
  };
}

export async function createUser(input: {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}): Promise<AuthUser> {
  const now = Date.now();
  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query(
      "INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)",
      [input.id, input.email, input.name, input.passwordHash, now],
    );
    return {
      id: input.id,
      email: input.email,
      name: input.name,
      createdAt: now,
    };
  }

  const db = await getSqliteDb();
  db.prepare(
    "INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(input.id, input.email, input.name, input.passwordHash, now);

  return {
    id: input.id,
    email: input.email,
    name: input.name,
    createdAt: now,
  };
}

export async function pruneExpiredSessions(): Promise<void> {
  const now = Date.now();
  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query("DELETE FROM sessions WHERE expires_at <= $1", [now]);
    return;
  }

  const db = await getSqliteDb();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
}

export async function createSession(input: {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}): Promise<void> {
  const now = Date.now();

  if (isPostgresConfigured()) {
    await runPgQuery((pool) =>
      pool.query(
        "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)",
        [input.tokenHash, input.userId, input.expiresAt, now],
      ),
    );
  } else {
    const db = await getSqliteDb();
    db.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    ).run(input.tokenHash, input.userId, input.expiresAt, now);
  }

  if (Math.random() < 0.05) {
    void pruneExpiredSessions().catch(() => {});
  }
}

export async function getUserBySessionTokenHash(
  tokenHash: string,
): Promise<AuthUser | null> {
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        `SELECT u.id, u.email, u.name, u.created_at, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1`,
        [tokenHash],
      ),
    );
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    if (Number(row.expires_at) <= Date.now()) {
      await deleteSessionByTokenHash(tokenHash);
      return null;
    }
    return mapUserRow(row);
  }

  const db = await getSqliteDb();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash);

  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    await deleteSessionByTokenHash(tokenHash);
    return null;
  }
  return mapUserRow(row);
}

export async function deleteSessionByTokenHash(
  tokenHash: string,
): Promise<void> {
  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
    return;
  }

  const db = await getSqliteDb();
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export async function listUserConversations(
  userId: string,
): Promise<Conversation[]> {
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        `SELECT id, title, pinned, model, messages_json, created_at, updated_at
         FROM conversations
         WHERE user_id = $1
         ORDER BY updated_at DESC`,
        [userId],
      ),
    );
    return rows.map((row) =>
      mapConversationRow(row as Record<string, unknown>),
    );
  }

  const db = await getSqliteDb();
  const rows = db
    .prepare(
      `SELECT id, title, pinned, model, messages_json, created_at, updated_at
       FROM conversations
       WHERE user_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(userId);
  return rows.map(mapConversationRow);
}

export interface ConversationDeltaPatch {
  title?: string;
  pinned?: boolean;
  model?: string;
  updatedAt?: number;
  truncateFromIndex?: number;
  appendMessages?: ChatMessage[];
  updateMessage?: ChatMessage;
}

export async function getUserConversation(
  userId: string,
  conversationId: string,
): Promise<Conversation | null> {
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        `SELECT id, title, pinned, model, messages_json, created_at, updated_at
         FROM conversations
         WHERE id = $1 AND user_id = $2
         LIMIT 1`,
        [conversationId, userId],
      ),
    );
    if (rows.length === 0) return null;
    return mapConversationRow(rows[0] as Record<string, unknown>);
  }

  const db = await getSqliteDb();
  const row = db
    .prepare(
      `SELECT id, title, pinned, model, messages_json, created_at, updated_at
       FROM conversations
       WHERE id = ? AND user_id = ?
       LIMIT 1`,
    )
    .get(conversationId, userId);
  if (!row) return null;
  return mapConversationRow(row as Record<string, unknown>);
}

export async function patchUserConversation(
  userId: string,
  conversationId: string,
  patch: ConversationDeltaPatch,
): Promise<boolean> {
  const existing = await getUserConversation(userId, conversationId);
  if (!existing) return false;

  let messages = Array.isArray(existing.messages) ? [...existing.messages] : [];

  if (
    typeof patch.truncateFromIndex === "number" &&
    Number.isFinite(patch.truncateFromIndex) &&
    patch.truncateFromIndex >= 0
  ) {
    messages = messages.slice(0, Math.floor(patch.truncateFromIndex));
  }

  if (Array.isArray(patch.appendMessages)) {
    for (const msg of patch.appendMessages) {
      if (!msg || typeof msg.id !== "string" || !msg.role) continue;
      const existingIdx = messages.findIndex((m) => m.id === msg.id);
      if (existingIdx !== -1) {
        messages[existingIdx] = msg;
      } else {
        messages.push(msg);
      }
    }
  }

  if (
    patch.updateMessage &&
    typeof patch.updateMessage.id === "string" &&
    patch.updateMessage.role
  ) {
    const existingIdx = messages.findIndex(
      (m) => m.id === patch.updateMessage!.id,
    );
    if (existingIdx !== -1) {
      messages[existingIdx] = patch.updateMessage;
    } else {
      messages.push(patch.updateMessage);
    }
  }

  const updated: Conversation = {
    ...existing,
    title: typeof patch.title === "string" ? patch.title : existing.title,
    pinned:
      typeof patch.pinned === "boolean" ? patch.pinned : Boolean(existing.pinned),
    model: typeof patch.model === "string" ? patch.model : existing.model,
    updatedAt:
      typeof patch.updatedAt === "number" && Number.isFinite(patch.updatedAt)
        ? patch.updatedAt
        : Date.now(),
    messages,
  };

  await upsertUserConversation(userId, updated);
  return true;
}

export async function upsertUserConversation(
  userId: string,
  conv: Conversation,
): Promise<void> {
  const now = Date.now();
  const messagesJson = JSON.stringify(
    Array.isArray(conv.messages) ? conv.messages : [],
  );
  const title = conv.title || "Cuộc trò chuyện mới";
  const createdAt = typeof conv.createdAt === "number" ? conv.createdAt : now;
  const updatedAt = typeof conv.updatedAt === "number" ? conv.updatedAt : now;

  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query(
      `INSERT INTO conversations (id, user_id, title, pinned, model, messages_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT(id, user_id) DO UPDATE SET
         title = EXCLUDED.title,
         pinned = EXCLUDED.pinned,
         model = EXCLUDED.model,
         messages_json = EXCLUDED.messages_json,
         updated_at = EXCLUDED.updated_at`,
      [
        conv.id,
        userId,
        title,
        Boolean(conv.pinned),
        conv.model ?? null,
        messagesJson,
        createdAt,
        updatedAt,
      ],
    );
    return;
  }

  const db = await getSqliteDb();
  db.prepare(
    `INSERT INTO conversations (id, user_id, title, pinned, model, messages_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id, user_id) DO UPDATE SET
       title = excluded.title,
       pinned = excluded.pinned,
       model = excluded.model,
       messages_json = excluded.messages_json,
       updated_at = excluded.updated_at`,
  ).run(
    conv.id,
    userId,
    title,
    conv.pinned ? 1 : 0,
    conv.model ?? null,
    messagesJson,
    createdAt,
    updatedAt,
  );
}

export async function upsertUserConversationsBulk(
  userId: string,
  conversations: Conversation[],
): Promise<void> {
  const valid = conversations.filter(
    (conv) => conv && typeof conv.id === "string" && Array.isArray(conv.messages),
  );
  if (valid.length === 0) return;

  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const now = Date.now();
      for (const conv of valid) {
        await client.query(
          `INSERT INTO conversations (id, user_id, title, pinned, model, messages_json, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT(id, user_id) DO UPDATE SET
             title = EXCLUDED.title,
             pinned = EXCLUDED.pinned,
             model = EXCLUDED.model,
             messages_json = EXCLUDED.messages_json,
             updated_at = EXCLUDED.updated_at`,
          [
            conv.id,
            userId,
            conv.title || "Cuộc trò chuyện mới",
            Boolean(conv.pinned),
            conv.model ?? null,
            JSON.stringify(conv.messages),
            typeof conv.createdAt === "number" ? conv.createdAt : now,
            typeof conv.updatedAt === "number" ? conv.updatedAt : now,
          ],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    return;
  }

  const db = await getSqliteDb();
  db.exec("BEGIN");
  try {
    const now = Date.now();
    const stmt = db.prepare(
      `INSERT INTO conversations (id, user_id, title, pinned, model, messages_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id, user_id) DO UPDATE SET
         title = excluded.title,
         pinned = excluded.pinned,
         model = excluded.model,
         messages_json = excluded.messages_json,
         updated_at = excluded.updated_at`,
    );
    for (const conv of valid) {
      stmt.run(
        conv.id,
        userId,
        conv.title || "Cuộc trò chuyện mới",
        conv.pinned ? 1 : 0,
        conv.model ?? null,
        JSON.stringify(conv.messages),
        typeof conv.createdAt === "number" ? conv.createdAt : now,
        typeof conv.updatedAt === "number" ? conv.updatedAt : now,
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export async function deleteUserConversation(
  userId: string,
  conversationId: string,
): Promise<void> {
  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query(
      "DELETE FROM conversations WHERE id = $1 AND user_id = $2",
      [conversationId, userId],
    );
    return;
  }

  const db = await getSqliteDb();
  db.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").run(
    conversationId,
    userId,
  );
}

export async function clearUserConversations(userId: string): Promise<void> {
  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query("DELETE FROM conversations WHERE user_id = $1", [userId]);
    return;
  }

  const db = await getSqliteDb();
  db.prepare("DELETE FROM conversations WHERE user_id = ?").run(userId);
}

export async function getUserApiConfig(
  userId: string,
): Promise<ApiConfig | null> {
  let rawJson: string | null = null;

  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        "SELECT api_config_json FROM user_settings WHERE user_id = $1",
        [userId],
      ),
    );
    const row = rows[0] as Record<string, unknown> | undefined;
    rawJson = row ? String(row.api_config_json) : null;
  } else {
    const db = await getSqliteDb();
    const row = db
      .prepare("SELECT api_config_json FROM user_settings WHERE user_id = ?")
      .get(userId);
    rawJson = row ? String(row.api_config_json) : null;
  }

  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && typeof parsed === "object") {
      return parsed as ApiConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getBootstrapBySessionTokenHash(
  tokenHash: string,
): Promise<{
  user: AuthUser | null;
  apiConfig: ApiConfig | null;
  conversations: Conversation[];
}> {
  if (isPostgresConfigured()) {
    const sessionRes = await runPgQuery((pool) =>
      pool.query(
        `SELECT u.id, u.email, u.name, u.created_at, s.expires_at, us.api_config_json
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN user_settings us ON us.user_id = u.id
         WHERE s.token_hash = $1`,
        [tokenHash],
      ),
    );
    const row = sessionRes.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      return { user: null, apiConfig: null, conversations: [] };
    }
    if (Number(row.expires_at) <= Date.now()) {
      void deleteSessionByTokenHash(tokenHash).catch(() => {});
      return { user: null, apiConfig: null, conversations: [] };
    }

    const user = mapUserRow(row);
    let apiConfig: ApiConfig | null = null;
    if (row.api_config_json) {
      try {
        const parsed = JSON.parse(String(row.api_config_json));
        if (parsed && typeof parsed === "object") {
          apiConfig = parsed as ApiConfig;
        }
      } catch {
        apiConfig = null;
      }
    }

    const convRes = await runPgQuery((pool) =>
      pool.query(
        `SELECT id, title, pinned, model, messages_json, created_at, updated_at
         FROM conversations
         WHERE user_id = $1
         ORDER BY updated_at DESC`,
        [user.id],
      ),
    );
    const conversations = convRes.rows.map((r) =>
      mapConversationRow(r as Record<string, unknown>),
    );

    return { user, apiConfig, conversations };
  }

  const user = await getUserBySessionTokenHash(tokenHash);
  if (!user) {
    return { user: null, apiConfig: null, conversations: [] };
  }
  const [conversations, apiConfig] = await Promise.all([
    listUserConversations(user.id),
    getUserApiConfig(user.id),
  ]);
  return { user, apiConfig, conversations };
}

export async function saveUserApiConfig(
  userId: string,
  apiConfig: ApiConfig,
): Promise<void> {
  const now = Date.now();
  const json = JSON.stringify(apiConfig);

  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query(
      `INSERT INTO user_settings (user_id, api_config_json, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT(user_id) DO UPDATE SET
         api_config_json = EXCLUDED.api_config_json,
         updated_at = EXCLUDED.updated_at`,
      [userId, json, now],
    );
    return;
  }

  const db = await getSqliteDb();
  db.prepare(
    `INSERT INTO user_settings (user_id, api_config_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       api_config_json = excluded.api_config_json,
       updated_at = excluded.updated_at`,
  ).run(userId, json, now);
}

export interface LibraryFileRecord extends StoredLibraryFile {
  r2Key: string;
}

function mapLibraryFileRow(row: Record<string, unknown>): LibraryFileRecord {
  return {
    id: String(row.id),
    r2Key: String(row.r2_key),
    name: String(row.name),
    mimeType: String(row.mime_type || "application/octet-stream"),
    size: Number(row.size),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
  };
}

export async function listUserLibraryFiles(
  userId: string,
): Promise<LibraryFileRecord[]> {
  const now = Date.now();
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        `SELECT id, r2_key, name, mime_type, size, created_at, expires_at
         FROM library_files
         WHERE user_id = $1 AND expires_at > $2
         ORDER BY created_at DESC`,
        [userId, now],
      ),
    );
    return rows.map((r) => mapLibraryFileRow(r as Record<string, unknown>));
  }

  const db = await getSqliteDb();
  const rows = db
    .prepare(
      `SELECT id, r2_key, name, mime_type, size, created_at, expires_at
       FROM library_files
       WHERE user_id = ? AND expires_at > ?
       ORDER BY created_at DESC`,
    )
    .all(userId, now);
  return rows.map((r) => mapLibraryFileRow(r as Record<string, unknown>));
}

export async function getUserLibraryFile(
  userId: string,
  fileId: string,
): Promise<LibraryFileRecord | null> {
  const now = Date.now();
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        `SELECT id, r2_key, name, mime_type, size, created_at, expires_at
         FROM library_files
         WHERE id = $1 AND user_id = $2 AND expires_at > $3
         LIMIT 1`,
        [fileId, userId, now],
      ),
    );
    if (rows.length === 0) return null;
    return mapLibraryFileRow(rows[0] as Record<string, unknown>);
  }

  const db = await getSqliteDb();
  const row = db
    .prepare(
      `SELECT id, r2_key, name, mime_type, size, created_at, expires_at
       FROM library_files
       WHERE id = ? AND user_id = ? AND expires_at > ?
       LIMIT 1`,
    )
    .get(fileId, userId, now);
  if (!row) return null;
  return mapLibraryFileRow(row as Record<string, unknown>);
}

export async function createUserLibraryFile(
  userId: string,
  file: LibraryFileRecord,
): Promise<void> {
  if (isPostgresConfigured()) {
    const pool = await getReadyPgPool();
    await pool.query(
      `INSERT INTO library_files (id, user_id, r2_key, name, mime_type, size, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT(id) DO UPDATE SET
         r2_key = EXCLUDED.r2_key,
         name = EXCLUDED.name,
         mime_type = EXCLUDED.mime_type,
         size = EXCLUDED.size,
         created_at = EXCLUDED.created_at,
         expires_at = EXCLUDED.expires_at`,
      [
        file.id,
        userId,
        file.r2Key,
        file.name,
        file.mimeType,
        file.size,
        file.createdAt,
        file.expiresAt,
      ],
    );
    return;
  }

  const db = await getSqliteDb();
  db.prepare(
    `INSERT INTO library_files (id, user_id, r2_key, name, mime_type, size, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       r2_key = excluded.r2_key,
       name = excluded.name,
       mime_type = excluded.mime_type,
       size = excluded.size,
       created_at = excluded.created_at,
       expires_at = excluded.expires_at`,
  ).run(
    file.id,
    userId,
    file.r2Key,
    file.name,
    file.mimeType,
    file.size,
    file.createdAt,
    file.expiresAt,
  );
}

export async function deleteUserLibraryFile(
  userId: string,
  fileId: string,
): Promise<LibraryFileRecord | null> {
  if (isPostgresConfigured()) {
    const { rows } = await runPgQuery((pool) =>
      pool.query(
        `DELETE FROM library_files
         WHERE id = $1 AND user_id = $2
         RETURNING id, r2_key, name, mime_type, size, created_at, expires_at`,
        [fileId, userId],
      ),
    );
    if (rows.length === 0) return null;
    return mapLibraryFileRow(rows[0] as Record<string, unknown>);
  }

  const db = await getSqliteDb();
  const row = db
    .prepare(
      `SELECT id, r2_key, name, mime_type, size, created_at, expires_at
       FROM library_files
       WHERE id = ? AND user_id = ?
       LIMIT 1`,
    )
    .get(fileId, userId);
  if (!row) return null;
  db.prepare("DELETE FROM library_files WHERE id = ? AND user_id = ?").run(
    fileId,
    userId,
  );
  return mapLibraryFileRow(row as Record<string, unknown>);
}
