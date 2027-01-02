"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  GitFork,
  Loader2,
  Pencil,
  RefreshCw,
  Settings,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import type { ChatMessage, ChatTaskStep, MessageAttachment } from "@/types/chat";
import {
  formatFileSize,
  formatFullDateTime,
  formatLatency,
  formatRelativeTime,
  formatShortModelName,
} from "@/lib/api-utils";
import { isBinaryGeneratedFile, parseMessageSegments } from "@/lib/file-blocks";
import { triggerBlobDownload } from "@/lib/library";
import { AttachmentIcon } from "./AttachmentIcon";
import { FileCard } from "./FileCard";
import { MarkdownRenderer } from "./MarkdownRenderer";

const THINKING_PHRASES = [
  "Đang suy nghĩ…",
  "Đang phân tích…",
  "Đang tổng hợp ý…",
  "Đang xâu chuỗi…",
  "Đang đào sâu vấn đề…",
  "Đang sắp xếp lập luận…",
  "Đang phác thảo câu trả lời…",
  "Đang tìm ý tưởng…",
  "Đang chắt lọc thông tin…",
  "Đang kết nối dữ kiện…",
  "Đang mở rộng góc nhìn…",
  "Đang hệ thống hóa ý…",
  "Đang chọn cách giải thích…",
  "Đang tóm gọn trọng tâm…",
  "Đang diễn đạt lại cho rõ…",
  "Đang hình thành câu trả lời…",
  "Đang hoàn thiện câu trả lời…",
];

function ThinkingLabel() {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setIdx((prev) => {
        if (THINKING_PHRASES.length <= 1) return prev;
        let next = Math.floor(Math.random() * (THINKING_PHRASES.length - 1));
        if (next >= prev) next += 1;
        return next;
      });
    }, 2800);
    return () => window.clearInterval(id);
  }, []);

  return <span className="thinking-shimmer">{THINKING_PHRASES[idx]}</span>;
}

