"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  GitFork,
  Loader2,
  Menu,
  Minimize2,
  PanelLeftOpen,
  SquarePen,
} from "lucide-react";
import {
  formatTokenCount,
  type ContextUsageSummary,
} from "@/lib/context-window";

export function TopBar({
  sidebarOpen,
  onOpenSidebarDesktop,
  onOpenSidebarMobile,
  onNewChat,
  canExport,
  onExportMarkdown,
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
  canExport: boolean;
  onExportMarkdown: () => void;
  contextUsage?: ContextUsageSummary | null;
  canCompact?: boolean;
  isCompacting?: boolean;
  compactError?: string | null;
  onCompactDirect?: () => void;
  onForkAndCompact?: () => void;
}) {
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);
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

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-14 items-center justify-between gap-2 px-3 sm:px-4">
      {/* Left controls */}
      <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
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
              <SquarePen className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Right controls */}
      <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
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
                  ? "bg-rose-50/80 text-rose-700 hover:bg-rose-100/80 dark:bg-rose-500/12 dark:text-rose-300 dark:hover:bg-rose-500/20"
                  : contextUsage.status === "warning"
                    ? "bg-amber-50/80 text-amber-800 hover:bg-amber-100/80 dark:bg-amber-500/12 dark:text-amber-300 dark:hover:bg-amber-500/20"
                    : contextPopoverOpen
                      ? "bg-[var(--surface-hover)] text-[var(--ink-primary)]"
                      : "bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]";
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
                    aria-label={`Ngữ cảnh: ${contextUsage.isExact ? "" : "~"}${formatTokenCount(contextUsage.tokens)} / ${formatTokenCount(contextUsage.limitTokens)} tokens (${contextUsage.rawPercent}%)`}
                    title={`Ngữ cảnh: ${contextUsage.isExact ? "" : "~"}${formatTokenCount(contextUsage.tokens)} / ${formatTokenCount(contextUsage.limitTokens)} tokens (${contextUsage.rawPercent}%)`}
                    className={`group/ctx inline-flex h-8 cursor-pointer items-center justify-center rounded-full text-[11px] font-medium tabular-nums transition-[padding,background-color,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                      contextPopoverOpen
                        ? "px-2.5"
                        : "px-2 hover:px-2.5 focus-visible:px-2.5"
                    } ${pillTone}`}
                  >
                    {isCompacting ? (
                      <Loader2
                        className={`h-4 w-4 shrink-0 animate-spin transition-[scale] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                          contextPopoverOpen
                            ? "scale-100"
                            : "scale-[1.35] group-hover/ctx:scale-100 group-focus-visible/ctx:scale-100"
                        }`}
                      />
                    ) : (
                      <svg
                        viewBox="0 0 16 16"
                        className={`h-4 w-4 shrink-0 -rotate-90 transition-[scale] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                          contextPopoverOpen
                            ? "scale-100"
                            : "scale-[1.35] group-hover/ctx:scale-100 group-focus-visible/ctx:scale-100"
                        }`}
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
                    <span
                      className={`inline-grid items-center transition-[grid-template-columns,opacity,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                        contextPopoverOpen
                          ? "ml-1.5 grid-cols-[1fr] opacity-100"
                          : "ml-0 grid-cols-[0fr] opacity-0 group-hover/ctx:ml-1.5 group-hover/ctx:grid-cols-[1fr] group-hover/ctx:opacity-100 group-focus-visible/ctx:ml-1.5 group-focus-visible/ctx:grid-cols-[1fr] group-focus-visible/ctx:opacity-100"
                      }`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap">
                        <span>{contextUsage.rawPercent}%</span>
                        <span className="hidden text-[var(--ink-muted)] sm:inline">
                          · {contextUsage.isExact ? "" : "~"}
                          {formatTokenCount(contextUsage.tokens)}
                        </span>
                      </span>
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
