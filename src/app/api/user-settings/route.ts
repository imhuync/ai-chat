import { NextResponse, connection } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getUserApiConfig, saveUserApiConfig } from "@/lib/server-db";
import type { ApiConfig } from "@/types/chat";

export async function GET() {
  await connection();
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  const apiConfig = await getUserApiConfig(user.id);
  return NextResponse.json(
    { apiConfig },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }

  let body: { apiConfig?: unknown };
  try {
    body = (await req.json()) as { apiConfig?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu không hợp lệ." },
      { status: 400 },
    );
  }

  if (!body.apiConfig || typeof body.apiConfig !== "object") {
    return NextResponse.json(
      { error: "Thiếu dữ liệu cấu hình API." },
      { status: 400 },
    );
  }

  const raw = body.apiConfig as Partial<ApiConfig>;
  const sanitized: ApiConfig = {
    mode: raw.mode === "server" ? "server" : "custom",
    providerId:
      typeof raw.providerId === "string" ? raw.providerId : "deploy-portal",
    baseUrl: typeof raw.baseUrl === "string" ? raw.baseUrl : "",
    apiKey: typeof raw.apiKey === "string" ? raw.apiKey : "",
    model: typeof raw.model === "string" ? raw.model : "",
    systemPrompt: typeof raw.systemPrompt === "string" ? raw.systemPrompt : "",
    temperature:
      typeof raw.temperature === "number" && Number.isFinite(raw.temperature)
        ? Math.min(2, Math.max(0, raw.temperature))
        : 0.7,
    maxTokens:
      typeof raw.maxTokens === "number" &&
      Number.isFinite(raw.maxTokens) &&
      raw.maxTokens > 0
        ? Math.round(raw.maxTokens)
        : undefined,
    reasoningEffort:
      raw.reasoningEffort === "none" ||
      raw.reasoningEffort === "low" ||
      raw.reasoningEffort === "medium" ||
      raw.reasoningEffort === "high" ||
      raw.reasoningEffort === "default"
        ? raw.reasoningEffort
        : undefined,
    customHeaders: Array.isArray(raw.customHeaders)
      ? raw.customHeaders
          .filter(
            (h): h is { key: string; value: string } =>
              Boolean(h) &&
              typeof h.key === "string" &&
              typeof h.value === "string",
          )
          .map((h) => ({ key: h.key.trim(), value: h.value.trim() }))
          .filter((h) => h.key.length > 0)
      : [],
  };

  await saveUserApiConfig(user.id, sanitized);
  return NextResponse.json({ ok: true });
}
