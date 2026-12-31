import type { CustomHeaderEntry, ServerConfigInfo } from "@/types/chat";
import {
  buildUpstreamHeaders,
  extractHost,
  normalizeBaseUrl,
  validateExternalUrl,
} from "@/lib/api-utils";

export interface IncomingApiConfig {
  mode?: "server" | "custom";
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  customHeaders?: CustomHeaderEntry[];
}

export function getEnvServerConfig(): {
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  providerName: string;
} {
  const baseUrl = normalizeBaseUrl(
    process.env.EXTERNAL_API_BASE_URL || process.env.OPENAI_API_BASE_URL || "",
  );
  const apiKey = (
    process.env.EXTERNAL_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ""
  ).trim();
  const defaultModel = (
    process.env.EXTERNAL_DEFAULT_MODEL ||
    process.env.OPENAI_DEFAULT_MODEL ||
    ""
  ).trim();
  const providerName = (
    process.env.EXTERNAL_PROVIDER_NAME || "Deploy Portal"
  ).trim();

  return { baseUrl, apiKey, defaultModel, providerName };
}

export function getPublicServerConfigInfo(): ServerConfigInfo {
  const env = getEnvServerConfig();
  return {
    hasServerApiKey: Boolean(env.apiKey),
    hasServerBaseUrl: Boolean(env.baseUrl),
    defaultModel: env.defaultModel,
    providerName: env.providerName || "Deploy Portal",
    baseUrlHost: env.baseUrl ? extractHost(env.baseUrl) : null,
  };
}

export function resolveUpstreamCredentials(incoming?: IncomingApiConfig):
  | {
      ok: true;
      baseUrl: string;
      headers: Record<string, string>;
      defaultModel: string;
    }
  | { ok: false; status: number; error: string } {
  const env = getEnvServerConfig();
  const useCustom = incoming?.mode === "custom";

  const baseUrl = useCustom
    ? normalizeBaseUrl(incoming?.baseUrl || "")
    : env.baseUrl;

  const apiKey = useCustom ? (incoming?.apiKey || "").trim() : env.apiKey;
  const customHeaders = useCustom ? incoming?.customHeaders : undefined;

  if (!baseUrl) {
    return {
      ok: false,
      status: 400,
      error: useCustom
        ? "Chưa cấu hình Base URL. Vui lòng mở Cài đặt API và nhập địa chỉ Deploy Portal hoặc nhà cung cấp của bạn."
        : "Máy chủ chưa cấu hình EXTERNAL_API_BASE_URL trong tệp .env.local. Bạn có thể chuyển sang chế độ API tùy chỉnh trong Cài đặt API.",
    };
  }

  const check = validateExternalUrl(baseUrl);
  if (!check.valid) {
    return {
      ok: false,
      status: 400,
      error: check.error || "Base URL không hợp lệ.",
    };
  }

  return {
    ok: true,
    baseUrl,
    headers: buildUpstreamHeaders(apiKey, customHeaders),
    defaultModel: env.defaultModel,
  };
}

export function extractUpstreamErrorMessage(
  rawText: string,
  status: number,
): { message: string; details?: string } {
  let detail = "";
  try {
    const parsed = JSON.parse(rawText);
    if (typeof parsed?.error?.message === "string") {
      detail = parsed.error.message;
    } else if (typeof parsed?.error === "string") {
      detail = parsed.error;
    } else if (typeof parsed?.message === "string") {
      detail = parsed.message;
    } else if (typeof parsed?.detail === "string") {
      detail = parsed.detail;
    }
  } catch {
    detail = rawText.trim().slice(0, 280);
  }

  if (status === 401) {
    return {
      message:
        "Xác thực thất bại (401). Vui lòng kiểm tra lại API Key hoặc header xác thực.",
      details: detail || undefined,
    };
  }
  if (status === 403) {
    return {
      message:
        "Không có quyền truy cập (403). API Key của bạn có thể chưa được cấp quyền cho mô hình hoặc endpoint này.",
      details: detail || undefined,
    };
  }
  if (status === 404) {
    return {
      message:
        "Không tìm thấy endpoint hoặc mô hình (404). Kiểm tra lại Base URL (thường kết thúc bằng /v1) và tên Model ID.",
      details: detail || undefined,
    };
  }
  if (status === 429) {
    return {
      message:
        "Vượt quá giới hạn yêu cầu (429). Vui lòng đợi một lát rồi thử lại.",
      details: detail || undefined,
    };
  }
  if (status >= 500) {
    return {
      message: `API bên ngoài gặp lỗi máy chủ (${status}).`,
      details: detail || undefined,
    };
  }

  return {
    message: detail
      ? `Lỗi từ API (${status}): ${detail}`
      : `Yêu cầu tới API bên ngoài thất bại (HTTP ${status}).`,
    details: detail || undefined,
  };
}
