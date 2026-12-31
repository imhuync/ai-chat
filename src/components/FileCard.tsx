"use client";

import { useState } from "react";
import { Check, ChevronDown, Download, Eye, Loader2 } from "lucide-react";
import { getFileExtension, isBinaryGeneratedFile } from "@/lib/file-blocks";
import { AttachmentIcon } from "./AttachmentIcon";

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FileCard({
  name,
  title,
  content,
  complete,
}: {
  name: string;
  title?: string;
  content: string;
  complete: boolean;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ext = getFileExtension(name).toUpperCase() || "TXT";
  const isBinary = isBinaryGeneratedFile(name);

  const handleDownload = async () => {
    if (!complete || downloading) return;
    setError(null);
    setDownloading(true);
    try {
      if (isBinary) {
        const res = await fetch("/api/generate-file", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, title, content }),
        });
        if (!res.ok) {
          let message = `Không thể tạo tệp ${name}.`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) message = errJson.error;
          } catch {
            // Keep default error
          }
          setError(message);
          return;
        }
        const blob = await res.blob();
        triggerBlobDownload(blob, name);
      } else {
        const payload = ext === "CSV" ? `\uFEFF${content}` : content;
        const mime =
          ext === "HTML"
            ? "text/html;charset=utf-8"
            : ext === "JSON"
              ? "application/json;charset=utf-8"
              : ext === "CSV"
                ? "text/csv;charset=utf-8"
                : ext === "MD"
                  ? "text/markdown;charset=utf-8"
                  : "text/plain;charset=utf-8";
        triggerBlobDownload(new Blob([payload], { type: mime }), name);
      }

      setDownloaded(true);
      window.setTimeout(() => setDownloaded(false), 2000);
    } catch {
      setError("Lỗi mạng khi tạo tệp tải xuống.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-primary)]">
            {!complete ? (
              <Loader2 className="h-4 w-4 animate-spin text-[var(--ink-secondary)]" />
            ) : (
              <AttachmentIcon name={name} className="h-4.5 w-4.5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-medium text-[var(--ink-primary)]">
                {name}
              </span>
              <span className="rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--ink-secondary)]">
                {ext}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-[var(--ink-muted)]">
              {!complete
                ? "Đang tạo tệp…"
                : title || (isBinary ? "Tài liệu sẵn sàng tải xuống" : "Tệp văn bản sẵn sàng tải xuống")}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-center">
          {complete && content.trim() && (
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              aria-expanded={previewOpen}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-transparent px-3 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Xem trước</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${
                  previewOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={!complete || downloading}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {downloading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Đang tạo…</span>
              </>
            ) : downloaded ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Đã tải</span>
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                <span>Tải xuống</span>
              </>
            )}
          </button>
        </div>
      </div>

      {error && (
        <div className="border-t border-rose-300/60 bg-rose-50/80 px-4 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          {error}
        </div>
      )}

      {previewOpen && complete && (
        <div className="chat-scroll max-h-64 overflow-auto border-t border-[var(--border-subtle)] bg-[var(--surface-code-body)] p-3.5">
          <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--ink-secondary)]">
            {content}
          </pre>
        </div>
      )}
    </div>
  );
}
