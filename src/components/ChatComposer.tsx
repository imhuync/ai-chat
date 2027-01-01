"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { ArrowUp, Loader2, Paperclip, Square, X } from "lucide-react";
import type { MessageAttachment } from "@/types/chat";
import { createId } from "@/lib/storage";
import { formatFileSize } from "@/lib/api-utils";
import { AttachmentIcon } from "./AttachmentIcon";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 1 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

const ACCEPTED_TYPES =
  "image/*,.pdf,.docx,.xlsx,.xls,.ods,.pptx,.mp3,.wav,audio/mpeg,audio/wav,.txt,.md,.json,.csv,.js,.ts,.tsx,.jsx,.py,.html,.css,.xml,.yaml,.yml,.sql,.log,.sh,.env,.go,.rs,.java,.c,.cpp,.h";

function isDocumentFile(file: File): boolean {
  if (/\.(pdf|docx|xlsx|xls|ods|pptx)$/i.test(file.name)) return true;
  return [
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ].includes(file.type);
}

function getAudioFormat(file: File): "mp3" | "wav" | null {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".mp3") || file.type === "audio/mpeg" || file.type === "audio/mp3") {
    return "mp3";
  }
  if (lower.endsWith(".wav") || file.type === "audio/wav" || file.type === "audio/x-wav") {
    return "wav";
  }
  return null;
}

function isTextFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  if (
    [
      "application/json",
      "application/xml",
      "application/javascript",
      "application/x-yaml",
    ].includes(file.type)
  ) {
    return true;
  }
  return /\.(txt|md|json|csv|js|ts|tsx|jsx|py|html|css|xml|yaml|yml|sql|log|sh|env|go|rs|java|c|cpp|h)$/i.test(
    file.name,
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

const IMAGE_COMPRESS_THRESHOLD_BYTES = 350 * 1024;
const IMAGE_MAX_DIMENSION = 1600;
const IMAGE_JPEG_QUALITY = 0.82;

async function compressImageIfNeeded(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
  size: number;
}> {
  const originalDataUrl = await readFileAsDataUrl(file);
  if (
    file.size <= IMAGE_COMPRESS_THRESHOLD_BYTES ||
    file.type === "image/svg+xml" ||
    file.type === "image/gif"
  ) {
    return {
      dataUrl: originalDataUrl,
      mimeType: file.type,
      size: file.size,
    };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image load failed"));
      el.src = originalDataUrl;
    });

    let { naturalWidth: width, naturalHeight: height } = img;
    if (!width || !height) {
      return { dataUrl: originalDataUrl, mimeType: file.type, size: file.size };
    }

    if (width > IMAGE_MAX_DIMENSION || height > IMAGE_MAX_DIMENSION) {
      const scale = Math.min(
        IMAGE_MAX_DIMENSION / width,
        IMAGE_MAX_DIMENSION / height,
      );
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { dataUrl: originalDataUrl, mimeType: file.type, size: file.size };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const compressedDataUrl = canvas.toDataURL("image/jpeg", IMAGE_JPEG_QUALITY);
    if (compressedDataUrl.length >= originalDataUrl.length) {
      return { dataUrl: originalDataUrl, mimeType: file.type, size: file.size };
    }

    const base64Len = compressedDataUrl.length - compressedDataUrl.indexOf(",") - 1;
    const approxBytes = Math.round((base64Len * 3) / 4);
    return {
      dataUrl: compressedDataUrl,
      mimeType: "image/jpeg",
      size: approxBytes,
    };
  } catch {
    return { dataUrl: originalDataUrl, mimeType: file.type, size: file.size };
  }
}

