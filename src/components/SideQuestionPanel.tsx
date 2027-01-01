"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, ChevronUp, Square, X } from "lucide-react";
import type { ApiConfig, ChatMessage } from "@/types/chat";
import { formatShortModelName, parseThinkTags } from "@/lib/api-utils";
import { createId } from "@/lib/storage";
import { MessageItem } from "./MessageItem";

function sanitizeOutgoing(m: ChatMessage) {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    attachments: m.attachments?.map((a) =>
      a.kind === "document" ? { ...a, dataUrl: undefined } : a,
    ),
  };
}

export function SideQuestionPanel({
  sessionKey,
  quotedText,
  parentMessages,
  currentModel,
  apiConfig,
  onClose,
  onOpenSettings,
}: {
  sessionKey: number;
  quotedText: string;
  parentMessages: ChatMessage[];
  currentModel: string;
  apiConfig: ApiConfig;
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  const [sideMessages, setSideMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [quoteExpanded, setQuoteExpanded] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sideMessagesRef = useRef<ChatMessage[]>([]);

  useEffect(() => {
    sideMessagesRef.current = sideMessages;
  }, [sideMessages]);

  const stopStream = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreamingId(null);
  }, []);

  useEffect(() => {
    stopStream();
    setSideMessages([]);
    setDraft("");
    setQuoteExpanded(false);
    const raf = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [sessionKey, stopStream]);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [sideMessages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  const isStreaming = streamingId !== null;
  const isLongQuote = quotedText.length > 200 || quotedText.split("\n").length > 4;

  const updateAssistant = useCallback(
    (id: string, updater: (msg: ChatMessage) => ChatMessage) => {
      setSideMessages((prev) =>
        prev.map((m) => (m.id === id ? updater(m) : m)),
      );
    },
    [],
  );

  const handleSend = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || isStreaming) return;

    const userMsg: ChatMessage = {
      id: createId(),
      role: "user",
      content: trimmed,
      createdAt: Date.now(),
    };
    const assistantId = createId();
    const placeholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      model: currentModel,
      createdAt: Date.now(),
    };

    const previousSide = sideMessagesRef.current;
    setSideMessages((prev) => [...prev, userMsg, placeholder]);
    setDraft("");
    setStreamingId(assistantId);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = Date.now();

    const outgoingMessages = [
      ...parentMessages.filter(
        (m) => !m.error && (m.content || m.attachments?.length),
      ),
      ...previousSide.filter(
        (m) => !m.error && (m.content || m.attachments?.length),
      ),
      userMsg,
    ].map(sanitizeOutgoing);

    const sideInstruction = [
      apiConfig.systemPrompt?.trim(),
      `Người dùng đang mở một câu hỏi phụ (Side Question) tách khỏi luồng chính, tập trung vào đoạn được trích dẫn dưới đây. Hãy trả lời ngắn gọn, trực diện và bám sát ngữ cảnh đoạn trích:\n"""\n${quotedText}\n"""`,
    ]
      .filter(Boolean)
      .join("\n\n");

    let rawContent = "";
    let sseReasoning = "";

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: outgoingMessages,
          model: currentModel,
          temperature: apiConfig.temperature,
          maxTokens: apiConfig.maxTokens,
          reasoningEffort:
            apiConfig.reasoningEffort &&
            apiConfig.reasoningEffort !== "default"
              ? apiConfig.reasoningEffort
              : undefined,
          systemPrompt: sideInstruction,
          apiConfig,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let message = `Lỗi HTTP ${res.status} từ máy chủ.`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) message = errJson.error;
        } catch {
          // Keep generic message
        }
        updateAssistant(assistantId, (msg) => ({
          ...msg,
          error: message,
          latencyMs: Date.now() - startedAt,
        }));
        return;
      }

      if (!res.body) {
        updateAssistant(assistantId, (msg) => ({
          ...msg,
          error: "Không nhận được luồng dữ liệu từ API.",
          latencyMs: Date.now() - startedAt,
        }));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError: string | null = null;

      const applyDelta = () => {
        const parsed = parseThinkTags(rawContent);
        const combinedReasoning = [sseReasoning.trim(), parsed.reasoning]
          .filter(Boolean)
          .join("\n\n");
        updateAssistant(assistantId, (msg) => ({
          ...msg,
          content: parsed.content,
          reasoning: combinedReasoning || undefined,
        }));
      };

      const handleLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) return;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === "[DONE]") return;
        try {
          const delta = JSON.parse(dataStr) as {
            content?: string;
            reasoning?: string;
            error?: string;
          };
          if (delta.error) {
            streamError = delta.error;
            return;
          }
          if (typeof delta.reasoning === "string") {
            sseReasoning += delta.reasoning;
          }
          if (typeof delta.content === "string") {
            rawContent += delta.content;
          }
          applyDelta();
        } catch {
          // Ignore malformed chunks
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }

      if (buffer.trim()) handleLine(buffer);

      const finalParsed = parseThinkTags(rawContent);
      const finalReasoning = [sseReasoning.trim(), finalParsed.reasoning]
        .filter(Boolean)
        .join("\n\n");

      updateAssistant(assistantId, (msg) => ({
        ...msg,
        content: finalParsed.content,
        reasoning: finalReasoning || undefined,
        error: streamError ?? msg.error,
        latencyMs: Date.now() - startedAt,
      }));
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        updateAssistant(assistantId, (msg) => ({
          ...msg,
          latencyMs: Date.now() - startedAt,
        }));
      } else {
        updateAssistant(assistantId, (msg) => ({
          ...msg,
          error:
            err instanceof Error
              ? err.message
              : "Không thể gửi câu hỏi phụ. Vui lòng thử lại.",
          latencyMs: Date.now() - startedAt,
        }));
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setStreamingId((prev) => (prev === assistantId ? null : prev));
    }
  }, [
    apiConfig,
    currentModel,
    draft,
    isStreaming,
    parentMessages,
    quotedText,
    updateAssistant,
  ]);

  const singleLinePreview = quotedText.replace(/\s+/g, " ").trim();

  return (
    <aside
      aria-label="Side Question"
      className="fixed inset-0 z-40 flex flex-col bg-[var(--surface-main)] md:static md:z-auto md:w-[420px] md:shrink-0 md:border-l md:border-[var(--border-subtle)] lg:w-[480px]"
    >
      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)]/70 px-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
            Side Question
          </h2>
          <p
            title={quotedText}
            className="truncate text-[11px] text-[var(--ink-muted)]"
          >
            {singleLinePreview}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng Side Question"
          title="Đóng Side Question"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable side conversation */}
      <div
        ref={scrollRef}
        className="chat-scroll flex-1 space-y-5 overflow-y-auto px-4 py-4"
      >
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/70 px-3 py-2.5">
          <div className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className="mt-0.5 shrink-0 font-serif text-base leading-none text-sky-500 dark:text-sky-400"
            >
              &ldquo;
            </span>
            <p
              className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--ink-secondary)] ${
                !quoteExpanded && isLongQuote ? "line-clamp-4" : ""
              }`}
            >
              {quotedText}
            </p>
          </div>
          {isLongQuote && (
            <button
              type="button"
              onClick={() => setQuoteExpanded((v) => !v)}
              className="mt-1.5 inline-flex cursor-pointer items-center gap-0.5 pl-4 text-[11px] font-medium text-sky-600 transition-colors hover:text-sky-500 dark:text-sky-400"
            >
              {quoteExpanded ? (
                <>
                  <span>Thu gọn</span>
                  <ChevronUp className="h-3 w-3" />
                </>
              ) : (
                <>
                  <span>Xem đầy đủ</span>
                  <ChevronDown className="h-3 w-3" />
                </>
              )}
            </button>
          )}
        </div>

        {sideMessages.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--ink-muted)]">
            Hỏi thêm về đoạn đã chọn mà không làm gián đoạn luồng chat chính.
          </p>
        ) : (
          sideMessages.map((msg) => (
            <MessageItem
              key={msg.id}
              message={msg}
              isStreaming={msg.id === streamingId}
              onOpenSettings={onOpenSettings ?? (() => {})}
            />
          ))
        )}
      </div>

      {/* Compact composer */}
      <div className="shrink-0 border-t border-[var(--border-subtle)]/70 p-3">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-composer)] focus-within:border-[var(--border-strong)]">
          <div className="px-3.5 pb-0.5 pt-2.5">
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Hỏi nhanh về đoạn đã chọn…"
              className="chat-scroll max-h-[120px] w-full resize-none bg-transparent text-sm leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-1">
            <span
              title={currentModel}
              className="truncate font-mono text-[11px] text-[var(--ink-muted)]"
            >
              {currentModel ? formatShortModelName(currentModel) : "Chưa chọn model"}
            </span>
            {isStreaming ? (
              <button
                type="button"
                onClick={stopStream}
                aria-label="Dừng trả lời"
                title="Dừng trả lời"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--surface-main)] transition-opacity hover:opacity-85"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!draft.trim()}
                aria-label="Gửi câu hỏi phụ"
                title="Gửi câu hỏi phụ"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:bg-[var(--surface-subtle)] disabled:text-[var(--ink-muted)]"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
