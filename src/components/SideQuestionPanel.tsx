"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import type {
  ApiConfig,
  ChatMessage,
  MessageAttachment,
  ModelInfo,
  ReasoningEffort,
} from "@/types/chat";
import { parseThinkTags } from "@/lib/api-utils";
import { createId } from "@/lib/storage";
import { ChatComposer } from "./ChatComposer";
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
  initialPrompt,
  parentMessages,
  currentModel,
  fetchedModels,
  modelsLoading,
  onRefreshModels,
  apiConfig,
  onClose,
  onOpenSettings,
}: {
  sessionKey: number;
  quotedText?: string;
  initialPrompt?: string;
  parentMessages: ChatMessage[];
  currentModel: string;
  fetchedModels: ModelInfo[];
  modelsLoading: boolean;
  onRefreshModels: () => void;
  apiConfig: ApiConfig;
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  const [sideMessages, setSideMessages] = useState<ChatMessage[]>([]);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const [sideModel, setSideModel] = useState(currentModel);
  const [sideEffort, setSideEffort] = useState<ReasoningEffort>(
    apiConfig.reasoningEffort ?? "default",
  );
  const [sideDraft, setSideDraft] = useState<{
    id: number;
    text: string;
    attachments?: MessageAttachment[];
  } | null>(null);
  const [sideFocusTrigger, setSideFocusTrigger] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sideMessagesRef = useRef<ChatMessage[]>([]);
  const sentInitialPromptKeyRef = useRef<number | null>(null);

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
    setQuoteExpanded(false);
    setSideModel(currentModel);
    setSideEffort(apiConfig.reasoningEffort ?? "default");
    setSideDraft(null);
    setSideFocusTrigger((n) => n + 1);
    // Reset only when a new side question session is opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const hasQuote = Boolean(quotedText?.trim());
  const normalizedQuote = quotedText?.trim() ?? "";
  const isStreaming = streamingId !== null;
  const isLongQuote =
    hasQuote &&
    (normalizedQuote.length > 200 || normalizedQuote.split("\n").length > 4);

  const updateAssistant = useCallback(
    (id: string, updater: (msg: ChatMessage) => ChatMessage) => {
      setSideMessages((prev) =>
        prev.map((m) => (m.id === id ? updater(m) : m)),
      );
    },
    [],
  );

  const streamSideReply = useCallback(
    async (historyUpToUser: ChatMessage[], assistantId: string) => {
      setStreamingId(assistantId);

      const controller = new AbortController();
      abortRef.current = controller;
      const startedAt = Date.now();

      const outgoingMessages = [
        ...parentMessages.filter(
          (m) => !m.error && (m.content || m.attachments?.length),
        ),
        ...historyUpToUser.filter(
          (m) => !m.error && (m.content || m.attachments?.length),
        ),
      ].map(sanitizeOutgoing);

      const sideInstruction = [
        apiConfig.systemPrompt?.trim(),
        hasQuote
          ? `Người dùng đang mở một câu hỏi phụ (Side Question) tách khỏi luồng chính, tập trung vào đoạn được trích dẫn dưới đây. Hãy trả lời ngắn gọn, trực diện và bám sát ngữ cảnh đoạn trích:\n"""\n${normalizedQuote}\n"""`
          : "Người dùng đang mở một câu hỏi phụ (Side Question) tách khỏi luồng chat chính. Hãy trả lời ngắn gọn, trực diện và bám sát ngữ cảnh hội thoại.",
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
            model: sideModel,
            temperature: apiConfig.temperature,
            maxTokens: apiConfig.maxTokens,
            reasoningEffort: sideEffort !== "default" ? sideEffort : undefined,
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
    },
    [
      apiConfig,
      hasQuote,
      normalizedQuote,
      parentMessages,
      sideEffort,
      sideModel,
      updateAssistant,
    ],
  );

  const handleSend = useCallback(
    (text: string, attachments: MessageAttachment[]) => {
      if (isStreaming) return;
      const trimmed = text.trim();
      if (!trimmed && attachments.length === 0) return;

      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        content: trimmed,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: Date.now(),
      };
      const assistantId = createId();
      const placeholder: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        model: sideModel || undefined,
        createdAt: Date.now(),
      };

      const historyUpToUser = [...sideMessagesRef.current, userMsg];
      setSideMessages([...historyUpToUser, placeholder]);
      void streamSideReply(historyUpToUser, assistantId);
    },
    [isStreaming, sideModel, streamSideReply],
  );

  const handleEditUserMessage = useCallback(
    (messageId: string, newContent: string) => {
      const current = sideMessagesRef.current;
      const idx = current.findIndex((m) => m.id === messageId);
      if (idx === -1) return;

      stopStream();
      const editedUser: ChatMessage = {
        ...current[idx],
        content: newContent,
      };
      const assistantId = createId();
      const freshAssistant: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        model: sideModel || undefined,
        createdAt: Date.now(),
      };
      const historyUpToEdited = [...current.slice(0, idx), editedUser];
      setSideMessages([...historyUpToEdited, freshAssistant]);
      void streamSideReply(historyUpToEdited, assistantId);
    },
    [sideModel, stopStream, streamSideReply],
  );

  const handleUndoToMessage = useCallback(
    (messageId: string) => {
      stopStream();
      const current = sideMessagesRef.current;
      const idx = current.findIndex((m) => m.id === messageId);
      if (idx === -1) return;

      const target = current[idx];
      setSideMessages(current.slice(0, idx));
      setSideDraft({
        id: Date.now(),
        text: target.content,
        attachments: target.attachments,
      });
    },
    [stopStream],
  );

  useEffect(() => {
    if (!initialPrompt?.trim()) return;
    if (sentInitialPromptKeyRef.current === sessionKey) return;
    sentInitialPromptKeyRef.current = sessionKey;
    const trimmed = initialPrompt.trim();
    const timer = window.setTimeout(() => {
      handleSend(trimmed, []);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialPrompt, sessionKey, handleSend]);

  const singleLinePreview = normalizedQuote.replace(/\s+/g, " ").trim();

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
          {hasQuote && (
            <p
              title={normalizedQuote}
              className="truncate text-[11px] text-[var(--ink-muted)]"
            >
              {singleLinePreview}
            </p>
          )}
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
        {hasQuote && (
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
                {normalizedQuote}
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
        )}

        {sideMessages.length === 0 ? (
          <p className="!mt-2.5 text-center text-xs text-[var(--ink-muted)]">
            {hasQuote
              ? "Hỏi thêm về đoạn đã chọn mà không làm gián đoạn luồng chat chính."
              : "Hỏi phụ mà không làm gián đoạn luồng chat chính."}
          </p>
        ) : (
          sideMessages.map((msg) => (
            <MessageItem
              key={msg.id}
              message={msg}
              isStreaming={msg.id === streamingId}
              onEditUserMessage={
                msg.role === "user" && !isStreaming
                  ? handleEditUserMessage
                  : undefined
              }
              onUndoToMessage={
                msg.role === "user" && !isStreaming
                  ? handleUndoToMessage
                  : undefined
              }
              onOpenSettings={onOpenSettings ?? (() => {})}
            />
          ))
        )}
      </div>

      {/* Full ChatComposer (compact variant) with model/effort picker & attachments */}
      <div className="shrink-0 border-t border-[var(--border-subtle)]/70">
        <ChatComposer
          compact
          isStreaming={isStreaming}
          onSend={handleSend}
          onStop={stopStream}
          focusTrigger={sideFocusTrigger}
          externalDraft={sideDraft}
          currentModel={sideModel}
          fetchedModels={fetchedModels}
          modelsLoading={modelsLoading}
          onSelectModel={setSideModel}
          onRefreshModels={onRefreshModels}
          reasoningEffort={sideEffort}
          onChangeReasoningEffort={setSideEffort}
        />
      </div>
    </aside>
  );
}
