import { NextResponse } from "next/server";
import { resolveModelsEndpoint } from "@/lib/api-utils";
import {
  extractUpstreamErrorMessage,
  resolveUpstreamCredentials,
  type IncomingApiConfig,
} from "@/lib/server-config";
import type { ModelInfo } from "@/types/chat";

function parseModelsPayload(payload: unknown): ModelInfo[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;

  const rawList = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : Array.isArray(payload)
        ? (payload as unknown[])
        : [];

  const seen = new Set<string>();
  const models: ModelInfo[] = [];

  for (const item of rawList) {
    if (typeof item === "string") {
      const id = item.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        models.push({ id });
      }
      continue;
    }
    if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const rawId =
        typeof obj.id === "string"
          ? obj.id
          : typeof obj.name === "string"
            ? obj.name
            : "";
      const id = rawId.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        const topProvider =
          obj.top_provider && typeof obj.top_provider === "object"
            ? (obj.top_provider as Record<string, unknown>)
            : undefined;
        const rawCtx =
          obj.context_length ??
          obj.context_window ??
          obj.max_model_len ??
          topProvider?.context_length;
        const contextLength =
          typeof rawCtx === "number" && Number.isFinite(rawCtx) && rawCtx > 0
            ? Math.round(rawCtx)
            : undefined;
        models.push({
          id,
          ownedBy:
            typeof obj.owned_by === "string"
              ? obj.owned_by
              : typeof obj.provider === "string"
                ? obj.provider
                : undefined,
          contextLength,
        });
      }
    }
  }

  return models.sort((a, b) => a.id.localeCompare(b.id));
}

export async function POST(req: Request) {
  let body: { apiConfig?: IncomingApiConfig } = {};
  try {
    body = (await req.json()) as { apiConfig?: IncomingApiConfig };
  } catch {
    body = {};
  }

  const creds = resolveUpstreamCredentials(body.apiConfig);
  if (!creds.ok) {
    return NextResponse.json({ error: creds.error }, { status: creds.status });
  }

  const endpoint = resolveModelsEndpoint(creds.baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(endpoint, {
      method: "GET",
      headers: creds.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      const rawErr = await res.text().catch(() => "");
      const { message, details } = extractUpstreamErrorMessage(
        rawErr,
        res.status,
      );
      return NextResponse.json(
        { error: message, status: res.status, details, endpoint },
        { status: res.status },
      );
    }

    const json = await res.json();
    const models = parseModelsPayload(json);
    return NextResponse.json({ models, endpoint });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json(
        {
          error: "Hết thời gian chờ (10 giây) khi tải danh sách model.",
          endpoint,
        },
        { status: 504 },
      );
    }
    return NextResponse.json(
      {
        error:
          "Không thể kết nối tới endpoint /models. Kiểm tra lại Base URL hoặc CORS/mạng nội bộ.",
        details: err instanceof Error ? err.message : String(err),
        endpoint,
      },
      { status: 502 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
