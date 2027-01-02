export type ThemeMode = "light" | "dark" | "system";
export type ReasoningEffort = "default" | "none" | "low" | "medium" | "high";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

export interface MessageAttachment {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "text" | "document" | "audio";
  dataUrl?: string;
  textContent?: string;
  audioFormat?: "mp3" | "wav";
  summary?: string;
  truncated?: boolean;
  size: number;
}

export interface ChatTaskStep {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "done" | "failed";
  detail?: string;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  reasoning?: string;
  tasks?: ChatTaskStep[];
  attachments?: MessageAttachment[];
  model?: string;
  createdAt: number;
  error?: string;
  latencyMs?: number;
}

export interface Conversation {
  id: string;
  title: string;
  pinned?: boolean;
  model?: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface CustomHeaderEntry {
  key: string;
  value: string;
}

export interface ApiConfig {
  mode: "server" | "custom";
  providerId: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort;
  customHeaders: CustomHeaderEntry[];
}

export interface ServerConfigInfo {
  hasServerApiKey: boolean;
  hasServerBaseUrl: boolean;
  defaultModel: string;
  providerName: string;
  baseUrlHost: string | null;
}

export interface InitialBootstrapData {
  serverConfig: ServerConfigInfo;
  user: AuthUser | null;
  conversations: Conversation[];
  apiConfig: ApiConfig | null;
}

export interface ModelInfo {
  id: string;
  ownedBy?: string;
  contextLength?: number;
}

export interface TestConnectionResult {
  ok: boolean;
  latencyMs: number;
  modelsCount?: number;
  sampleModels?: string[];
  status?: number;
  error?: string;
  endpoint: string;
}

export interface StoredLibraryFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  expiresAt: number;
}
