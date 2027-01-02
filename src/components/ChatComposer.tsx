"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import {
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import { upload } from "@vercel/blob/client";
import type {
  MessageAttachment,
  ModelInfo,
  ReasoningEffort,
} from "@/types/chat";

const EFFORT_SLIDER_STOPS: Array<{
  value: Exclude<ReasoningEffort, "default">;
  label: string;
}> = [
  { value: "none", label: "Tắt" },
  { value: "low", label: "Thấp" },
  { value: "medium", label: "Vừa" },
  { value: "high", label: "Cao" },
];

function getEffortDisplayLabel(effort: ReasoningEffort): string {
  if (effort === "default") return "Mặc định";
  return EFFORT_SLIDER_STOPS.find((s) => s.value === effort)?.label || "Mặc định";
}

function formatCompactModelName(modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed) return "";
  const parts = trimmed.split("/");
  return parts[parts.length - 1] || trimmed;
}

function formatInlineQuotePreview(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= 24) return singleLine;
  return `${singleLine.slice(0, 24).trimEnd()}...`;
}

function createQuoteTokenElement(fullText: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.contentEditable = "false";
  span.dataset.quoteToken = "true";
  span.dataset.quoteText = fullText;
  span.title = fullText;
  span.className =
    "inline-flex items-baseline gap-1 align-baseline font-medium text-sky-500 dark:text-sky-400 select-none cursor-default";

  const quoteMark = document.createElement("span");
  quoteMark.setAttribute("aria-hidden", "true");
  quoteMark.className = "font-serif text-[16px] leading-none";
  quoteMark.textContent = "\u201C";

  const label = document.createElement("span");
  label.textContent = formatInlineQuotePreview(fullText);

  span.appendChild(quoteMark);
  span.appendChild(label);
  return span;
}

function serializeEditorContent(root: HTMLElement): string {
  const out: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    if (el.tagName === "BR") {
      out.push("\n");
      return;
    }
    if (el.dataset.quoteToken === "true") {
      const q = el.dataset.quoteText ?? "";
      if (!q.includes("\n") && q.length <= 120) {
        out.push(`\u201C${q}\u201D`);
      } else {
        const quoted = q
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n");
        out.push(`\n${quoted}\n`);
      }
      return;
    }

    const isBlock = el.tagName === "DIV" || el.tagName === "P";
    if (isBlock && el !== root && out.length > 0 && !out[out.length - 1].endsWith("\n")) {
      out.push("\n");
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
  };

  walk(root);
  return out.join("").replace(/\u00a0/g, " ").trim();
}

function moveCaretToEnd(el: HTMLElement) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}
import { createId } from "@/lib/storage";
import { formatFileSize } from "@/lib/api-utils";
import {
  filterSlashCommands,
  type SlashCommandDef,
} from "@/lib/slash-commands";
import { AttachmentIcon } from "./AttachmentIcon";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 1 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

const ACCEPTED_TYPES =
  "image/*,.pdf,.docx,.xlsx,.xls,.ods,.pptx,.zip,.odt,.epub,.rtf,.ipynb,.mp3,.wav,audio/mpeg,audio/wav,application/zip,application/x-zip-compressed,application/epub+zip,application/rtf,text/rtf,.txt,.md,.mdx,.rst,.tex,.json,.jsonl,.ndjson,.csv,.tsv,.js,.mjs,.cjs,.ts,.mts,.cts,.tsx,.jsx,.py,.html,.htm,.css,.scss,.sass,.less,.xml,.svg,.yaml,.yml,.toml,.ini,.cfg,.conf,.properties,.sql,.log,.sh,.zsh,.bash,.fish,.bat,.cmd,.ps1,.env,.go,.rs,.java,.kt,.kts,.scala,.swift,.dart,.rb,.php,.cs,.cshtml,.razor,.vb,.c,.cc,.cpp,.cxx,.h,.hpp,.hh,.lua,.pl,.r,.vue,.svelte,.astro,.graphql,.gql,.prisma,.proto,.tf,.hcl,.srt,.vtt,.diff,.patch,.csproj,.sln,.gradle,.cmake";

