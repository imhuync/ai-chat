"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileText,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { AuthUser, StoredLibraryFile } from "@/types/chat";
import {
  formatBytes,
  formatLibraryDate,
  triggerBlobDownload,
  type LibraryDocumentItem,
  type LibraryMediaItem,
} from "@/lib/library";
import { AttachmentIcon } from "./AttachmentIcon";

type LibraryFilter = "all" | "storage" | "documents" | "media";

const DOC_COLLAPSE_LIMIT = 5;
const MAX_STORAGE_FILE_BYTES = 500 * 1024 * 1024;

function getRemainingDaysLabel(expiresAt: number): string {
  const diffMs = expiresAt - Date.now();
  if (diffMs <= 0) return "Sắp hết hạn";
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return `Còn ${days} ngày`;
}

function getFileExtension(name: string): string {
  const parts = name.split(".");
  if (parts.length < 2) return "FILE";
  const ext = parts.pop()?.trim().toUpperCase() || "";
  return ext.slice(0, 8) || "FILE";
}

function uploadRawChunkWithProgress(
  url: string,
  chunk: Blob,
  onLoaded: (loadedBytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onLoaded(event.loaded);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Tải lên thất bại (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Lỗi mạng khi tải tệp lên."));
    xhr.onabort = () => reject(new Error("Đã hủy tải lên."));
    // Send exact raw binary slice with zero encoding/compression
    xhr.send(chunk);
  });
}

function getMimeForExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case "html":
    case "htm":
      return "text/html;charset=utf-8";
    case "json":
      return "application/json;charset=utf-8";
    case "csv":
      return "text/csv;charset=utf-8";
    case "md":
      return "text/markdown;charset=utf-8";
    default:
      return "text/plain;charset=utf-8";
  }
}

