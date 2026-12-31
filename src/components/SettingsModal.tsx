"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import type {
  ApiConfig,
  ModelInfo,
  ServerConfigInfo,
  TestConnectionResult,
} from "@/types/chat";
import { PROVIDER_PRESETS } from "@/lib/presets";
import { resolveChatEndpoint } from "@/lib/api-utils";

export function SettingsModal({
  open,
  onClose,
  apiConfig,
  serverConfig,
  fetchedModels,
  onSave,
  onModelsFetched,
  onExportAll,
  onClearAll,
  conversationsCount,
}: {
  open: boolean;
  onClose: () => void;
  apiConfig: ApiConfig;
  serverConfig: ServerConfigInfo;
  fetchedModels: ModelInfo[];
  onSave: (next: ApiConfig) => void;
  onModelsFetched: (models: ModelInfo[]) => void;
  onExportAll: () => void;
  onClearAll: () => void;
  conversationsCount: number;
}) {
  if (!open) return null;

  return (
    <SettingsModalInner
      onClose={onClose}
      apiConfig={apiConfig}
      serverConfig={serverConfig}
      fetchedModels={fetchedModels}
      onSave={onSave}
      onModelsFetched={onModelsFetched}
      onExportAll={onExportAll}
      onClearAll={onClearAll}
      conversationsCount={conversationsCount}
    />
  );
}

