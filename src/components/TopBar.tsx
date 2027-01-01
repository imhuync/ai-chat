"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Download,
  GitFork,
  Loader2,
  Menu,
  Minimize2,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import type { ModelInfo } from "@/types/chat";
import { formatShortModelName } from "@/lib/api-utils";
import {
  formatTokenCount,
  type ContextUsageSummary,
} from "@/lib/context-window";

export function TopBar({
  sidebarOpen,
  onOpenSidebarDesktop,
  onOpenSidebarMobile,
  onNewChat,
  currentModel,
  onSelectModel,
  fetchedModels,
  modelsLoading,
  modelsError,
  onRefreshModels,
  canExport,
  onExportMarkdown,
  isConfigured,
  contextUsage,
  canCompact,
  isCompacting,
  compactError,
  onCompactDirect,
  onForkAndCompact,
}: {
  sidebarOpen: boolean;
  onOpenSidebarDesktop: () => void;
  onOpenSidebarMobile: () => void;
  onNewChat: () => void;
  currentModel: string;
  onSelectModel: (model: string) => void;
  fetchedModels: ModelInfo[];
  modelsLoading: boolean;
  modelsError: string | null;
  onRefreshModels: () => void;
  canExport: boolean;
  onExportMarkdown: () => void;
  isConfigured: boolean;
  contextUsage?: ContextUsageSummary | null;
  canCompact?: boolean;
  isCompacting?: boolean;
  compactError?: string | null;
  onCompactDirect?: () => void;
  onForkAndCompact?: () => void;
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [customModelInput, setCustomModelInput] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const contextRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!contextPopoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        contextRef.current &&
        !contextRef.current.contains(e.target as Node)
      ) {
        setContextPopoverOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextPopoverOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [contextPopoverOpen]);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [popoverOpen]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return fetchedModels;
    return fetchedModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.ownedBy && m.ownedBy.toLowerCase().includes(q)),
    );
  }, [fetchedModels, modelSearch]);

  const applyCustomModel = () => {
    const trimmed = customModelInput.trim();
    if (!trimmed) return;
    onSelectModel(trimmed);
    setCustomModelInput("");
    setPopoverOpen(false);
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)]/70 bg-[var(--surface-main)] px-3 sm:px-4">
      {/* Left controls */}
      <div className="flex min-w-0 items-center gap-1.5">
        {/* Mobile drawer button */}
        <button
          type="button"
          onClick={onOpenSidebarMobile}
          aria-label="Mở menu lịch sử"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] md:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Desktop expand sidebar button when collapsed */}
        {!sidebarOpen && (
          <div className="hidden items-center gap-1 md:flex">
            <button
              type="button"
              onClick={onOpenSidebarDesktop}
              aria-label="Mở thanh bên"
              title="Mở thanh bên"
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onNewChat}
              aria-label="Cuộc trò chuyện mới"
              title="Cuộc trò chuyện mới"
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Model Selector Popover */}
        <div ref={containerRef} className="relative min-w-0">
          <div className="group/model-btn relative">
            <button
              type="button"
              onClick={() => setPopoverOpen((v) => !v)}
              aria-haspopup="dialog"
              aria-expanded={popoverOpen}
              className="flex max-w-[160px] cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)] sm:max-w-[200px]"
            >
              <span className="truncate">
                {currentModel ? formatShortModelName(currentModel) : "Chọn mô hình"}
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-transform duration-150 ${
                  popoverOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {currentModel && !popoverOpen && (
              <div className="pointer-events-none absolute left-0 top-full z-50 mt-1.5 max-w-[calc(100vw-2rem)] truncate whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 font-mono text-xs font-medium text-[var(--ink-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover/model-btn:opacity-100">
                {currentModel}
              </div>
            )}
          </div>

          {popoverOpen && (
            <div
              role="dialog"
              aria-label="Chọn mô hình AI"
              className="fixed left-3 right-3 top-14 z-40 mt-1 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-[var(--shadow-popover)] sm:absolute sm:left-0 sm:right-auto sm:top-full sm:w-[320px]"
            >
              <div className="mb-2 flex items-center justify-between gap-2 px-1.5 pt-1">
                <span className="text-xs font-semibold text-[var(--ink-primary)]">
                  Mô hình (Model ID)
                </span>
                <button
                  type="button"
                  onClick={onRefreshModels}
                  disabled={modelsLoading || !isConfigured}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  title="Tải danh sách model từ /models"
                >
                  {modelsLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  <span>Tải lại</span>
                </button>
              </div>

              {/* Search fetched models */}
              {fetchedModels.length > 0 && (
                <div className="relative mb-2 px-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                  <input
                    type="text"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="Lọc danh sách model…"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-main)] py-1.5 pl-8 pr-3 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              )}

              {modelsError && (
                <p className="mx-1 mb-2 rounded-lg border border-rose-300/60 bg-rose-50 px-2.5 py-2 text-[11px] leading-relaxed text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                  {modelsError}
                </p>
              )}

              {/* Models list */}
              <div className="chat-scroll max-h-56 overflow-y-auto px-0.5">
                {fetchedModels.length === 0 && !modelsLoading ? (
                  <p className="px-2 py-3 text-center text-xs leading-relaxed text-[var(--ink-muted)]">
                    {isConfigured
                      ? "Nhấn “Tải lại” để lấy danh sách từ API hoặc nhập tên model tùy chỉnh bên dưới."
                      : "Chưa cấu hình API. Hãy mở Cài đặt API để kết nối."}
                  </p>
                ) : filteredModels.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-[var(--ink-muted)]">
                    Không có model phù hợp.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {filteredModels.map((m) => {
                      const active = m.id === currentModel;
                      return (
                        <li key={m.id}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectModel(m.id);
                              setPopoverOpen(false);
                            }}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                              active
                                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                                : "text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate font-mono text-[12px] font-medium">
                                {m.id}
                              </div>
                              {m.ownedBy && (
                                <div className="truncate text-[11px] text-[var(--ink-muted)]">
                                  {m.ownedBy}
                                </div>
                              )}
                            </div>
                            {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Custom model input */}
              <div className="mt-2 border-t border-[var(--border-subtle)] px-1 pt-2">
                <label
                  htmlFor="custom-model-quick-input"
                  className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]"
                >
                  Dùng model tùy chỉnh
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="custom-model-quick-input"
                    type="text"
                    value={customModelInput}
                    onChange={(e) => setCustomModelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyCustomModel();
                      }
                    }}
                    placeholder="Ví dụ: gpt-4o, gemini-2.5-pro"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-main)] px-2.5 py-1.5 font-mono text-xs text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={applyCustomModel}
                    disabled={!customModelInput.trim()}
                    className="shrink-0 cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Dùng
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right controls */}
      <div className="flex shrink-0 items-center gap-1.5">
        {contextUsage && (
          <div ref={contextRef} className="relative">
            {(() => {
              const radius = 5.5;
              const circumference = 2 * Math.PI * radius;
              const offset =
                circumference - (contextUsage.percent / 100) * circumference;
              const ringColor =
                contextUsage.status === "danger"
                  ? "text-rose-500"
                  : contextUsage.status === "warning"
                    ? "text-amber-500"
                    : "text-[var(--accent)]";
              const pillTone =
                contextUsage.status === "danger"
                  ? "border-rose-300/80 bg-rose-50/80 text-rose-700 hover:bg-rose-100/80 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                  : contextUsage.status === "warning"
                    ? "border-amber-300/80 bg-amber-50/80 text-amber-800 hover:bg-amber-100/80 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
                    : "border-[var(--border-subtle)] bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]";
              const barColor =
                contextUsage.status === "danger"
                  ? "bg-rose-500"
                  : contextUsage.status === "warning"
                    ? "bg-amber-500"
                    : "bg-[var(--accent)]";

              return (
                <>
                  <button
                    type="button"
                    onClick={() => setContextPopoverOpen((v) => !v)}
                    aria-haspopup="dialog"
                    aria-expanded={contextPopoverOpen}
                    title={`Ngữ cảnh: ${contextUsage.isExact ? "" : "~"}${formatTokenCount(contextUsage.tokens)} / ${formatTokenCount(contextUsage.limitTokens)} tokens (${contextUsage.rawPercent}%)`}
                    className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium tabular-nums transition-colors ${pillTone}`}
                  >
                    {isCompacting ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <svg
                        viewBox="0 0 16 16"
                        className="h-3.5 w-3.5 shrink-0 -rotate-90"
                        aria-hidden="true"
                      >
                        <circle
                          cx="8"
                          cy="8"
                          r={radius}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          className="opacity-20"
                        />
                        <circle
                          cx="8"
                          cy="8"
                          r={radius}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeDasharray={circumference}
                          strokeDashoffset={offset}
                          strokeLinecap="round"
                          className={ringColor}
                        />
                      </svg>
                    )}
                    <span>{contextUsage.rawPercent}%</span>
                    <span className="hidden text-[var(--ink-muted)] sm:inline">
                      · {contextUsage.isExact ? "" : "~"}
                      {formatTokenCount(contextUsage.tokens)}
                    </span>
                  </button>

                  {contextPopoverOpen && (
                    <div
                      role="dialog"
                      aria-label="Bộ nhớ ngữ cảnh"
                      className="fixed left-3 right-3 top-14 z-40 mt-1 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 shadow-[var(--shadow-popover)] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:w-[310px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--ink-primary)]">
                          Bộ nhớ ngữ cảnh
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            contextUsage.status === "danger"
                              ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                              : contextUsage.status === "warning"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-[var(--surface-subtle)] text-[var(--ink-secondary)]"
                          }`}
                        >
                          {contextUsage.rawPercent}%
                        </span>
                      </div>

                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                          style={{ width: `${contextUsage.percent}%` }}
                        />
                      </div>

                      <p className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-[var(--ink-secondary)]">
                        <span>
                          {contextUsage.isExact ? "" : "~"}
                          {formatTokenCount(contextUsage.tokens)} /{" "}
                          {formatTokenCount(contextUsage.limitTokens)} tokens
                        </span>
                        <span className="text-[var(--ink-muted)]">
                          {contextUsage.isExact ? "Từ API" : "Ước lượng"}
                        </span>
                      </p>

                      <div className="mt-2.5 space-y-1 rounded-xl bg-[var(--surface-subtle)]/80 px-2.5 py-2 text-[11px] text-[var(--ink-secondary)]">
                        <p className="tabular-nums">
                          {contextUsage.messageCount} tin nhắn
                          {contextUsage.totalImageCount > 0
                            ? ` · ${contextUsage.totalImageCount} ảnh`
                            : ""}
                          {contextUsage.totalAudioCount > 0
                            ? ` · ${contextUsage.totalAudioCount} âm thanh`
                            : ""}
                        </p>
                        {contextUsage.prunedImageCount > 0 && (
                          <p className="text-[var(--ink-muted)]">
                            Tự động rút gọn {contextUsage.prunedImageCount} ảnh
                            cũ khi gửi lên API để tiết kiệm token.
                          </p>
                        )}
                      </div>

                      {contextUsage.rawPercent >= 75 && (
                        <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50/85 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            Ngữ cảnh đang khá đầy. Nên compact hội thoại để
                            tránh lỗi tràn token và phản hồi nhanh hơn.
                          </span>
                        </div>
                      )}

                      {compactError && (
                        <p className="mt-2 break-words rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-300">
                          {compactError}
                        </p>
                      )}

                      <div className="mt-3 flex flex-col gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (onForkAndCompact) onForkAndCompact();
                          }}
                          disabled={!canCompact || isCompacting || !onForkAndCompact}
                          className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-2 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isCompacting ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>Đang compact hội thoại…</span>
                            </>
                          ) : (
                            <>
                              <GitFork className="h-3.5 w-3.5" />
                              <span>Fork &amp; Compact (Khuyên dùng)</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onCompactDirect) onCompactDirect();
                          }}
                          disabled={!canCompact || isCompacting || !onCompactDirect}
                          className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Minimize2 className="h-3.5 w-3.5" />
                          <span>Compact trực tiếp</span>
                        </button>
                      </div>
                      {!canCompact && !isCompacting && (
                        <p className="mt-1.5 text-center text-[10px] text-[var(--ink-muted)]">
                          Cần ít nhất 4 tin nhắn và không đang trả lời để compact.
                        </p>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
        {canExport && (
          <button
            type="button"
            onClick={onExportMarkdown}
            aria-label="Xuất Markdown"
            title="Xuất cuộc trò chuyện (.md)"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          >
            <Download className="h-4 w-4" />
          </button>
        )}
      </div>
    </header>
  );
}