export function LibraryView({
  documents,
  media,
  user,
  onOpenAuth,
  onOpenConversation,
  onNewChat,
}: {
  documents: LibraryDocumentItem[];
  media: LibraryMediaItem[];
  user?: AuthUser | null;
  onOpenAuth?: (mode: "login" | "register") => void;
  onOpenConversation: (conversationId: string) => void;
  onNewChat: () => void;
}) {
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [query, setQuery] = useState("");
  const [docsExpanded, setDocsExpanded] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<LibraryDocumentItem | null>(
    null,
  );
  const [lightboxMedia, setLightboxMedia] = useState<LibraryMediaItem | null>(
    null,
  );

  // R2 raw file storage state
  const [storedFiles, setStoredFiles] = useState<StoredLibraryFile[]>([]);
  const [r2Configured, setR2Configured] = useState(true);
  const [storageLoading, setStorageLoading] = useState(false);
  const [deletingStorageId, setDeletingStorageId] = useState<string | null>(null);
  const [uploadingQueue, setUploadingQueue] = useState<
    Array<{ id: string; name: string; size: number; progress: number }>
  >([]);
  const [isDraggingStorage, setIsDraggingStorage] = useState(false);
  const storageInputRef = useRef<HTMLInputElement>(null);

  const fetchStoredFiles = useCallback(async () => {
    if (!user) {
      setStoredFiles([]);
      return;
    }
    setStorageLoading(true);
    try {
      const res = await fetch("/api/library/files", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        files?: StoredLibraryFile[];
        r2Configured?: boolean;
      };
      setStoredFiles(Array.isArray(data.files) ? data.files : []);
      if (typeof data.r2Configured === "boolean") {
        setR2Configured(data.r2Configured);
      }
    } catch {
      // Keep current list on transient error
    } finally {
      setStorageLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void fetchStoredFiles();
  }, [fetchStoredFiles]);

  const handleUploadStorageFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!user) {
        onOpenAuth?.("login");
        return;
      }
      const files = Array.from(fileList);
      if (files.length === 0) return;
      setDownloadError(null);

      for (const file of files) {
        if (file.size > MAX_STORAGE_FILE_BYTES) {
          setDownloadError(
            `Tệp "${file.name}" vượt quá giới hạn tối đa 500 MB.`,
          );
          continue;
        }
        const tempId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setUploadingQueue((prev) => [
          ...prev,
          { id: tempId, name: file.name, size: file.size, progress: 0 },
        ]);

        try {
          const initRes = await fetch("/api/library/files", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: file.name,
              size: file.size,
              mimeType: "application/octet-stream",
            }),
          });
          const initData = (await initRes.json().catch(() => ({}))) as {
            chunkSize?: number;
            totalParts?: number;
            file?: StoredLibraryFile & { r2Key?: string };
            error?: string;
          };
          if (!initRes.ok || !initData.file) {
            throw new Error(
              initData.error || `Không thể khởi tạo tải lên "${file.name}".`,
            );
          }

          const chunkSize = initData.chunkSize || 3 * 1024 * 1024;
          const totalParts = Math.max(
            1,
            initData.totalParts || Math.ceil(file.size / chunkSize),
          );
          const totalSize = Math.max(1, file.size);
          let uploadedBytes = 0;

          for (let part = 0; part < totalParts; part++) {
            const start = part * chunkSize;
            const end = Math.min(file.size, start + chunkSize);
            const slice = file.slice(start, end);
            const chunkUrl = `/api/library/files/chunk?id=${encodeURIComponent(
              initData.file.id,
            )}&part=${part}&total=${totalParts}&name=${encodeURIComponent(
              file.name,
            )}`;
            await uploadRawChunkWithProgress(chunkUrl, slice, (loaded) => {
              const progress = Math.min(
                100,
                Math.round(((uploadedBytes + loaded) / totalSize) * 100),
              );
              setUploadingQueue((prev) =>
                prev.map((item) =>
                  item.id === tempId ? { ...item, progress } : item,
                ),
              );
            });
            uploadedBytes += slice.size;
            const progress = Math.min(
              100,
              Math.round((uploadedBytes / totalSize) * 100),
            );
            setUploadingQueue((prev) =>
              prev.map((item) =>
                item.id === tempId ? { ...item, progress } : item,
              ),
            );
          }

          const saveRes = await fetch("/api/library/files", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(initData.file),
          });
          const saveData = (await saveRes.json().catch(() => ({}))) as {
            file?: StoredLibraryFile;
            error?: string;
          };
          if (!saveRes.ok || !saveData.file) {
            throw new Error(
              saveData.error || `Không thể lưu thông tin tệp "${file.name}".`,
            );
          }
          setStoredFiles((prev) => [saveData.file!, ...prev]);
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : `Lỗi khi tải lên "${file.name}".`;
          setDownloadError(msg);
        } finally {
          setUploadingQueue((prev) => prev.filter((item) => item.id !== tempId));
        }
      }
    },
    [user, onOpenAuth],
  );

  const handleDownloadStoredFile = useCallback(
    async (item: StoredLibraryFile) => {
      setDownloadError(null);
      setDownloadingId(item.id);
      try {
        const a = document.createElement("a");
        a.href = `/api/library/files/${encodeURIComponent(item.id)}?download=1`;
        a.download = item.name;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();

        setDownloadedId(item.id);
        window.setTimeout(() => {
          setDownloadedId((cur) => (cur === item.id ? null : cur));
        }, 2000);
      } catch (err) {
        setDownloadError(
          err instanceof Error
            ? err.message
            : `Không thể tải xuống "${item.name}".`,
        );
      } finally {
        setDownloadingId(null);
      }
    },
    [],
  );

  const handleDeleteStoredFile = useCallback(
    async (item: StoredLibraryFile) => {
      setDownloadError(null);
      setDeletingStorageId(item.id);
      try {
        const res = await fetch(
          `/api/library/files/${encodeURIComponent(item.id)}`,
          { method: "DELETE" },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(data.error || `Không thể xóa "${item.name}".`);
        }
        setStoredFiles((prev) => prev.filter((f) => f.id !== item.id));
      } catch (err) {
        setDownloadError(
          err instanceof Error ? err.message : `Không thể xóa "${item.name}".`,
        );
      } finally {
        setDeletingStorageId(null);
      }
    },
    [],
  );

  const handleStorageDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDraggingStorage) setIsDraggingStorage(true);
  };

  const handleStorageDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingStorage(false);
  };

  const handleStorageDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingStorage(false);
    if (e.dataTransfer?.files?.length) {
      void handleUploadStorageFiles(e.dataTransfer.files);
    }
  };

  useEffect(() => {
    if (!previewDoc && !lightboxMedia) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPreviewDoc(null);
        setLightboxMedia(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [previewDoc, lightboxMedia]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredDocs = useMemo(() => {
    if (!normalizedQuery) return documents;
    return documents.filter(
      (doc) =>
        doc.name.toLowerCase().includes(normalizedQuery) ||
        (doc.title && doc.title.toLowerCase().includes(normalizedQuery)) ||
        doc.extension.toLowerCase().includes(normalizedQuery) ||
        doc.conversationTitle.toLowerCase().includes(normalizedQuery),
    );
  }, [documents, normalizedQuery]);

  const filteredMedia = useMemo(() => {
    if (!normalizedQuery) return media;
    return media.filter(
      (item) =>
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.conversationTitle.toLowerCase().includes(normalizedQuery),
    );
  }, [media, normalizedQuery]);

  const filteredImages = useMemo(
    () => filteredMedia.filter((m) => m.mediaType === "image"),
    [filteredMedia],
  );
  const filteredAudios = useMemo(
    () => filteredMedia.filter((m) => m.mediaType === "audio"),
    [filteredMedia],
  );

  const filteredStoredFiles = useMemo(() => {
    if (!normalizedQuery) return storedFiles;
    return storedFiles.filter((f) =>
      f.name.toLowerCase().includes(normalizedQuery),
    );
  }, [storedFiles, normalizedQuery]);

  const totalCount = storedFiles.length + documents.length + media.length;
  const visibleDocs =
    filter === "all" && !docsExpanded && !normalizedQuery
      ? filteredDocs.slice(0, DOC_COLLAPSE_LIMIT)
      : filteredDocs;
  const showStorageSection =
    filter === "storage" ||
    (filter === "all" &&
      (filteredStoredFiles.length > 0 || uploadingQueue.length > 0));
  const showDocsSection =
    (filter === "all" || filter === "documents") && filteredDocs.length > 0;
  const showMediaSection =
    (filter === "all" || filter === "media") && filteredMedia.length > 0;
  const hasVisibleResults =
    filter === "storage" ? true : showStorageSection || showDocsSection || showMediaSection;

  const handleDownloadDoc = useCallback(async (item: LibraryDocumentItem) => {
    if (!item.dataUrl && item.content === undefined) return;
    setDownloadError(null);
    setDownloadingId(item.id);
    try {
      if (item.dataUrl) {
        const res = await fetch(item.dataUrl);
        const blob = await res.blob();
        triggerBlobDownload(blob, item.name);
      } else if (item.isBinaryGenerated) {
        const res = await fetch("/api/generate-file", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: item.name,
            title: item.title,
            content: item.content,
          }),
        });
        if (!res.ok) {
          let message = `Không thể tạo tệp ${item.name}.`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) message = errJson.error;
          } catch {
            // Keep default error
          }
          setDownloadError(message);
          return;
        }
        const blob = await res.blob();
        triggerBlobDownload(blob, item.name);
      } else {
        const isCsv = item.extension.toLowerCase() === "csv";
        const content = item.content ?? "";
        const payload = isCsv ? `\uFEFF${content}` : content;
        const mime = item.mimeType || getMimeForExtension(item.extension);
        triggerBlobDownload(new Blob([payload], { type: mime }), item.name);
      }
      setDownloadedId(item.id);
      window.setTimeout(() => {
        setDownloadedId((cur) => (cur === item.id ? null : cur));
      }, 2000);
    } catch {
      setDownloadError("Lỗi mạng khi tạo tệp tải xuống.");
    } finally {
      setDownloadingId(null);
    }
  }, []);

  const handleDownloadMedia = useCallback(async (item: LibraryMediaItem) => {
    setDownloadError(null);
    setDownloadingId(item.id);
    try {
      if (item.src.startsWith("data:")) {
        const res = await fetch(item.src);
        const blob = await res.blob();
        triggerBlobDownload(blob, item.name);
      } else {
        const res = await fetch(item.src);
        if (!res.ok) throw new Error("fetch failed");
        const blob = await res.blob();
        triggerBlobDownload(blob, item.name);
      }
      setDownloadedId(item.id);
      window.setTimeout(() => {
        setDownloadedId((cur) => (cur === item.id ? null : cur));
      }, 2000);
    } catch {
      window.open(item.src, "_blank", "noopener,noreferrer");
    } finally {
      setDownloadingId(null);
    }
  }, []);

  const tabs: Array<{ id: LibraryFilter; label: string; count: number }> = [
    {
      id: "all",
      label: "Tất cả",
      count:
        filteredStoredFiles.length +
        filteredDocs.length +
        filteredMedia.length,
    },
    { id: "storage", label: "Lưu trữ", count: filteredStoredFiles.length },
    { id: "documents", label: "Tài liệu", count: filteredDocs.length },
    { id: "media", label: "Nội dung nghe nhìn", count: filteredMedia.length },
  ];

  return (
    <div
      className="chat-scroll flex flex-1 flex-col overflow-y-auto"
      onDragOver={handleStorageDragOver}
      onDragLeave={handleStorageDragLeave}
      onDrop={handleStorageDrop}
    >
      <div className="mx-auto w-full max-w-4xl px-4 pb-7 pt-14 sm:px-6 sm:pb-9 sm:pt-12">
        {/* Hidden raw file input (accepts any file type, zero re-encoding) */}
        <input
          ref={storageInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) {
              void handleUploadStorageFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />

        {/* Header */}
        <div className="mb-6 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)]">
                Thư viện
              </h1>
              {totalCount > 0 && (
                <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                  {totalCount}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  onOpenAuth?.("login");
                  return;
                }
                storageInputRef.current?.click();
              }}
              disabled={Boolean(user && !r2Configured)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Tải tệp lên</span>
            </button>
          </div>

          {isDraggingStorage && (
            <div className="rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-4 text-center text-xs font-medium text-[var(--ink-primary)]">
              Thả tệp vào đây để lưu nguyên bản lên Cloudflare R2 (giữ nguyên từng byte, tự xóa sau 30 ngày)
            </div>
          )}

          {/* Search & filter pills */}
          {(totalCount > 0 || user) && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                {tabs.map((tab) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`text-[11px] ${
                          active ? "opacity-80" : "text-[var(--ink-muted)]"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm kiếm tài liệu, hình ảnh…"
                  aria-label="Tìm kiếm trong thư viện"
                  className="w-full rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] py-1.5 pl-8 pr-8 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Xóa tìm kiếm"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {downloadError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span>{downloadError}</span>
              <button
                type="button"
                onClick={() => setDownloadError(null)}
                className="cursor-pointer opacity-70 hover:opacity-100"
                aria-label="Đóng thông báo lỗi"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Empty state */}
        {!hasVisibleResults ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 px-6 py-16 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]">
              {totalCount === 0 ? (
                <LayoutGrid className="h-5 w-5" />
              ) : (
                <Search className="h-5 w-5" />
              )}
            </div>
            <h2 className="text-sm font-medium text-[var(--ink-primary)]">
              {totalCount === 0
                ? "Thư viện đang trống"
                : "Không tìm thấy mục nào phù hợp"}
            </h2>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--ink-muted)]">
              {totalCount === 0
                ? "Các tệp tài liệu bạn đính kèm, tệp do AI tạo và hình ảnh/âm thanh trong cuộc trò chuyện sẽ tự động xuất hiện ở đây."
                : "Thử thay đổi từ khóa tìm kiếm hoặc chuyển sang bộ lọc khác."}
            </p>
            {totalCount === 0 ? (
              <button
                type="button"
                onClick={onNewChat}
                className="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Cuộc trò chuyện mới</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
                className="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                <span>Xóa bộ lọc</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-9">
            {/* Raw R2 Storage section */}
            {showStorageSection && (
              <section aria-labelledby="library-storage-heading">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-[var(--ink-secondary)]" />
                    <h2
                      id="library-storage-heading"
                      className="text-sm font-semibold text-[var(--ink-primary)]"
                    >
                      Lưu trữ (R2 · 30 ngày)
                    </h2>
                    <span className="text-xs text-[var(--ink-muted)]">
                      {filteredStoredFiles.length}
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    Lưu nguyên bản 100% (không nén/re-encode) · Tự xóa sau 30 ngày
                  </span>
                </div>

                {!user ? (
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 px-6 py-10 text-center">
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Đăng nhập để lưu trữ tệp riêng theo tài khoản trên Cloudflare R2 (tối đa 500 MB/tệp).
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenAuth?.("login")}
                      className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <span>Đăng nhập</span>
                    </button>
                  </div>
                ) : !r2Configured ? (
                  <div className="rounded-2xl border border-amber-300/70 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    Cloudflare R2 chưa cấu hình khóa truy cập (`R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`). Vui lòng hoàn tất cấu hình trên Vercel.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {/* Active uploads */}
                    {uploadingQueue.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-[var(--ink-primary)]">
                                {item.name}
                              </div>
                              <div className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                                Đang tải nguyên bản · {formatBytes(item.size)} ·{" "}
                                {item.progress}%
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      </div>
                    ))}

                    {storageLoading && storedFiles.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 py-8 text-xs text-[var(--ink-muted)]">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Đang tải danh sách tệp…</span>
                      </div>
                    ) : filteredStoredFiles.length === 0 &&
                      uploadingQueue.length === 0 ? (
                      <div
                        onClick={() => storageInputRef.current?.click()}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            storageInputRef.current?.click();
                          }
                        }}
                        className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)]/50 px-6 py-10 text-center transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]/40"
                      >
                        <Upload className="mb-2.5 h-5 w-5 text-[var(--ink-muted)]" />
                        <p className="text-xs font-medium text-[var(--ink-primary)]">
                          {normalizedQuery
                            ? "Không tìm thấy tệp lưu trữ phù hợp"
                            : "Chưa có tệp nào — bấm hoặc kéo thả để tải lên"}
                        </p>
                        <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                          Mọi định dạng (kể cả .zip đổi đuôi .png) đều giữ nguyên từng byte · Tối đa 500 MB/tệp · Lưu 30 ngày
                        </p>
                      </div>
                    ) : (
                      filteredStoredFiles.map((item) => {
                        const isDownloading = downloadingId === item.id;
                        const isDownloaded = downloadedId === item.id;
                        const isDeleting = deletingStorageId === item.id;
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3.5 transition-colors hover:border-[var(--border-strong)]"
                          >
                            <div className="flex min-w-0 items-center gap-3.5">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-primary)]">
                                <AttachmentIcon
                                  name={item.name}
                                  className="h-4.5 w-4.5"
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium text-[var(--ink-primary)]">
                                  {item.name}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-muted)]">
                                  <span>{formatLibraryDate(item.createdAt)}</span>
                                  <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.2 font-mono text-[10px] font-medium text-[var(--ink-secondary)]">
                                    {getFileExtension(item.name)}
                                  </span>
                                  <span>{formatBytes(item.size)}</span>
                                  <span>·</span>
                                  <span>{getRemainingDaysLabel(item.expiresAt)}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDownloadStoredFile(item)}
                                disabled={isDownloading}
                                aria-label={`Tải xuống nguyên bản ${item.name}`}
                                title="Tải xuống nguyên bản"
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] disabled:cursor-wait disabled:opacity-60"
                              >
                                {isDownloading ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : isDownloaded ? (
                                  <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Download className="h-4 w-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteStoredFile(item)}
                                disabled={isDeleting}
                                aria-label={`Xóa ${item.name}`}
                                title="Xóa tệp"
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:cursor-wait disabled:opacity-60 dark:hover:text-rose-400"
                              >
                                {isDeleting ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Documents section */}
            {showDocsSection && (
              <section aria-labelledby="library-docs-heading">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2
                      id="library-docs-heading"
                      className="text-sm font-semibold text-[var(--ink-primary)]"
                    >
                      Tài liệu
                    </h2>
                    <span className="text-xs text-[var(--ink-muted)]">
                      {filteredDocs.length}
                    </span>
                  </div>
                  {filter === "all" &&
                    !normalizedQuery &&
                    filteredDocs.length > DOC_COLLAPSE_LIMIT && (
                      <button
                        type="button"
                        onClick={() => setDocsExpanded((v) => !v)}
                        aria-label={
                          docsExpanded
                            ? "Thu gọn danh sách tài liệu"
                            : "Xem tất cả tài liệu"
                        }
                        title={
                          docsExpanded ? "Thu gọn" : `Xem tất cả (${filteredDocs.length})`
                        }
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                      >
                        {docsExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                    )}
                </div>

                <div className="space-y-2.5">
                  {visibleDocs.map((doc) => {
                    const extLabel = doc.extension
                      ? doc.extension.toUpperCase()
                      : "FILE";
                    const sizeLabel = formatBytes(doc.size);
                    const isDownloading = downloadingId === doc.id;
                    const isDownloaded = downloadedId === doc.id;
                    const hasPreview = Boolean(doc.content && doc.content.trim());

                    return (
                      <div
                        key={doc.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (hasPreview) {
                            setPreviewDoc(doc);
                          } else {
                            onOpenConversation(doc.conversationId);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            if (hasPreview) {
                              setPreviewDoc(doc);
                            } else {
                              onOpenConversation(doc.conversationId);
                            }
                          }
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3.5 transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]/50"
                      >
                        <div className="flex min-w-0 items-center gap-3.5">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-primary)]">
                            <AttachmentIcon name={doc.name} className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-[var(--ink-primary)]">
                              {doc.title || doc.name}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-muted)]">
                              <span>{formatLibraryDate(doc.createdAt)}</span>
                              <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.2 font-mono text-[10px] font-medium text-[var(--ink-secondary)]">
                                {extLabel}
                              </span>
                              <span>
                                {doc.source === "generated" ? "AI tạo" : "Đính kèm"}
                              </span>
                              {doc.summary && <span>{doc.summary}</span>}
                              {sizeLabel && <span>{sizeLabel}</span>}
                              <span className="truncate max-w-[180px] sm:max-w-[260px]">
                                · {doc.conversationTitle}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {hasPreview && (
                            <button
                              type="button"
                              onClick={() => setPreviewDoc(doc)}
                              aria-label={`Xem trước ${doc.name}`}
                              title="Xem trước"
                              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                          )}
                          {(doc.dataUrl || doc.content !== undefined) && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadDoc(doc)}
                              disabled={isDownloading}
                              aria-label={`Tải xuống ${doc.name}`}
                              title="Tải xuống"
                              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] disabled:cursor-wait disabled:opacity-60"
                            >
                              {isDownloading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : isDownloaded ? (
                                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Download className="h-4 w-4" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenConversation(doc.conversationId)}
                            aria-label={`Mở cuộc trò chuyện ${doc.conversationTitle}`}
                            title="Mở cuộc trò chuyện"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                          >
                            <ArrowUpRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Media section */}
            {showMediaSection && (
              <section aria-labelledby="library-media-heading">
                <div className="mb-3 flex items-center gap-2">
                  <h2
                    id="library-media-heading"
                    className="text-sm font-semibold text-[var(--ink-primary)]"
                  >
                    Nội dung nghe nhìn
                  </h2>
                  <span className="text-xs text-[var(--ink-muted)]">
                    {filteredMedia.length}
                  </span>
                </div>

                {filteredImages.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {filteredImages.map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => setLightboxMedia(img)}
                        className="group relative aspect-square cursor-pointer overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-left transition-colors hover:border-[var(--border-strong)]"
                        title={img.name}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={img.src}
                          alt={img.name}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-2.5 opacity-0 transition-opacity group-hover:opacity-100">
                          <div className="truncate text-xs font-medium text-white">
                            {img.name}
                          </div>
                          <div className="truncate text-[10px] text-white/75">
                            {formatLibraryDate(img.createdAt)}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {filteredAudios.length > 0 && (
                  <div
                    className={`space-y-2.5 ${filteredImages.length > 0 ? "mt-4" : ""}`}
                  >
                    {filteredAudios.map((audio) => {
                      const isDownloading = downloadingId === audio.id;
                      const isDownloaded = downloadedId === audio.id;
                      return (
                        <div
                          key={audio.id}
                          className="flex flex-col gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-primary)]">
                              <AttachmentIcon
                                name={audio.name}
                                kind="audio"
                                className="h-4.5 w-4.5"
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-[var(--ink-primary)]">
                                {audio.name}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                                {formatLibraryDate(audio.createdAt)} ·{" "}
                                {audio.conversationTitle}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <audio
                              controls
                              src={audio.src}
                              className="h-8 w-full sm:w-52"
                            />
                            <button
                              type="button"
                              onClick={() => void handleDownloadMedia(audio)}
                              disabled={isDownloading}
                              aria-label={`Tải xuống ${audio.name}`}
                              title="Tải xuống"
                              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                            >
                              {isDownloading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : isDownloaded ? (
                                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Download className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onOpenConversation(audio.conversationId)
                              }
                              aria-label={`Mở cuộc trò chuyện ${audio.conversationTitle}`}
                              title="Mở cuộc trò chuyện"
                              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                            >
                              <ArrowUpRight className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>

      {/* Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          <div
            className="fixed inset-0 bg-black/55"
            onClick={() => setPreviewDoc(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Xem trước ${previewDoc.name}`}
            className="relative z-10 flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-popover)]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-primary)]">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                    {previewDoc.title || previewDoc.name}
                  </h3>
                  <p className="truncate text-xs text-[var(--ink-muted)]">
                    {previewDoc.name} · {formatLibraryDate(previewDoc.createdAt)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const id = previewDoc.conversationId;
                    setPreviewDoc(null);
                    onOpenConversation(id);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Mở cuộc trò chuyện</span>
                </button>
                {(previewDoc.dataUrl || previewDoc.content !== undefined) && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadDoc(previewDoc)}
                    disabled={downloadingId === previewDoc.id}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
                  >
                    {downloadingId === previewDoc.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Tải xuống</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  aria-label="Đóng xem trước"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="chat-scroll flex-1 overflow-auto bg-[var(--surface-code-body)] p-5">
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--ink-primary)]">
                {previewDoc.content || "Không có nội dung xem trước."}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxMedia && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setLightboxMedia(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lightboxMedia.name}
            className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-popover)]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <ImageIcon className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[var(--ink-primary)]">
                    {lightboxMedia.name}
                  </div>
                  <div className="truncate text-[11px] text-[var(--ink-muted)]">
                    {formatLibraryDate(lightboxMedia.createdAt)} ·{" "}
                    {lightboxMedia.conversationTitle}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const id = lightboxMedia.conversationId;
                    setLightboxMedia(null);
                    onOpenConversation(id);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Mở cuộc trò chuyện</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadMedia(lightboxMedia)}
                  disabled={downloadingId === lightboxMedia.id}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {downloadingId === lightboxMedia.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>Tải xuống</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxMedia(null)}
                  aria-label="Đóng ảnh"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-1 items-center justify-center overflow-auto bg-[var(--surface-subtle)] p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxMedia.src}
                alt={lightboxMedia.name}
                className="max-h-[72vh] w-auto max-w-full rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
