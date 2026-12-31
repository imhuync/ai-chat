import { NextResponse } from "next/server";
import { resolveModelsEndpoint } from "@/lib/api-utils";
import {
  extractUpstreamErrorMessage,
  resolveUpstreamCredentials,
  type IncomingApiConfig,
} from "@/lib/server-config";
import type { TestConnectionResult } from "@/types/chat";

export async function POST(req: Request) {
  let body: { apiConfig?: IncomingApiConfig } = {};
  try {
    body = (await req.json()) as { apiConfig?: IncomingApiConfig };
  } catch {
    body = {};
  }

  const creds = resolveUpstreamCredentials(body.apiConfig);
  if (!creds.ok) {
    const result: TestConnectionResult = {
      ok: false,
      latencyMs: 0,
      status: creds.status,
      error: creds.error,
      endpoint: "",
    };
    return NextResponse.json(result, { status: 200 });
  }

  const endpoint = resolveModelsEndpoint(creds.baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const startedAt = Date.now();

  try {
    const res = await fetch(endpoint, {
      method: "GET",
      headers: creds.headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!res.ok) {
      const rawErr = await res.text().catch(() => "");
      const { message } = extractUpstreamErrorMessage(rawErr, res.status);
      const result: TestConnectionResult = {
        ok: false,
        latencyMs,
        status: res.status,
        error: message,
        endpoint,
      };
      return NextResponse.json(result, { status: 200 });
    }

    let sampleModels: string[] = [];
    let modelsCount = 0;
    try {
      const json = (await res.json()) as Record<string, unknown>;
      const list = Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.models)
          ? json.models
          : [];
      modelsCount = list.length;
      sampleModels = list
        .slice(0, 5)
        .map((item) => {
          if (typeof item === "string") return item;
          if (item && typeof item === "object") {
            const o = item as Record<string, unknown>;
            return typeof o.id === "string"
              ? o.id
              : typeof o.name === "string"
                ? o.name
                : "";
          }
          return "";
        })
        .filter(Boolean);
    } catch {
      // Endpoint returned 200 without JSON models list
    }

    const result: TestConnectionResult = {
      ok: true,
      latencyMs,
      modelsCount,
      sampleModels,
      endpoint,
    };
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const result: TestConnectionResult = {
      ok: false,
      latencyMs,
      error: isTimeout
        ? "Hết thời gian chờ (10 giây) khi kiểm tra kết nối tới Deploy Portal."
        : `Không thể kết nối tới ${endpoint}. Hãy kiểm tra lại địa chỉ mạng hoặc chứng chỉ SSL.`,
      endpoint,
    };
    return NextResponse.json(result, { status: 200 });
  } finally {
    clearTimeout(timeout);
  }
}