function isDocumentFile(file: File): boolean {
  if (/\.(pdf|docx|xlsx|xls|ods|pptx|zip|odt|epub|rtf|ipynb)$/i.test(file.name)) {
    return true;
  }
  return [
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/zip",
    "application/x-zip-compressed",
    "multipart/x-zip",
    "application/vnd.oasis.opendocument.text",
    "application/epub+zip",
    "application/rtf",
    "text/rtf",
    "application/x-ipynb+json",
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

const SPECIAL_TEXT_BASENAME_RE =
  /^(Dockerfile|Makefile|Procfile|Jenkinsfile|Vagrantfile|\.gitignore|\.dockerignore|\.editorconfig|\.npmrc|\.prettierrc|\.eslintrc|\.env(\.[a-z0-9_-]+)?)$/i;

function isTextFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  if (
    [
      "application/json",
      "application/xml",
      "application/javascript",
      "application/x-yaml",
      "application/toml",
      "image/svg+xml",
    ].includes(file.type)
  ) {
    return true;
  }
  if (SPECIAL_TEXT_BASENAME_RE.test(file.name)) return true;
  return /\.(txt|md|mdx|rst|tex|json|jsonl|ndjson|csv|tsv|js|mjs|cjs|ts|mts|cts|tsx|jsx|py|html|htm|css|scss|sass|less|xml|svg|yaml|yml|toml|ini|cfg|conf|properties|sql|log|sh|zsh|bash|fish|bat|cmd|ps1|env|go|rs|java|kt|kts|scala|swift|dart|rb|php|cs|cshtml|razor|vb|c|cc|cpp|cxx|h|hpp|hh|lua|pl|r|vue|svelte|astro|graphql|gql|prisma|proto|tf|hcl|srt|vtt|diff|patch|csproj|sln|gradle|cmake)$/i.test(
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

async function uploadFileToBlob(file: File): Promise<string | null> {
  try {
    const safeName = (file.name || "file")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "file";
    const blob = await upload(`uploads/${safeName}`, file, {
      access: "public",
      handleUploadUrl: "/api/upload",
    });
    return blob.url;
  } catch {
    return null;
  }
}

export function ChatComposer({
  isStreaming,
  onSend,
  onStop,
  focusTrigger,
  externalDraft,
  incomingQuote,
  currentModel = "",
  fetchedModels = [],
  modelsLoading = false,
  onSelectModel,
  onRefreshModels,
  reasoningEffort = "default",
  onChangeReasoningEffort,
  compact = false,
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
  incomingQuote?: { id: number; text: string } | null;
  currentModel?: string;
  fetchedModels?: ModelInfo[];
  modelsLoading?: boolean;
  onSelectModel?: (model: string) => void;
  onRefreshModels?: () => void;
  reasoningEffort?: ReasoningEffort;
  onChangeReasoningEffort?: (next: ReasoningEffort) => void;
  compact?: boolean;
}) {
  const [hasContent, setHasContent] = useState(false);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [effortMenuOpen, setEffortMenuOpen] = useState(false);
  const [popoverView, setPopoverView] = useState<"effort" | "models">("effort");
  const effortMenuRef = useRef<HTMLDivElement>(null);
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [parsingFiles, setParsingFiles] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const lastRangeRef = useRef<Range | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const saveSelectionRange = useCallback(() => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      lastRangeRef.current = range.cloneRange();
    }
  }, []);

  const syncEditorState = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const hasQuote = Boolean(el.querySelector('[data-quote-token="true"]'));
    const text = (el.textContent ?? "").replace(/\u00a0/g, " ").trim();
    if (!hasQuote && !text) {
      if (el.innerHTML !== "") {
        el.innerHTML = "";
      }
      setHasContent(false);
      setSlashQuery(null);
      setSlashDismissed(false);
      setSlashActiveIndex(0);
      return;
    }
    setHasContent(true);

    const rawText = (el.textContent ?? "").replace(/\u00a0/g, " ");
    if (!hasQuote && /^\/[a-zA-Z0-9_-]*$/.test(rawText)) {
      setSlashQuery(rawText);
      setSlashDismissed(false);
      setSlashActiveIndex(0);
    } else {
      setSlashQuery(null);
    }
  }, []);

  const slashMatches =
    slashQuery !== null && !slashDismissed
      ? filterSlashCommands(slashQuery, compact)
      : [];

  const selectSlashCommand = useCallback(
    (cmd: SlashCommandDef) => {
      const el = editorRef.current;
      setSlashQuery(null);
      setSlashDismissed(true);
      setSlashActiveIndex(0);
      if (!cmd.takesArgs) {
        if (el) el.innerHTML = "";
        lastRangeRef.current = null;
        setHasContent(false);
        setErrorMsg(null);
        onSend(cmd.name, []);
        return;
      }
      if (!el) return;
      el.textContent = `${cmd.name} `;
      el.focus();
      moveCaretToEnd(el);
      saveSelectionRange();
      setHasContent(true);
    },
    [onSend, saveSelectionRange],
  );

  useEffect(() => {
    if (!effortMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        effortMenuRef.current &&
        !effortMenuRef.current.contains(e.target as Node)
      ) {
        setEffortMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEffortMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [effortMenuOpen]);

  useEffect(() => {
    if (focusTrigger && focusTrigger > 0) {
      const el = editorRef.current;
      if (el) {
        el.focus();
        moveCaretToEnd(el);
        saveSelectionRange();
      }
    }
  }, [focusTrigger, saveSelectionRange]);

  useEffect(() => {
    if (!incomingQuote) return;
    const cleaned = incomingQuote.text.trim();
    if (!cleaned) return;
    const el = editorRef.current;
    if (!el) return;

    const token = createQuoteTokenElement(cleaned);
    const trailingSpace = document.createTextNode(" ");

    const sel = window.getSelection();
    let range: Range | null = null;
    if (
      lastRangeRef.current &&
      el.contains(lastRangeRef.current.commonAncestorContainer)
    ) {
      range = lastRangeRef.current.cloneRange();
    }

    el.focus();
    if (range) {
      range.deleteContents();
      const prevNode = range.startContainer;
      if (
        prevNode.nodeType === Node.TEXT_NODE &&
        range.startOffset > 0 &&
        !/\s/.test((prevNode.nodeValue ?? "")[range.startOffset - 1] ?? "")
      ) {
        range.insertNode(document.createTextNode(" "));
        range.collapse(false);
      }
      range.insertNode(trailingSpace);
      range.insertNode(token);
      range.setStartAfter(trailingSpace);
      range.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(range);
      lastRangeRef.current = range.cloneRange();
    } else {
      const lastText = el.lastChild;
      if (
        lastText &&
        lastText.nodeType === Node.TEXT_NODE &&
        !/\s$/.test(lastText.nodeValue ?? "")
      ) {
        el.appendChild(document.createTextNode(" "));
      } else if (
        lastText &&
        lastText.nodeType === Node.ELEMENT_NODE &&
        (lastText as HTMLElement).dataset.quoteToken === "true"
      ) {
        el.appendChild(document.createTextNode(" "));
      }
      el.appendChild(token);
      el.appendChild(trailingSpace);
      const afterRange = document.createRange();
      afterRange.setStartAfter(trailingSpace);
      afterRange.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(afterRange);
      lastRangeRef.current = afterRange.cloneRange();
    }

    syncEditorState();
  }, [incomingQuote, syncEditorState]);

  useEffect(() => {
    if (!externalDraft) return;
    setAttachments(externalDraft.attachments ?? []);
    setErrorMsg(null);
    window.requestAnimationFrame(() => {
      const el = editorRef.current;
      if (!el) return;
      el.textContent = externalDraft.text;
      el.focus();
      moveCaretToEnd(el);
      saveSelectionRange();
      syncEditorState();
    });
  }, [externalDraft, saveSelectionRange, syncEditorState]);

  const parseDocumentOnServer = useCallback(async (file: File) => {
    const tempId = createId();
    setParsingFiles((prev) => [...prev, { id: tempId, name: file.name }]);
    try {
      let res: Response;
      let blobUrl: string | null = null;

      // For files > 4 MB, upload straight to Vercel Blob first so /api/parse-file bypasses the 4.5 MB body limit
      if (file.size > 4 * 1024 * 1024) {
        blobUrl = await uploadFileToBlob(file);
        if (blobUrl) {
          res = await fetch("/api/parse-file", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              blobUrl,
              name: file.name,
              mimeType: file.type || "application/octet-stream",
              size: file.size,
            }),
          });
        } else {
          const formData = new FormData();
          formData.append("file", file);
          res = await fetch("/api/parse-file", {
            method: "POST",
            body: formData,
          });
        }
      } else {
        const formData = new FormData();
        formData.append("file", file);
        const blobUrlPromise = uploadFileToBlob(file);
        [res, blobUrl] = await Promise.all([
          fetch("/api/parse-file", {
            method: "POST",
            body: formData,
          }),
          blobUrlPromise,
        ]);
      }

      const dataUrl =
        blobUrl ??
        (file.size <= 4 * 1024 * 1024
          ? await readFileAsDataUrl(file).catch(() => undefined)
          : undefined);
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
          const tempId = createId();
          const imageName = file.name || "hinh-anh.png";
          setParsingFiles((prev) => [...prev, { id: tempId, name: imageName }]);
          docPromises.push(
            (async () => {
              try {
                const blobUrl = await uploadFileToBlob(file);
                const dataUrl = blobUrl ?? (await readFileAsDataUrl(file));
                setAttachments((prev) => [
                  ...prev,
                  {
                    id: createId(),
                    name: imageName,
                    mimeType: file.type,
                    kind: "image",
                    dataUrl,
                    size: file.size,
                  },
                ]);
              } catch {
                setErrorMsg(`Không thể đọc tệp ảnh "${imageName}".`);
              } finally {
                setParsingFiles((prev) =>
                  prev.filter((item) => item.id !== tempId),
                );
              }
            })(),
          );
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
          const tempId = createId();
          setParsingFiles((prev) => [...prev, { id: tempId, name: file.name }]);
          docPromises.push(
            (async () => {
              try {
                const blobUrl = await uploadFileToBlob(file);
                const dataUrl = blobUrl ?? (await readFileAsDataUrl(file));
                setAttachments((prev) => [
                  ...prev,
                  {
                    id: createId(),
                    name: file.name,
                    mimeType:
                      file.type ||
                      (audioFormat === "wav" ? "audio/wav" : "audio/mpeg"),
                    kind: "audio",
                    audioFormat,
                    dataUrl,
                    size: file.size,
                  },
                ]);
              } catch {
                setErrorMsg(`Không thể đọc tệp âm thanh "${file.name}".`);
              } finally {
                setParsingFiles((prev) =>
                  prev.filter((item) => item.id !== tempId),
                );
              }
            })(),
          );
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
    const el = editorRef.current;
    const finalMessage = el ? serializeEditorContent(el) : "";
    if (!finalMessage && attachments.length === 0) return;
    onSend(finalMessage, attachments);
    if (el) {
      el.innerHTML = "";
    }
    lastRangeRef.current = null;
    setHasContent(false);
    setSlashQuery(null);
    setSlashDismissed(false);
    setSlashActiveIndex(0);
    setAttachments([]);
    setErrorMsg(null);
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (items) {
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
        return;
      }
    }
    e.preventDefault();
    const plain = e.clipboardData?.getData("text/plain") ?? "";
    if (!plain) return;
    const inserted = document.execCommand?.("insertText", false, plain);
    if (!inserted) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const textNode = document.createTextNode(plain);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
    syncEditorState();
    saveSelectionRange();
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
    (hasContent || attachments.length > 0) && !isStreaming && !isParsing;

  return (
    <div
      className={
        compact
          ? "relative z-10 w-full shrink-0 px-3 pb-3 pt-2"
          : "relative z-10 mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 pt-2 sm:px-4"
      }
    >
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative rounded-[24px] border bg-[var(--surface-elevated)] shadow-[var(--shadow-composer)] transition-all ${
          isDragging
            ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/20"
            : "border-[var(--border-subtle)] focus-within:border-[var(--border-strong)]"
        }`}
      >
        {/* Slash command autocomplete menu */}
        {slashMatches.length > 0 && (
          <div
            role="listbox"
            aria-label="Lệnh nhanh"
            className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-[380px] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-[var(--shadow-popover)]"
          >
            <div className="px-2.5 pb-1 pt-1 text-[10px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              Lệnh nhanh
            </div>
            <ul className="space-y-0.5">
              {slashMatches.map((cmd, idx) => {
                const active = idx === slashActiveIndex;
                return (
                  <li key={cmd.name}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setSlashActiveIndex(idx)}
                      onClick={() => selectSlashCommand(cmd)}
                      className={`flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                        active
                          ? "bg-[var(--surface-hover)]"
                          : "hover:bg-[var(--surface-subtle)]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-sky-600 dark:text-sky-400">
                            {cmd.name}
                          </span>
                          {cmd.usage !== cmd.name && (
                            <span className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
                              {cmd.usage.slice(cmd.name.length).trim()}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                          {cmd.description}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {/* Attachment & parsing previews */}
        {(attachments.length > 0 || parsingFiles.length > 0) && (
          <div className="flex flex-wrap gap-2 px-4 pt-3">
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

        {/* Top row: full-width inline editor (supports inline quote tokens) */}
        <div className="relative px-4 pb-0.5 pt-2.5">
          {!hasContent && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-2.5 select-none text-[15px] leading-[1.5] text-[var(--ink-muted)]"
            >
              Hỏi bất cứ điều gì…
            </span>
          )}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="Nội dung tin nhắn"
            onInput={() => {
              syncEditorState();
              saveSelectionRange();
            }}
            onKeyUp={saveSelectionRange}
            onMouseUp={saveSelectionRange}
            onBlur={saveSelectionRange}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (slashMatches.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashActiveIndex((i) => (i + 1) % slashMatches.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashActiveIndex(
                    (i) => (i - 1 + slashMatches.length) % slashMatches.length,
                  );
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSlashDismissed(true);
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  const chosen =
                    slashMatches[slashActiveIndex] ?? slashMatches[0];
                  if (chosen) selectSlashCommand(chosen);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            className="chat-scroll block max-h-[138px] min-h-[23px] w-full overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-[15px] leading-[1.5] text-[var(--ink-primary)] focus:outline-none focus-visible:outline-none"
          />
        </div>

        {/* Bottom row: Codex-style toolbar */}
        <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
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

          {/* Left: Attach button */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Đính kèm ảnh, ZIP, PDF, Word, Excel, PowerPoint, EPUB, Notebook, mã nguồn hoặc âm thanh"
              title="Đính kèm tệp"
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            >
              <Plus className="h-4.5 w-4.5 stroke-[1.9]" />
            </button>
          </div>

          {/* Right: Combined Model + Thinking Effort pill & Send button */}
          <div className="flex min-w-0 items-center gap-1.5">
            {(onChangeReasoningEffort || onSelectModel) && (() => {
              const compactModel = formatCompactModelName(currentModel);
              const effortLabel = getEffortDisplayLabel(reasoningEffort);
              const isDefault = reasoningEffort === "default";
              const sliderIndex = isDefault
                ? 2
                : Math.max(
                    0,
                    EFFORT_SLIDER_STOPS.findIndex(
                      (s) => s.value === reasoningEffort,
                    ),
                  );
              const ratio = sliderIndex / 3;
              const thumbLeft = `calc(12px + (100% - 24px) * ${ratio})`;
              const fillWidth = `calc(24px + (100% - 24px) * ${ratio})`;

              return (
                <div ref={effortMenuRef} className="relative min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverView("effort");
                      setEffortMenuOpen((v) => !v);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={effortMenuOpen}
                    aria-label="Chọn mô hình và mức độ suy nghĩ"
                    title={
                      currentModel
                        ? `${currentModel} · ${effortLabel}`
                        : "Chọn mô hình và mức độ suy nghĩ"
                    }
                    className={`inline-flex max-w-[230px] cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition-colors sm:max-w-[280px] ${
                      effortMenuOpen
                        ? "bg-[var(--surface-hover)] text-[var(--ink-primary)]"
                        : "hover:bg-[var(--surface-hover)]/80"
                    }`}
                  >
                    <span className="truncate font-medium text-[var(--ink-primary)]">
                      {compactModel || "Chọn model"}
                    </span>
                    <span className="shrink-0 text-[var(--ink-muted)]">
                      {effortLabel}
                    </span>
                  </button>

                  {effortMenuOpen && (
                    <div
                      role="dialog"
                      aria-label="Chọn mức độ suy nghĩ và mô hình"
                      className="absolute bottom-full right-0 z-30 mb-2 w-[276px] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2.5 shadow-[var(--shadow-popover)]"
                    >
                      {popoverView === "effort" ? (
                        <div>
                          <div className="text-center text-[13px] font-semibold leading-tight text-[#0a84ff] dark:text-[#4ea8ff]">
                            {effortLabel}
                          </div>

                          <div className="mt-0.5 flex justify-center">
                            <button
                              type="button"
                              onClick={() => {
                                if (onSelectModel) {
                                  setPopoverView("models");
                                  if (
                                    fetchedModels.length === 0 &&
                                    onRefreshModels
                                  ) {
                                    onRefreshModels();
                                  }
                                }
                              }}
                              disabled={!onSelectModel}
                              title={currentModel || undefined}
                              className="inline-flex max-w-full cursor-pointer items-center gap-0.5 rounded-md px-1 py-0.5 text-[11px] leading-tight text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] disabled:cursor-default disabled:hover:bg-transparent"
                            >
                              <span className="truncate">
                                {compactModel || "Chọn mô hình"}
                              </span>
                              {onSelectModel && (
                                <ChevronRight className="h-3 w-3 shrink-0 opacity-75" />
                              )}
                            </button>
                          </div>

                          {onChangeReasoningEffort && (
                            <div className="mt-2.5">
                              <div className="relative flex h-6 w-full items-center rounded-full bg-[var(--surface-hover)]">
                                {/* Filled track */}
                                <div
                                  style={{ width: fillWidth }}
                                  className={`pointer-events-none absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-150 ${
                                    isDefault
                                      ? "bg-[#0a84ff]/35"
                                      : "bg-[#0a84ff]"
                                  }`}
                                />
                                {/* 4 stop dots */}
                                {EFFORT_SLIDER_STOPS.map((stop, idx) => {
                                  const dotRatio = idx / 3;
                                  const activeDot = idx <= sliderIndex;
                                  return (
                                    <span
                                      key={stop.value}
                                      aria-hidden="true"
                                      style={{
                                        left: `calc(12px + (100% - 24px) * ${dotRatio})`,
                                      }}
                                      className={`pointer-events-none absolute top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors ${
                                        activeDot
                                          ? "bg-white/50"
                                          : "bg-[var(--ink-muted)]/40"
                                      }`}
                                    />
                                  );
                                })}
                                {/* White circular thumb */}
                                <span
                                  aria-hidden="true"
                                  style={{ left: thumbLeft }}
                                  className="pointer-events-none absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-md ring-1 ring-black/10 transition-[left] duration-150"
                                />
                                {/* Accessible range input overlay */}
                                <input
                                  type="range"
                                  min={0}
                                  max={3}
                                  step={1}
                                  value={sliderIndex}
                                  aria-label="Thanh trượt mức độ suy nghĩ"
                                  aria-valuetext={effortLabel}
                                  onChange={(e) => {
                                    const nextIdx = Number(e.target.value);
                                    const stop = EFFORT_SLIDER_STOPS[nextIdx];
                                    if (stop) {
                                      onChangeReasoningEffort(stop.value);
                                    }
                                  }}
                                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setPopoverView("effort")}
                              className="inline-flex cursor-pointer items-center gap-0.5 rounded-md px-1 py-0.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                              <span>Quay lại</span>
                            </button>
                            {onRefreshModels && (
                              <button
                                type="button"
                                onClick={onRefreshModels}
                                disabled={modelsLoading}
                                aria-label="Tải lại danh sách model"
                                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${
                                    modelsLoading ? "animate-spin" : ""
                                  }`}
                                />
                              </button>
                            )}
                          </div>

                          <div className="chat-scroll max-h-52 space-y-0.5 overflow-y-auto">
                            {modelsLoading && fetchedModels.length === 0 ? (
                              <div className="flex items-center justify-center py-6 text-xs text-[var(--ink-muted)]">
                                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                Đang tải…
                              </div>
                            ) : fetchedModels.length === 0 ? (
                              <p className="py-5 text-center text-xs text-[var(--ink-muted)]">
                                Chưa có danh sách model.
                              </p>
                            ) : (
                              fetchedModels.map((m) => {
                                const selected = m.id === currentModel;
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => {
                                      onSelectModel?.(m.id);
                                      setPopoverView("effort");
                                    }}
                                    title={m.id}
                                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                                      selected
                                        ? "bg-[var(--surface-hover)] font-medium text-[var(--ink-primary)]"
                                        : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]/70 hover:text-[var(--ink-primary)]"
                                    }`}
                                  >
                                    <span className="truncate font-mono text-[11px]">
                                      {formatCompactModelName(m.id)}
                                    </span>
                                    {selected && (
                                      <Check className="h-3.5 w-3.5 shrink-0 text-[#0a84ff] dark:text-[#4ea8ff]" />
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Dừng tạo phản hồi"
                title="Dừng tạo phản hồi"
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--surface-main)] transition-opacity hover:opacity-90"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!canSend}
                aria-label="Gửi tin nhắn"
                title={isParsing ? "Đang xử lý tệp đính kèm…" : "Gửi tin nhắn"}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--surface-main)] transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:bg-[var(--surface-hover)] disabled:text-[var(--ink-muted)] disabled:opacity-100"
              >
                <ArrowUp className="h-4 w-4 stroke-[2.25]" />
              </button>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <p className="mt-1.5 px-3 text-center text-xs leading-relaxed text-rose-600 dark:text-rose-400">
          {errorMsg}
        </p>
      )}

      {!compact && (
        <p className="mt-2 text-center text-[11px] text-[var(--ink-muted)]">
          AI có thể mắc sai sót. Hãy kiểm tra các thông tin quan trọng.
        </p>
      )}
    </div>
  );
}