function MessageTimestamp({
  timestamp,
  align = "left",
  className,
}: {
  timestamp?: number;
  align?: "left" | "right";
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return;
    if (Date.now() - timestamp >= 3_600_000) return;
    const id = window.setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (next - timestamp >= 3_600_000) {
        window.clearInterval(id);
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, [timestamp]);

  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return null;

  return (
    <span className="group/time relative inline-flex items-center">
      <span
        className={`pointer-events-none absolute -top-9 z-20 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 text-xs font-medium text-[var(--ink-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover/time:opacity-100 ${
          align === "right" ? "right-0" : "left-0"
        }`}
      >
        {formatFullDateTime(timestamp)}
      </span>
      <span
        className={
          className ||
          "cursor-default select-none text-[11px] tabular-nums text-[var(--ink-muted)]"
        }
      >
        {formatRelativeTime(timestamp, now)}
      </span>
    </span>
  );
}

function TaskChecklistCard({
  tasks,
  isStreaming,
  latencyMs,
  createdAt,
}: {
  tasks: ChatTaskStep[];
  isStreaming: boolean;
  latencyMs?: number;
  createdAt: number;
}) {
  const [expanded, setExpanded] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.round((Date.now() - createdAt) / 1000)),
  );

  useEffect(() => {
    if (!isStreaming) return;
    const tick = () => {
      setElapsedSec(Math.max(0, Math.round((Date.now() - createdAt) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [isStreaming, createdAt]);

  const activeSteps = tasks.filter((t) => t.status === "in_progress");
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const failedCount = tasks.filter((t) => t.status === "failed").length;
  const displaySec = isStreaming
    ? elapsedSec
    : latencyMs !== undefined
      ? Math.max(1, Math.round(latencyMs / 1000))
      : elapsedSec;

  const headerLabel = isStreaming
    ? `Đang thực hiện · ${displaySec}s`
    : failedCount > 0
      ? `Đã xử lý trong ${displaySec}s (${doneCount}/${tasks.length} hoàn thành, ${failedCount} lỗi)`
      : `Đã xử lý trong ${displaySec}s`;

  const footerText =
    activeSteps.length > 1
      ? `Đang chạy song song ${activeSteps.length} tác vụ · ${displaySec}s`
      : activeSteps.length === 1
        ? `${activeSteps[0].title} · ${displaySec}s`
        : null;

  return (
    <div className="mb-3 space-y-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:text-[var(--ink-primary)]"
      >
        <span>{headerLabel}</span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
      </button>

      {expanded && (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
          <ul className="space-y-2">
            {tasks.map((task) => {
              const durationLabel =
                typeof task.durationMs === "number"
                  ? `${(task.durationMs / 1000).toFixed(1)}s`
                  : null;
              return (
                <li
                  key={task.id}
                  className="flex items-start justify-between gap-3 text-[13px] leading-snug"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    {task.status === "done" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
                    ) : task.status === "in_progress" ? (
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
                    ) : task.status === "failed" ? (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    ) : (
                      <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-muted)]/45" />
                    )}
                    <div className="min-w-0">
                      <span
                        className={
                          task.status === "in_progress"
                            ? "font-medium text-[var(--ink-primary)]"
                            : task.status === "done"
                              ? "text-[var(--ink-secondary)]"
                              : task.status === "failed"
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-[var(--ink-muted)]"
                        }
                      >
                        {task.title}
                      </span>
                      {task.detail && (
                        <p className="mt-0.5 break-words text-xs text-rose-600/85 dark:text-rose-400/85">
                          {task.detail}
                        </p>
                      )}
                    </div>
                  </div>
                  {durationLabel && (
                    <span className="shrink-0 tabular-nums text-[11px] text-[var(--ink-muted)]">
                      {durationLabel}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {isStreaming && footerText && (
        <p className="text-xs text-[var(--ink-muted)]">{footerText}</p>
      )}
    </div>
  );
}

export const MessageItem = memo(function MessageItem({
  message,
  isStreaming,
  onRegenerate,
  onFork,
  onEditUserMessage,
  onUndoToMessage,
  onOpenSettings,
}: {
  message: ChatMessage;
  isStreaming: boolean;
  onRegenerate?: (messageId: string) => void;
  onFork?: (messageId: string) => void;
  onEditUserMessage?: (messageId: string, newContent: string) => void;
  onUndoToMessage?: (messageId: string) => void;
  onOpenSettings: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [downloadedAttId, setDownloadedAttId] = useState<string | null>(null);
  const [bundlingZip, setBundlingZip] = useState(false);
  const [bundledZip, setBundledZip] = useState(false);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const [userExpanded, setUserExpanded] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    id?: string;
    src: string;
    name: string;
  } | null>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);

  const handleDownloadAttachment = async (att: MessageAttachment) => {
    if (downloadingAttId) return;
    setDownloadingAttId(att.id);
    try {
      if (att.dataUrl) {
        const res = await fetch(att.dataUrl);
        const blob = await res.blob();
        triggerBlobDownload(blob, att.name);
      } else if (att.textContent !== undefined) {
        if (isBinaryGeneratedFile(att.name)) {
          try {
            const res = await fetch("/api/generate-file", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                name: att.name,
                content: att.textContent,
              }),
            });
            if (res.ok) {
              const blob = await res.blob();
              triggerBlobDownload(blob, att.name);
              setDownloadedAttId(att.id);
              window.setTimeout(() => {
                setDownloadedAttId((cur) => (cur === att.id ? null : cur));
              }, 2000);
              return;
            }
          } catch {
            // Fallback to text download below
          }
        }
        const blob = new Blob([att.textContent], {
          type: att.mimeType || "text/plain;charset=utf-8",
        });
        triggerBlobDownload(blob, att.name);
      } else {
        return;
      }
      setDownloadedAttId(att.id);
      window.setTimeout(() => {
        setDownloadedAttId((cur) => (cur === att.id ? null : cur));
      }, 2000);
    } finally {
      setDownloadingAttId((cur) => (cur === att.id ? null : cur));
    }
  };

  useEffect(() => {
    if (!lightboxImage) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxImage(null);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [lightboxImage]);

  useEffect(() => {
    if (isEditing && editRef.current) {
      editRef.current.focus();
      editRef.current.style.height = "auto";
      editRef.current.style.height = `${Math.min(editRef.current.scrollHeight, 260)}px`;
    }
  }, [isEditing]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content || message.error || "");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  if (message.role === "user") {
    const attachments = message.attachments || [];

    if (isEditing) {
      return (
        <div className="flex justify-end">
          <div className="w-full max-w-[90%] rounded-3xl border border-[var(--accent)] bg-[var(--surface-elevated)] p-3.5 sm:max-w-[78%]">
            <textarea
              ref={editRef}
              value={editDraft}
              onChange={(e) => {
                setEditDraft(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 260)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const trimmed = editDraft.trim();
                  if (trimmed && onEditUserMessage) {
                    onEditUserMessage(message.id, trimmed);
                    setIsEditing(false);
                  }
                } else if (e.key === "Escape") {
                  setEditDraft(message.content);
                  setIsEditing(false);
                }
              }}
              rows={2}
              aria-label="Chỉnh sửa tin nhắn"
              className="chat-scroll w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--ink-primary)] focus:outline-none"
            />
            <div className="mt-2.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.content);
                  setIsEditing(false);
                }}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!editDraft.trim()}
                onClick={() => {
                  const trimmed = editDraft.trim();
                  if (trimmed && onEditUserMessage) {
                    onEditUserMessage(message.id, trimmed);
                    setIsEditing(false);
                  }
                }}
                className="cursor-pointer rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Gửi lại
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="group flex flex-col items-end">
        {attachments.length > 0 && (
          <div className="mb-2 flex max-w-[88%] flex-wrap justify-end gap-2 sm:max-w-[78%]">
            {attachments.map((att) => {
              const isDownloading = downloadingAttId === att.id;
              const isDownloaded = downloadedAttId === att.id;
              const canDownload = Boolean(
                att.dataUrl || att.textContent !== undefined,
              );

              if (att.kind === "image" && att.dataUrl) {
                return (
                  <div
                    key={att.id}
                    className="group/img relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxImage({
                          id: att.id,
                          src: att.dataUrl!,
                          name: att.name,
                        })
                      }
                      aria-label={`Xem phóng to ảnh ${att.name}`}
                      className="block cursor-zoom-in transition-opacity hover:opacity-95"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="min-h-14 min-w-14 max-h-52 max-w-[260px] object-cover"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDownloadAttachment(att);
                      }}
                      disabled={isDownloading}
                      aria-label={`Tải xuống ảnh ${att.name}`}
                      title="Tải xuống"
                      className="absolute right-2 top-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-black/75 group-hover/img:opacity-100 group-focus-within/img:opacity-100"
                    >
                      {isDownloading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isDownloaded ? (
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                );
              }
              if (att.kind === "audio" && att.dataUrl) {
                return (
                  <div
                    key={att.id}
                    className="flex flex-col gap-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <AttachmentIcon
                          name={att.name}
                          kind={att.kind}
                          className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                        />
                        <span className="max-w-[180px] truncate font-medium">
                          {att.name}
                        </span>
                        <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                          {formatFileSize(att.size)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDownloadAttachment(att)}
                        disabled={isDownloading}
                        aria-label={`Tải xuống ${att.name}`}
                        title="Tải xuống"
                        className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                      >
                        {isDownloading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isDownloaded ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <audio
                      controls
                      preload="metadata"
                      src={att.dataUrl}
                      className="h-8 w-[240px] max-w-full"
                    />
                  </div>
                );
              }
              return (
                <div
                  key={att.id}
                  className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]"
                >
                  <AttachmentIcon
                    name={att.name}
                    kind={att.kind}
                    className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                  />
                  <span className="max-w-[180px] truncate font-medium">
                    {att.name}
                  </span>
                  {att.summary && (
                    <span className="rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)]">
                      {att.summary}
                    </span>
                  )}
                  <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                    {formatFileSize(att.size)}
                  </span>
                  {canDownload && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadAttachment(att)}
                      disabled={isDownloading}
                      aria-label={`Tải xuống ${att.name}`}
                      title="Tải xuống"
                      className="ml-0.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] disabled:cursor-wait disabled:opacity-60"
                    >
                      {isDownloading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isDownloaded ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {lightboxImage && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Xem ảnh ${lightboxImage.name}`}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
            onClick={() => setLightboxImage(null)}
          >
            <div className="fixed right-4 top-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const found = attachments.find(
                    (a) => a.id === lightboxImage.id,
                  );
                  if (found) {
                    void handleDownloadAttachment(found);
                  } else {
                    void fetch(lightboxImage.src)
                      .then((r) => r.blob())
                      .then((blob) =>
                        triggerBlobDownload(blob, lightboxImage.name),
                      );
                  }
                }}
                aria-label={`Tải xuống ảnh ${lightboxImage.name}`}
                title="Tải xuống"
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
              >
                <Download className="h-4.5 w-4.5" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Đóng xem ảnh"
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div
              className="flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-2"
              onClick={(e) => e.stopPropagation()}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImage.src}
                alt={lightboxImage.name}
                className="min-h-16 min-w-16 max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
              />
              <span className="text-xs text-white/80">
                {lightboxImage.name}
              </span>
            </div>
          </div>
        )}

        {message.content && (() => {
          const isLongUserMessage =
            message.content.length > 600 ||
            message.content.split("\n").length > 14;
          return (
            <div className="relative max-w-[88%] rounded-3xl bg-[var(--surface-user-bubble)] px-4.5 py-3 text-[15px] leading-[1.6] text-[var(--ink-primary)] sm:max-w-[78%]">
              <div
                className={`whitespace-pre-wrap break-words ${
                  isLongUserMessage
                    ? userExpanded
                      ? "pb-7 pr-2"
                      : "chat-scroll max-h-[320px] overflow-y-auto pr-7"
                    : ""
                }`}
              >
                {message.content}
              </div>
              {isLongUserMessage && !userExpanded && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-12 rounded-b-3xl bg-gradient-to-t from-[var(--surface-user-bubble)] via-[var(--surface-user-bubble)]/70 to-transparent"
                />
              )}
              {isLongUserMessage && (
                <div className="absolute bottom-2.5 right-2.5 z-10">
                  <div className="group/expand relative">
                    <div className="pointer-events-none absolute -top-9 right-0 z-20 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 text-xs font-medium text-[var(--ink-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover/expand:opacity-100 group-focus-within/expand:opacity-100">
                      {userExpanded ? "Thu gọn văn bản" : "Mở rộng văn bản"}
                    </div>
                    <button
                      type="button"
                      onClick={() => setUserExpanded((v) => !v)}
                      aria-label={
                        userExpanded ? "Thu gọn văn bản" : "Mở rộng văn bản"
                      }
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)]/80 bg-[var(--surface-elevated)]/90 text-[var(--ink-secondary)] shadow-sm backdrop-blur-sm transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                    >
                      <ChevronDown
                        className={`h-4 w-4 transition-transform duration-150 ${
                          userExpanded ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <MessageTimestamp
            timestamp={message.createdAt}
            align="right"
            className="mr-1 cursor-default select-none text-xs tabular-nums text-[var(--ink-muted)]"
          />
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Sao chép tin nhắn"
            title="Sao chép"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
          {onEditUserMessage && message.content && (
            <button
              type="button"
              onClick={() => {
                setEditDraft(message.content);
                setIsEditing(true);
              }}
              aria-label="Chỉnh sửa tin nhắn"
              title="Chỉnh sửa"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          {onUndoToMessage && (
            <div className="group/undo relative">
              <div className="pointer-events-none absolute -top-9 right-0 z-20 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 text-xs font-medium text-[var(--ink-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover/undo:opacity-100 group-focus-within/undo:opacity-100">
                Hoàn tác về điểm này
              </div>
              <button
                type="button"
                onClick={() => onUndoToMessage(message.id)}
                aria-label="Hoàn tác về điểm này"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Assistant turn
  const latencyLabel = formatLatency(message.latencyMs);
  const hasTasks = Boolean(message.tasks && message.tasks.length > 0);
  const showSkeleton =
    isStreaming &&
    !message.content &&
    !message.reasoning &&
    !hasTasks &&
    !message.error;
  const wasAbortedEmpty =
    !isStreaming &&
    !message.content &&
    !message.reasoning &&
    !hasTasks &&
    !message.error;

  return (
    <div className="group w-full">
      <div className="min-w-0">
        {/* Live task checklist card for parallel multi-file mode */}
        {hasTasks && message.tasks && (
          <TaskChecklistCard
            tasks={message.tasks}
            isStreaming={isStreaming}
            latencyMs={message.latencyMs}
            createdAt={message.createdAt}
          />
        )}

        {/* Collapsible reasoning panel */}
        {message.reasoning && (
          <div className="mb-3 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/70">
            <button
              type="button"
              onClick={() => setReasoningOpen((v) => !v)}
              aria-expanded={reasoningOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)]/60"
            >
              <span className="inline-flex items-center gap-2">
                <Brain
                  className={`h-3.5 w-3.5 ${
                    isStreaming && !message.content
                      ? "animate-pulse text-[var(--accent)]"
                      : "text-[var(--ink-muted)]"
                  }`}
                />
                {isStreaming && !message.content ? (
                  <ThinkingLabel />
                ) : (
                  <span>Quá trình suy nghĩ</span>
                )}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-[var(--ink-muted)] transition-transform duration-150 ${
                  reasoningOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {reasoningOpen && (
              <div className="chat-scroll max-h-[320px] overflow-y-auto border-t border-[var(--border-subtle)] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--ink-muted)]">
                {message.reasoning}
              </div>
            )}
          </div>
        )}

        {/* Loading shimmer skeleton before first token */}
        {showSkeleton && (
          <div className="space-y-2.5 py-1.5" aria-label="Đang tạo phản hồi">
            <div className="skeleton-line h-3.5 w-[72%] rounded-full" />
            <div className="skeleton-line h-3.5 w-[90%] rounded-full" />
            <div className="skeleton-line h-3.5 w-[48%] rounded-full" />
          </div>
        )}

        {/* Markdown response content + generated downloadable file cards */}
        {(() => {
          if (!message.content) return null;
          const segments = parseMessageSegments(message.content, isStreaming);
          const fileSegments = segments.filter(
            (s): s is Extract<(typeof segments)[number], { type: "file" }> =>
              s.type === "file",
          );
          const canBundleZip =
            !isStreaming &&
            fileSegments.length >= 2 &&
            fileSegments.every((f) => f.complete);

          const handleBundleZip = async () => {
            if (bundlingZip) return;
            setBundleError(null);
            setBundlingZip(true);
            try {
              const res = await fetch("/api/generate-file", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  name: "tai-lieu.zip",
                  files: fileSegments.map((f) => ({
                    name: f.name,
                    title: f.title,
                    content: f.content,
                  })),
                }),
              });
              if (!res.ok) {
                let errMsg = "Không thể đóng gói tệp ZIP.";
                try {
                  const errJson = (await res.json()) as { error?: string };
                  if (errJson.error) errMsg = errJson.error;
                } catch {
                  // Keep default error
                }
                setBundleError(errMsg);
                return;
              }
              const blob = await res.blob();
              triggerBlobDownload(blob, "tai-lieu.zip");
              setBundledZip(true);
              window.setTimeout(() => setBundledZip(false), 2000);
            } catch {
              setBundleError("Lỗi mạng khi đóng gói tệp ZIP.");
            } finally {
              setBundlingZip(false);
            }
          };

          return (
            <>
              {segments.map((segment, idx) =>
                segment.type === "file" ? (
                  <FileCard
                    key={`${message.id}-${segment.id}`}
                    name={segment.name}
                    title={segment.title}
                    content={segment.content}
                    complete={segment.complete}
                  />
                ) : (
                  <MarkdownRenderer
                    key={`${message.id}-md-${idx}`}
                    content={segment.content}
                  />
                ),
              )}
              {canBundleZip && (
                <div className="my-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleBundleZip()}
                    disabled={bundlingZip}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] disabled:cursor-wait disabled:opacity-60"
                  >
                    {bundlingZip ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : bundledZip ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {bundledZip
                        ? "Đã tải ZIP"
                        : `Tải tất cả (${fileSegments.length} tệp .zip)`}
                    </span>
                  </button>
                  {bundleError && (
                    <span className="text-xs text-rose-600 dark:text-rose-400">
                      {bundleError}
                    </span>
                  )}
                </div>
              )}
            </>
          );
        })()}

        {/* Aborted before first token */}
        {wasAbortedEmpty && (
          <div className="flex flex-wrap items-center gap-2 py-0.5 text-xs text-[var(--ink-muted)]">
            <span className="italic">Đã dừng phản hồi.</span>
            {onRegenerate && (
              <button
                type="button"
                onClick={() => onRegenerate(message.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Tạo lại</span>
              </button>
            )}
          </div>
        )}

        {/* Error recovery banner */}
        {message.error && (
          <div className="mt-2 rounded-2xl border border-rose-300/70 bg-rose-50/85 p-3.5 dark:border-rose-500/30 dark:bg-rose-500/10">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-rose-900 dark:text-rose-200">
                  Không thể nhận phản hồi
                </p>
                <p className="mt-0.5 break-words text-xs leading-relaxed text-rose-800 dark:text-rose-300">
                  {message.error}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {onRegenerate && (
                    <button
                      type="button"
                      onClick={() => onRegenerate(message.id)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Thử lại</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-900 transition-colors hover:bg-rose-50 dark:border-rose-500/30 dark:bg-transparent dark:text-rose-200 dark:hover:bg-rose-500/15"
                  >
                    <Settings className="h-3 w-3" />
                    <span>Cài đặt API</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Action bar below completed assistant turn */}
        {!isStreaming && (message.content || message.error) && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[var(--ink-muted)]">
            {message.content && (
              <button
                type="button"
                onClick={handleCopy}
                aria-label="Sao chép phản hồi"
                title="Sao chép Markdown"
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-700 dark:text-emerald-400">
                      Đã sao chép
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Sao chép</span>
                  </>
                )}
              </button>
            )}
            {onFork && (
              <div className="group/fork relative inline-flex">
                <span className="pointer-events-none absolute -top-9 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 text-xs font-medium text-[var(--ink-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover/fork:opacity-100">
                  Tạo nhánh mới từ đây
                </span>
                <button
                  type="button"
                  onClick={() => onFork(message.id)}
                  aria-label="Tạo nhánh hội thoại mới từ đây"
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                >
                  <GitFork className="h-3.5 w-3.5" />
                  <span>Fork</span>
                </button>
              </div>
            )}
            {(message.model || latencyLabel || message.createdAt > 0) && (
              <span className="ml-1 inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ink-muted)]">
                {message.model && (
                  <span className="group/model relative inline-flex items-center">
                    <span className="pointer-events-none absolute -top-9 left-0 z-20 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 font-mono text-[11px] font-medium text-[var(--ink-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover/model:opacity-100">
                      {message.model}
                    </span>
                    <span className="max-w-[120px] truncate font-mono sm:max-w-[150px]">
                      {formatShortModelName(message.model)}
                    </span>
                  </span>
                )}
                {message.model && latencyLabel && <span>·</span>}
                {latencyLabel && (
                  <span className="tabular-nums">{latencyLabel}</span>
                )}
                {(message.model || latencyLabel) && message.createdAt > 0 && (
                  <span>·</span>
                )}
                {message.createdAt > 0 && (
                  <MessageTimestamp
                    timestamp={message.createdAt}
                    align="left"
                  />
                )}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