function SettingsModalInner({
  onClose,
  apiConfig,
  serverConfig,
  fetchedModels,
  onSave,
  onModelsFetched,
  onExportAll,
  onClearAll,
  conversationsCount,
}: {
  onClose: () => void;
  apiConfig: ApiConfig;
  serverConfig: ServerConfigInfo;
  fetchedModels: ModelInfo[];
  onSave: (next: ApiConfig) => void;
  onModelsFetched: (models: ModelInfo[]) => void;
  onExportAll: () => void;
  onClearAll: () => void;
  conversationsCount: number;
}) {
  const [draft, setDraft] = useState<ApiConfig>(apiConfig);
  const [showKey, setShowKey] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(
    null,
  );
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsNotice, setModelsNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const isCustom = draft.mode === "custom";
  const resolvedPreview = isCustom
    ? resolveChatEndpoint(draft.baseUrl)
    : serverConfig.baseUrlHost
      ? `https://${serverConfig.baseUrlHost}/.../chat/completions`
      : "";

  const handleSelectPreset = (presetId: string) => {
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setTestResult(null);
    setModelsNotice(null);
    setDraft((prev) => ({
      ...prev,
      mode: "custom",
      providerId: preset.id,
      baseUrl: preset.baseUrl || prev.baseUrl,
      model: preset.defaultModel || prev.model,
    }));
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiConfig: draft }),
      });
      const data = (await res.json()) as TestConnectionResult;
      setTestResult(data);
    } catch {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: "Không thể gọi tới proxy kiểm tra kết nối nội bộ.",
        endpoint: "",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setModelsNotice(null);
    try {
      const res = await fetch("/api/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiConfig: draft }),
      });
      const data = (await res.json()) as {
        models?: ModelInfo[];
        error?: string;
      };
      if (!res.ok) {
        setModelsNotice(data.error || "Không thể tải danh sách model.");
        return;
      }
      const list = Array.isArray(data.models) ? data.models : [];
      onModelsFetched(list);
      if (list.length > 0) {
        setModelsNotice(`Đã tải ${list.length} mô hình từ API.`);
        if (!draft.model.trim()) {
          setDraft((prev) => ({ ...prev, model: list[0].id }));
        }
      } else {
        setModelsNotice(
          "Endpoint /models trả về danh sách trống. Bạn có thể nhập thủ công Model ID.",
        );
      }
    } catch {
      setModelsNotice("Lỗi mạng khi tải danh sách model.");
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSave = () => {
    const cleanedHeaders = draft.customHeaders
      .map((h) => ({ key: h.key.trim(), value: h.value.trim() }))
      .filter((h) => h.key.length > 0);
    onSave({
      ...draft,
      baseUrl: draft.baseUrl.trim(),
      apiKey: draft.apiKey.trim(),
      model: draft.model.trim(),
      customHeaders: cleanedHeaders,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div
        className="fixed inset-0 bg-black/50 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="relative z-10 flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-popover)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div>
            <h2
              id="settings-modal-title"
              className="text-base font-semibold text-[var(--ink-primary)]"
            >
              Cài đặt kết nối API
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              Kết nối Deploy Portal hoặc bất kỳ endpoint tương thích OpenAI nào.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="chat-scroll flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* Connection Mode Toggle */}
          <div>
            <label className="mb-2 block text-xs font-medium text-[var(--ink-secondary)]">
              Chế độ kết nối
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setDraft((prev) => ({ ...prev, mode: "server" }));
                  setTestResult(null);
                }}
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                  draft.mode === "server"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                <Server
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    draft.mode === "server"
                      ? "text-[var(--accent)]"
                      : "text-[var(--ink-muted)]"
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--ink-primary)]">
                    Máy chủ (.env)
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--ink-muted)]">
                    {serverConfig.hasServerBaseUrl
                      ? serverConfig.baseUrlHost || serverConfig.providerName
                      : "Chưa thiết lập trên server"}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDraft((prev) => ({ ...prev, mode: "custom" }));
                  setTestResult(null);
                }}
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                  draft.mode === "custom"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                <RefreshCw
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    draft.mode === "custom"
                      ? "text-[var(--accent)]"
                      : "text-[var(--ink-muted)]"
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--ink-primary)]">
                    API bên ngoài (Tùy chỉnh)
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--ink-muted)]">
                    Nhập trực tiếp URL & API Key
                  </div>
                </div>
              </button>
            </div>
          </div>

          {draft.mode === "server" ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-4 text-xs leading-relaxed text-[var(--ink-secondary)]">
              {serverConfig.hasServerBaseUrl ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      Đang dùng cấu hình máy chủ ({serverConfig.providerName})
                    </span>
                  </div>
                  <p>
                    Máy chủ:{" "}
                    <code className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[11px]">
                      {serverConfig.baseUrlHost}
                    </code>
                  </p>
                  <p>
                    API Key:{" "}
                    <span className="font-medium">
                      {serverConfig.hasServerApiKey
                        ? "Đã cấu hình (ẩn an toàn phía server)"
                        : "Không đặt khóa"}
                    </span>
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="font-medium text-[var(--ink-primary)]">
                    Chưa có biến môi trường trên máy chủ
                  </p>
                  <p>
                    Thêm{" "}
                    <code className="rounded bg-[var(--surface-elevated)] px-1 py-0.5 font-mono text-[11px]">
                      EXTERNAL_API_BASE_URL
                    </code>{" "}
                    và{" "}
                    <code className="rounded bg-[var(--surface-elevated)] px-1 py-0.5 font-mono text-[11px]">
                      EXTERNAL_API_KEY
                    </code>{" "}
                    vào tệp <code className="font-mono">.env.local</code>, hoặc
                    chuyển sang tab <strong>API bên ngoài (Tùy chỉnh)</strong>.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Provider presets */}
              <div>
                <label className="mb-2 block text-xs font-medium text-[var(--ink-secondary)]">
                  Chọn nhanh nhà cung cấp
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PROVIDER_PRESETS.map((preset) => {
                    const selected = draft.providerId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                            : "border-[var(--border-subtle)] bg-[var(--surface-main)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        {preset.shortName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Base URL */}
              <div>
                <label
                  htmlFor="settings-base-url"
                  className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Base URL
                </label>
                <input
                  id="settings-base-url"
                  type="url"
                  value={draft.baseUrl}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, baseUrl: e.target.value }));
                    setTestResult(null);
                  }}
                  placeholder={
                    PROVIDER_PRESETS.find((p) => p.id === draft.providerId)
                      ?.baseUrlPlaceholder || "https://portal.domain.com/v1"
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3.5 py-2.5 font-mono text-xs text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                {resolvedPreview && (
                  <p className="mt-1.5 truncate text-[11px] text-[var(--ink-muted)]">
                    Endpoint gọi:{" "}
                    <code className="font-mono text-[var(--ink-secondary)]">
                      POST {resolvedPreview}
                    </code>
                  </p>
                )}
              </div>

              {/* API Key */}
              <div>
                <label
                  htmlFor="settings-api-key"
                  className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
                >
                  API Key
                </label>
                <div className="relative">
                  <input
                    id="settings-api-key"
                    type={showKey ? "text" : "password"}
                    value={draft.apiKey}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, apiKey: e.target.value }))
                    }
                    placeholder={
                      PROVIDER_PRESETS.find((p) => p.id === draft.providerId)
                        ?.keyPlaceholder || "sk-..."
                    }
                    autoComplete="off"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] py-2.5 pl-3.5 pr-10 font-mono text-xs text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? "Ẩn API Key" : "Hiện API Key"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    {showKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                  Khóa tùy chỉnh được lưu cục bộ trên trình duyệt của bạn và gửi
                  qua proxy nội bộ{" "}
                  <code className="font-mono">/api/chat</code> để tránh lỗi CORS.
                </p>
              </div>
            </>
          )}

          {/* Model ID */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="settings-model-id"
                className="text-xs font-medium text-[var(--ink-secondary)]"
              >
                Mô hình (Model ID)
              </label>
              <button
                type="button"
                onClick={handleFetchModels}
                disabled={loadingModels}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loadingModels ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>Tải danh sách model</span>
              </button>
            </div>
            <input
              id="settings-model-id"
              list="available-models-datalist"
              type="text"
              value={draft.model}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, model: e.target.value }))
              }
              placeholder={
                serverConfig.defaultModel || "Ví dụ: gpt-4o-mini, gemini-2.5-flash"
              }
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3.5 py-2.5 font-mono text-xs text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <datalist id="available-models-datalist">
              {fetchedModels.map((m) => (
                <option key={m.id} value={m.id} />
              ))}
            </datalist>
            {modelsNotice && (
              <p className="mt-1.5 text-[11px] text-[var(--ink-muted)]">
                {modelsNotice}
              </p>
            )}
          </div>

          {/* Test connection */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-main)] px-3.5 py-2 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
              )}
              <span>{testing ? "Đang kiểm tra…" : "Kiểm tra kết nối"}</span>
            </button>

            {testResult && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                  testResult.ok
                    ? "border-emerald-300/70 bg-emerald-50/80 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                    : "border-rose-300/70 bg-rose-50/80 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                }`}
              >
                <div className="flex items-start gap-2">
                  {testResult.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    {testResult.ok ? (
                      <>
                        <p className="font-medium">
                          Kết nối thành công ·{" "}
                          <span className="tabular-nums">
                            {testResult.latencyMs} ms
                          </span>
                          {typeof testResult.modelsCount === "number" &&
                            testResult.modelsCount > 0 &&
                            ` · ${testResult.modelsCount} mô hình`}
                        </p>
                        {testResult.sampleModels &&
                          testResult.sampleModels.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {testResult.sampleModels.map((modelId) => (
                                <span
                                  key={modelId}
                                  className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-200"
                                >
                                  {modelId}
                                </span>
                              ))}
                            </div>
                          )}
                      </>
                    ) : (
                      <p className="leading-relaxed">{testResult.error}</p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Advanced Settings */}
          <div className="overflow-hidden rounded-2xl border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
              className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)]/50"
            >
              <span>Cài đặt nâng cao</span>
              <ChevronDown
                className={`h-4 w-4 text-[var(--ink-muted)] transition-transform ${
                  advancedOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {advancedOpen && (
              <div className="space-y-4 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)]/45 p-4">
                <div>
                  <label
                    htmlFor="settings-system-prompt"
                    className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
                  >
                    System Prompt (Chỉ dẫn hệ thống)
                  </label>
                  <textarea
                    id="settings-system-prompt"
                    rows={3}
                    value={draft.systemPrompt}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        systemPrompt: e.target.value,
                      }))
                    }
                    placeholder="Ví dụ: Bạn là trợ lý kỹ thuật trả lời ngắn gọn, chính xác bằng tiếng Việt."
                    className="chat-scroll w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <label
                        htmlFor="settings-temperature"
                        className="font-medium text-[var(--ink-secondary)]"
                      >
                        Temperature
                      </label>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--ink-primary)]">
                        {draft.temperature.toFixed(1)}
                      </span>
                    </div>
                    <input
                      id="settings-temperature"
                      type="range"
                      min={0}
                      max={2}
                      step={0.1}
                      value={draft.temperature}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          temperature: parseFloat(e.target.value),
                        }))
                      }
                      className="w-full accent-[var(--accent)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-max-tokens"
                      className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
                    >
                      Max Tokens (tùy chọn)
                    </label>
                    <input
                      id="settings-max-tokens"
                      type="number"
                      min={1}
                      max={131072}
                      value={draft.maxTokens ?? ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          maxTokens: raw ? Math.max(1, parseInt(raw, 10)) : undefined,
                        }));
                      }}
                      placeholder="Mặc định của API"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3 py-1.5 text-xs tabular-nums text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                </div>

                {draft.mode === "custom" && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--ink-secondary)]">
                        HTTP Headers tùy chỉnh
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            customHeaders: [
                              ...prev.customHeaders,
                              { key: "", value: "" },
                            ],
                          }))
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Thêm header</span>
                      </button>
                    </div>
                    {draft.customHeaders.length === 0 ? (
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        Hữu ích cho Deploy Portal yêu cầu header như{" "}
                        <code className="font-mono">X-Tenant-Id</code> hoặc{" "}
                        <code className="font-mono">api-key</code>.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {draft.customHeaders.map((entry, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <input
                              type="text"
                              value={entry.key}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  customHeaders: prev.customHeaders.map(
                                    (h, i) =>
                                      i === idx
                                        ? { ...h, key: e.target.value }
                                        : h,
                                  ),
                                }))
                              }
                              placeholder="Header name"
                              className="w-[40%] rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-main)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={entry.value}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  customHeaders: prev.customHeaders.map(
                                    (h, i) =>
                                      i === idx
                                        ? { ...h, value: e.target.value }
                                        : h,
                                  ),
                                }))
                              }
                              placeholder="Value"
                              className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-main)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  customHeaders: prev.customHeaders.filter(
                                    (_, i) => i !== idx,
                                  ),
                                }))
                              }
                              aria-label="Xóa header"
                              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Data management */}
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <span className="mb-2.5 block text-xs font-medium text-[var(--ink-secondary)]">
              Quản lý lịch sử ({conversationsCount} cuộc trò chuyện)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onExportAll}
                disabled={conversationsCount === 0}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Xuất JSON</span>
              </button>

              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  disabled={conversationsCount === 0}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-300/70 bg-transparent px-3 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-45 dark:border-rose-500/30 dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa toàn bộ lịch sử</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-2.5 py-1 dark:border-rose-500/40 dark:bg-rose-500/15">
                  <span className="text-xs font-medium text-rose-800 dark:text-rose-200">
                    Xóa tất cả?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClear(false);
                    }}
                    className="cursor-pointer rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                  >
                    Xác nhận
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-200/60 dark:text-rose-200 dark:hover:bg-rose-500/20"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-xl px-4 py-2 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            Lưu cài đặt
          </button>
        </div>
      </div>
    </div>
  );
}
