"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Bookmark } from "lucide-react";
import type { ChatMessage } from "@/types/chat";

const BOOKMARKS_STORAGE_KEY = "ai-chat-bookmarks-v1";

interface MinimapTurn {
  id: string;
  userPrompt: string;
  assistantPreview: string;
}

function stripMarkdownForPreview(text: string): string {
  if (!text) return "";
  return text
    .replace(/<ai-file\b([^>]*)>[\s\S]*?<\/ai-file>/gi, (_m, attrs: string) => {
      const nameMatch = /name\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(
        attrs,
      );
      const fileName = (nameMatch?.[1] || nameMatch?.[2] || nameMatch?.[3] || "tệp").trim();
      return `[Tệp: ${fileName}]`;
    })
    .replace(/<ai-file\b[^>]*>[\s\S]*$/gi, "[Đang tạo tệp…]")
    .replace(/```[\s\S]*?```/g, (block) => {
      const inner = block
        .replace(/^```[^\n]*\n?/, "")
        .replace(/\n?```$/, "")
        .trim();
      return inner ? inner.slice(0, 140) : "";
    })
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_m, alt: string) =>
      alt ? `[Ảnh: ${alt}]` : "[Ảnh]",
    )
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen).trimEnd()}…`;
}

function buildTurns(messages: ChatMessage[]): MinimapTurn[] {
  const turns: MinimapTurn[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role !== "user") continue;

    let userPrompt = stripMarkdownForPreview(msg.content);
    if (!userPrompt && msg.attachments && msg.attachments.length > 0) {
      userPrompt = `Đính kèm: ${msg.attachments.map((a) => a.name).join(", ")}`;
    }
    if (!userPrompt) {
      userPrompt = "Tin nhắn";
    }

    let assistantPreview = "";
    const next = messages[i + 1];
    if (next && next.role === "assistant") {
      assistantPreview = stripMarkdownForPreview(next.content);
      if (!assistantPreview && next.error) {
        assistantPreview = `Lỗi: ${next.error}`;
      }
    }

    turns.push({
      id: msg.id,
      userPrompt: truncateText(userPrompt, 140),
      assistantPreview: truncateText(
        assistantPreview || "Chưa có phản hồi.",
        260,
      ),
    });
  }
  return turns;
}

function loadAllBookmarks(): Record<string, string[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, string[]>;
  } catch {
    return {};
  }
}

function saveAllBookmarks(data: Record<string, string[]>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota errors
  }
}

export function ChatMinimap({
  conversationId,
  messages,
  scrollContainerRef,
}: {
  conversationId: string;
  messages: ChatMessage[];
  scrollContainerRef: RefObject<HTMLDivElement | null>;
}) {
  const turns = useMemo(() => buildTurns(messages), [messages]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [popoverTop, setPopoverTop] = useState(0);
  const [bookmarksByConv, setBookmarksByConv] = useState<
    Record<string, string[]>
  >(() => loadAllBookmarks());

  const railRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const bookmarkedIds = useMemo(
    () => new Set(bookmarksByConv[conversationId] || []),
    [bookmarksByConv, conversationId],
  );

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setHoveredIndex(null);
      closeTimerRef.current = null;
    }, 140);
  }, [cancelClose]);

  useEffect(() => {
    return () => cancelClose();
  }, [cancelClose]);

  // Track active turn while scrolling
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || turns.length < 2) return;

    let rafId = 0;
    const updateActive = () => {
      rafId = 0;
      const containerRect = container.getBoundingClientRect();
      const targetY = containerRect.top + containerRect.height * 0.35;

      let bestIdx = 0;
      for (let i = 0; i < turns.length; i++) {
        const el = container.querySelector(
          `[data-message-id="${turns[i].id}"]`,
        );
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= targetY) {
          bestIdx = i;
        } else {
          break;
        }
      }
      setActiveIndex(bestIdx);
    };

    const handleScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateActive);
      }
    };

    updateActive();
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scrollContainerRef, turns]);

  const handleToggleBookmark = useCallback(
    (turnId: string) => {
      setBookmarksByConv((prev) => {
        const current = new Set(prev[conversationId] || []);
        if (current.has(turnId)) {
          current.delete(turnId);
        } else {
          current.add(turnId);
        }
        const next: Record<string, string[]> = { ...prev };
        if (current.size === 0) {
          delete next[conversationId];
        } else {
          next[conversationId] = Array.from(current);
        }
        saveAllBookmarks(next);
        return next;
      });
    },
    [conversationId],
  );

  const handleJumpToTurn = useCallback(
    (turnId: string, index: number) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const el = container.querySelector(`[data-message-id="${turnId}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        setActiveIndex(index);
      }
    },
    [scrollContainerRef],
  );

  if (turns.length < 2) return null;

  const hoveredTurn = hoveredIndex !== null ? turns[hoveredIndex] : null;
  const hoveredIsBookmarked = hoveredTurn
    ? bookmarkedIds.has(hoveredTurn.id)
    : false;

  // Compute dynamic height/gap so long conversations still fit neatly
  const tickPaddingClass =
    turns.length > 36
      ? "py-[2px]"
      : turns.length > 22
        ? "py-[3px]"
        : "py-[4px]";

  return (
    <div className="pointer-events-none absolute bottom-28 left-3 top-16 z-20 hidden items-center lg:flex">
      <div
        ref={railRef}
        onMouseEnter={cancelClose}
        onMouseLeave={scheduleClose}
        className="pointer-events-auto relative flex max-h-[65vh] flex-col items-start justify-center py-2"
        aria-label="Điều hướng nhanh cuộc trò chuyện"
      >
        <div className="flex flex-col items-start">
          {turns.map((turn, idx) => {
            const isBookmarked = bookmarkedIds.has(turn.id);
            const isActive = idx === activeIndex;

            let widthPx = 7;
            let barClass = "bg-[var(--ink-muted)]/40";

            if (hoveredIndex !== null) {
              const dist = Math.abs(idx - hoveredIndex);
              if (dist === 0) {
                widthPx = 26;
                barClass = "bg-[var(--ink-primary)]";
              } else if (dist === 1) {
                widthPx = 18;
                barClass = isBookmarked
                  ? "bg-[var(--accent)]"
                  : "bg-[var(--ink-muted)]/90";
              } else if (dist === 2) {
                widthPx = 13;
                barClass = isBookmarked
                  ? "bg-[var(--accent)]/85"
                  : "bg-[var(--ink-muted)]/70";
              } else if (dist === 3) {
                widthPx = 9;
                barClass = isBookmarked
                  ? "bg-[var(--accent)]/80"
                  : "bg-[var(--ink-muted)]/55";
              } else {
                widthPx = 6;
                barClass = isBookmarked
                  ? "bg-[var(--accent)]/80"
                  : "bg-[var(--ink-muted)]/40";
              }
            } else if (isActive) {
              widthPx = 14;
              barClass = "bg-[var(--ink-primary)]/75";
            } else if (isBookmarked) {
              widthPx = 12;
              barClass = "bg-[var(--accent)]";
            }

            return (
              <button
                key={turn.id}
                type="button"
                onMouseEnter={(e) => {
                  cancelClose();
                  const railHeight = railRef.current?.offsetHeight || 200;
                  const rawTop =
                    e.currentTarget.offsetTop +
                    e.currentTarget.offsetHeight / 2;
                  const clampedTop = Math.max(
                    52,
                    Math.min(railHeight - 52, rawTop),
                  );
                  setPopoverTop(clampedTop);
                  setHoveredIndex(idx);
                }}
                onFocus={(e) => {
                  cancelClose();
                  const railHeight = railRef.current?.offsetHeight || 200;
                  const rawTop =
                    e.currentTarget.offsetTop +
                    e.currentTarget.offsetHeight / 2;
                  const clampedTop = Math.max(
                    52,
                    Math.min(railHeight - 52, rawTop),
                  );
                  setPopoverTop(clampedTop);
                  setHoveredIndex(idx);
                }}
                onClick={() => handleJumpToTurn(turn.id, idx)}
                aria-label={`Chuyển đến câu hỏi ${idx + 1}: ${turn.userPrompt}`}
                className={`flex cursor-pointer items-center pr-3 focus:outline-none ${tickPaddingClass}`}
              >
                <span
                  style={{ width: `${widthPx}px` }}
                  className={`block h-[2px] rounded-full transition-[width,background-color] duration-150 ease-out ${barClass}`}
                />
              </button>
            );
          })}
        </div>

        {/* Floating preview popover */}
        {hoveredTurn && hoveredIndex !== null && (
          <div
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            style={{ top: `${popoverTop}px` }}
            className="pointer-events-auto absolute left-9 w-72 -translate-y-1/2 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 shadow-[var(--shadow-popover)] sm:w-80"
          >
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => handleJumpToTurn(hoveredTurn.id, hoveredIndex)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left text-[13px] font-semibold text-[var(--ink-primary)] hover:underline"
              >
                {hoveredTurn.userPrompt}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleBookmark(hoveredTurn.id);
                }}
                aria-label={
                  hoveredIsBookmarked ? "Bỏ đánh dấu" : "Đánh dấu câu hỏi"
                }
                title={hoveredIsBookmarked ? "Bỏ đánh dấu" : "Đánh dấu"}
                className={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--surface-hover)] ${
                  hoveredIsBookmarked
                    ? "text-[var(--accent)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Bookmark
                  className="h-3.5 w-3.5"
                  fill={hoveredIsBookmarked ? "currentColor" : "none"}
                />
              </button>
            </div>
            <button
              type="button"
              onClick={() => handleJumpToTurn(hoveredTurn.id, hoveredIndex)}
              className="mt-1.5 block w-full cursor-pointer text-left"
            >
              <p className="line-clamp-3 overflow-hidden break-words text-xs leading-relaxed text-[var(--ink-secondary)]">
                {hoveredTurn.assistantPreview}
              </p>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