export function ChatComposer({
  isStreaming,
  onSend,
  onStop,
  focusTrigger,
  externalDraft,
}: {
  isStreaming: boolean;
  onSend: (text: string, attachments: MessageAttachment[]) => void;
  onStop: () => void;
  focusTrigger?: number;
  externalDraft?: {
    id: number;
    text: string;
    attachments?: MessageAttachment[];
  } | null;
}) {
  const [value, setValue] = useState("");
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [parsingFiles, setParsingFiles] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, []);

  useEffect(() => {
    resizeTextarea();
  }, [value, resizeTextarea]);

  useEffect(() => {
    if (focusTrigger && focusTrigger > 0) {
      textareaRef.current?.focus();
    }
  }, [focusTrigger]);

  useEffect(() => {
    if (!externalDraft) return;
    setValue(externalDraft.text);
    setAttachments(externalDraft.attachments ?? []);
    setErrorMsg(null);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  }, [externalDraft]);

  const parseDocumentOnServer = useCallback(async (file: File) => {
    const tempId = createId();
    setParsingFiles((prev) => [...prev, { id: tempId, name: file.name }]);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const dataUrlPromise =
        file.size <= 4 * 1024 * 1024
          ? readFileAsDataUrl(file).catch(() => undefined)
          : Promise.resolve(undefined);
      const [res, dataUrl] = await Promise.all([
        fetch("/api/parse-file", {
          method: "POST",
          body: formData,
        }),
        dataUrlPromise,
      ]);
      const data = (await res.json()) as {
        name?: string;
        mimeType?: string;
        size?: number;
        textContent?: string;
        summary?: string;
        truncated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.textContent) {
        setErrorMsg(
          data.error || `Không thể trích xuất nội dung từ "${file.name}".`,
        );
        return;
      }
      setAttachments((prev) => [
        ...prev,
        {
          id: createId(),
          name: data.name || file.name,
          mimeType: data.mimeType || file.type || "application/octet-stream",
          kind: "document",
          dataUrl,
          textContent: data.textContent,
          summary: data.summary,
          truncated: data.truncated,
          size: data.size ?? file.size,
        },
      ]);
    } catch {
      setErrorMsg(`Lỗi kết nối khi đọc tệp "${file.name}".`);
    } finally {
      setParsingFiles((prev) => prev.filter((item) => item.id !== tempId));
    }
  }, []);

  const processFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      setErrorMsg(null);

      const added: MessageAttachment[] = [];
      const docPromises: Promise<void>[] = [];

      for (const file of files) {
        if (file.type.startsWith("image/")) {
          if (file.size > MAX_IMAGE_BYTES) {
            setErrorMsg(
              `Ảnh "${file.name}" vượt quá giới hạn 10 MB (${formatFileSize(file.size)}).`,
            );
            continue;
          }
          try {
            const compressed = await compressImageIfNeeded(file);
            added.push({
              id: createId(),
              name: file.name || "hinh-anh.png",
              mimeType: compressed.mimeType,
              kind: "image",
              dataUrl: compressed.dataUrl,
              size: compressed.size,
            });
          } catch {
            setErrorMsg(`Không thể đọc tệp ảnh "${file.name}".`);
          }
        } else if (isDocumentFile(file)) {
          if (file.size > MAX_DOCUMENT_BYTES) {
            setErrorMsg(
              `Tài liệu "${file.name}" vượt quá giới hạn 20 MB (${formatFileSize(file.size)}).`,
            );
            continue;
          }
          docPromises.push(parseDocumentOnServer(file));
        } else if (getAudioFormat(file)) {
          const audioFormat = getAudioFormat(file)!;
          if (file.size > MAX_AUDIO_BYTES) {
            setErrorMsg(
              `Tệp âm thanh "${file.name}" vượt quá giới hạn 15 MB (${formatFileSize(file.size)}).`,
            );
            continue;
          }
          try {
            const dataUrl = await readFileAsDataUrl(file);
            added.push({
              id: createId(),
              name: file.name,
              mimeType: file.type || (audioFormat === "wav" ? "audio/wav" : "audio/mpeg"),
              kind: "audio",
              audioFormat,
              dataUrl,
              size: file.size,
            });
          } catch {
            setErrorMsg(`Không thể đọc tệp âm thanh "${file.name}".`);
          }
        } else if (isTextFile(file)) {
          if (file.size > MAX_TEXT_BYTES) {
            setErrorMsg(
              `Tệp "${file.name}" vượt quá giới hạn 1 MB (${formatFileSize(file.size)}).`,
            );
            continue;
          }
          try {
            const textContent = await readFileAsText(file);
            added.push({
              id: createId(),
              name: file.name,
              mimeType: file.type || "text/plain",
              kind: "text",
              textContent,
              size: file.size,
            });
          } catch {
            setErrorMsg(`Không thể đọc tệp "${file.name}".`);
          }
        } else {
          setErrorMsg(
            `Định dạng "${file.name}" chưa được hỗ trợ. Hỗ trợ: ảnh, PDF, Word (.docx), Excel (.xlsx/.xls/.ods), PowerPoint (.pptx), âm thanh (.mp3/.wav) và tệp văn bản/mã nguồn.`,
          );
        }
      }

      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added]);
      }
      if (docPromises.length > 0) {
        await Promise.all(docPromises);
      }
    },
    [parseDocumentOnServer],
  );

  const isParsing = parsingFiles.length > 0;

  const handleSubmit = () => {
    if (isStreaming || isParsing) return;
    const trimmed = value.trim();
    if (!trimmed && attachments.length === 0) return;
    onSend(trimmed, attachments);
    setValue("");
    setAttachments([]);
    setErrorMsg(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void processFiles(files);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  };

  const canSend =
    (value.trim().length > 0 || attachments.length > 0) &&
    !isStreaming &&
    !isParsing;

  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 pt-2 sm:px-4">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-3xl border bg-[var(--surface-elevated)] shadow-[var(--shadow-composer)] transition-all ${
          isDragging
            ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/20"
            : "border-[var(--border-subtle)] focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/15"
        }`}
      >
        {/* Attachment & parsing previews */}
        {(attachments.length > 0 || parsingFiles.length > 0) && (
          <div className="flex flex-wrap gap-2 px-3.5 pt-3">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="group relative flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-1.5 pr-2.5"
              >
                {att.kind === "image" && att.dataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-9 w-9 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--surface-elevated)] text-[var(--accent)]">
                    <AttachmentIcon
                      name={att.name}
                      kind={att.kind}
                      className="h-4 w-4"
                    />
                  </div>
                )}
                <div className="min-w-0 max-w-[165px]">
                  <p className="truncate text-xs font-medium text-[var(--ink-primary)]">
                    {att.name}
                  </p>
                  <p className="truncate text-[11px] tabular-nums text-[var(--ink-muted)]">
                    {formatFileSize(att.size)}
                    {att.summary ? ` · ${att.summary}` : ""}
                    {att.truncated ? " · đã rút gọn" : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                  }
                  aria-label={`Gỡ ${att.name}`}
                  className="ml-0.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-[var(--surface-elevated)] text-[var(--ink-muted)] shadow-sm transition-colors hover:text-[var(--ink-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}

            {parsingFiles.map((file) => (
              <div
                key={file.id}
                className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/80 px-2.5 py-2"
              >
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
                <div className="min-w-0 max-w-[160px]">
                  <p className="truncate text-xs font-medium text-[var(--ink-primary)]">
                    {file.name}
                  </p>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Đang đọc nội dung…
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Input row */}
        <div className="flex items-end gap-2 px-3 py-2.5 sm:px-3.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_TYPES}
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                void processFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Đính kèm ảnh, PDF, Word, Excel, PowerPoint, mã nguồn hoặc âm thanh"
            title="Đính kèm ảnh, PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), mã nguồn hoặc âm thanh (.mp3/.wav)"
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={1}
            placeholder="Hỏi bất cứ điều gì…"
            aria-label="Nội dung tin nhắn"
            className="chat-scroll max-h-[200px] min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-[1.5] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus-visible:outline-none"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Dừng tạo phản hồi"
              title="Dừng tạo phản hồi"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--surface-main)] transition-opacity hover:opacity-90"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSend}
              aria-label="Gửi tin nhắn"
              title={isParsing ? "Đang xử lý tệp đính kèm…" : "Gửi tin nhắn"}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:bg-[var(--surface-hover)] disabled:text-[var(--ink-muted)]"
            >
              <ArrowUp className="h-4 w-4 stroke-[2.25]" />
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <p className="mt-1.5 px-3 text-center text-xs leading-relaxed text-rose-600 dark:text-rose-400">
          {errorMsg}
        </p>
      )}

      <p className="mt-2 text-center text-[11px] text-[var(--ink-muted)]">
        AI có thể mắc sai sót. Hãy kiểm tra các thông tin quan trọng.
        <span className="hidden sm:inline"> · Enter gửi, Shift+Enter xuống dòng.</span>
      </p>
    </div>
  );
}
