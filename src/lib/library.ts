import type { Conversation } from "@/types/chat";
import {
  getFileExtension,
  isBinaryGeneratedFile,
  parseMessageSegments,
} from "./file-blocks";

export interface LibraryDocumentItem {
  id: string;
  source: "generated" | "attachment";
  name: string;
  title?: string;
  summary?: string;
  extension: string;
  dataUrl?: string;
  content?: string;
  mimeType?: string;
  size?: number;
  isBinaryGenerated: boolean;
  createdAt: number;
  conversationId: string;
  conversationTitle: string;
  messageId: string;
}

export interface LibraryMediaItem {
  id: string;
  mediaType: "image" | "audio";
  source: "attachment" | "markdown";
  name: string;
  src: string;
  mimeType?: string;
  size?: number;
  createdAt: number;
  conversationId: string;
  conversationTitle: string;
  messageId: string;
}

export interface LibraryData {
  documents: LibraryDocumentItem[];
  media: LibraryMediaItem[];
}

const MARKDOWN_IMAGE_REGEX = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

function isValidImageUrl(src: string): boolean {
  const trimmed = src.trim();
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:image/")
  );
}

export function extractLibraryItems(conversations: Conversation[]): LibraryData {
  const documents: LibraryDocumentItem[] = [];
  const media: LibraryMediaItem[] = [];

  for (const conv of conversations) {
    const convTitle = conv.title || "Cuộc trò chuyện mới";
    for (const msg of conv.messages) {
      const createdAt = msg.createdAt || conv.updatedAt || conv.createdAt;
      const seenImageSrcs = new Set<string>();

      if (Array.isArray(msg.attachments)) {
        for (const att of msg.attachments) {
          if (att.kind === "image" && att.dataUrl) {
            seenImageSrcs.add(att.dataUrl);
            media.push({
              id: `att-img-${conv.id}-${msg.id}-${att.id}`,
              mediaType: "image",
              source: "attachment",
              name: att.name || "Hình ảnh",
              src: att.dataUrl,
              mimeType: att.mimeType,
              size: att.size,
              createdAt,
              conversationId: conv.id,
              conversationTitle: convTitle,
              messageId: msg.id,
            });
          } else if (att.kind === "audio" && att.dataUrl) {
            media.push({
              id: `att-aud-${conv.id}-${msg.id}-${att.id}`,
              mediaType: "audio",
              source: "attachment",
              name: att.name || "Âm thanh",
              src: att.dataUrl,
              mimeType: att.mimeType,
              size: att.size,
              createdAt,
              conversationId: conv.id,
              conversationTitle: convTitle,
              messageId: msg.id,
            });
          } else {
            documents.push({
              id: `att-doc-${conv.id}-${msg.id}-${att.id}`,
              source: "attachment",
              name: att.name || "Tệp đính kèm",
              summary: att.summary,
              extension: getFileExtension(att.name || ""),
              dataUrl: att.dataUrl,
              content: att.textContent,
              mimeType: att.mimeType,
              size: att.size,
              isBinaryGenerated: false,
              createdAt,
              conversationId: conv.id,
              conversationTitle: convTitle,
              messageId: msg.id,
            });
          }
        }
      }

      if (msg.content) {
        const segments = parseMessageSegments(msg.content, false);
        let mdImgIndex = 0;

        for (const seg of segments) {
          if (seg.type === "file") {
            documents.push({
              id: `gen-doc-${conv.id}-${msg.id}-${seg.id}`,
              source: "generated",
              name: seg.name,
              title: seg.title,
              extension: getFileExtension(seg.name),
              content: seg.content,
              isBinaryGenerated: isBinaryGeneratedFile(seg.name),
              createdAt,
              conversationId: conv.id,
              conversationTitle: convTitle,
              messageId: msg.id,
            });
          } else if (seg.type === "markdown") {
            MARKDOWN_IMAGE_REGEX.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = MARKDOWN_IMAGE_REGEX.exec(seg.content)) !== null) {
              const alt = (match[1] || "").trim();
              const src = (match[2] || "").trim();
              if (!isValidImageUrl(src) || seenImageSrcs.has(src)) continue;
              seenImageSrcs.add(src);
              media.push({
                id: `md-img-${conv.id}-${msg.id}-${mdImgIndex++}`,
                mediaType: "image",
                source: "markdown",
                name: alt || "Hình ảnh",
                src,
                createdAt,
                conversationId: conv.id,
                conversationTitle: convTitle,
                messageId: msg.id,
              });
            }
          }
        }
      }
    }
  }

  documents.sort((a, b) => b.createdAt - a.createdAt);
  media.sort((a, b) => b.createdAt - a.createdAt);

  return { documents, media };
}

export function formatLibraryDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const day = date.getDate();
  const month = date.getMonth() + 1;
  const base = `${hours}:${minutes} ${day} thg ${month}`;
  if (date.getFullYear() !== now.getFullYear()) {
    return `${base}, ${date.getFullYear()}`;
  }
  return base;
}

export function formatBytes(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
