"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

interface ToolbarState {
  text: string;
  x: number;
  y: number;
}

function isEditableNode(node: Node | null): boolean {
  if (!node) return false;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  if (!el) return false;
  return Boolean(
    el.closest('input, textarea, [contenteditable="true"], [contenteditable=""]'),
  );
}

function formatBlockRange(range: Range): DOMRect | null {
  const rects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 0 || r.height > 0,
  );
  if (rects.length > 0) {
    return rects[rects.length - 1];
  }
  const fallback = range.getBoundingClientRect();
  if (fallback.width > 0 || fallback.height > 0) {
    return fallback;
  }
  return null;
}

export function SelectionActionToolbar({
  containerRef,
  onQuote,
  onSideQuestion,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  onQuote: (text: string) => void;
  onSideQuestion: (text: string) => void;
}) {
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const [isMac, setIsMac] = useState(true);

  useEffect(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform?: string } })
        .userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent;
    setIsMac(/mac|iphone|ipad|ipod/i.test(platform));
  }, []);

  const readSelection = useCallback((): ToolbarState | null => {
    const container = containerRef.current;
    if (!container) return null;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

    const text = sel.toString().trim();
    if (!text) return null;

    const anchorNode = sel.anchorNode;
    const focusNode = sel.focusNode;
    if (
      !anchorNode ||
      !focusNode ||
      !container.contains(anchorNode) ||
      !container.contains(focusNode)
    ) {
      return null;
    }

    if (isEditableNode(anchorNode) || isEditableNode(focusNode)) {
      return null;
    }

    const range = sel.getRangeAt(0);
    const rect = formatBlockRange(range);
    if (!rect) return null;

    const toolbarWidth = 260;
    const toolbarHeight = 42;
    const maxX = Math.max(12, window.innerWidth - toolbarWidth - 12);
    const maxY = Math.max(12, window.innerHeight - toolbarHeight - 12);

    const x = Math.min(Math.max(12, rect.right - 24), maxX);
    const belowY = rect.bottom + 8;
    const y =
      belowY <= maxY ? Math.max(12, belowY) : Math.max(12, rect.top - toolbarHeight - 8);

    return { text, x, y };
  }, [containerRef]);

  const updateToolbar = useCallback(() => {
    setToolbar(readSelection());
  }, [readSelection]);

  const triggerAction = useCallback(
    (action: "quote" | "side", text: string) => {
      if (action === "quote") {
        onQuote(text);
      } else {
        onSideQuestion(text);
      }
      window.getSelection()?.removeAllRanges();
      setToolbar(null);
    },
    [onQuote, onSideQuestion],
  );

  useEffect(() => {
    const container = containerRef.current;

    const handleMouseUp = () => {
      window.requestAnimationFrame(updateToolbar);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setToolbar(null);
        return;
      }
      if (e.shiftKey || e.key.startsWith("Arrow")) {
        window.requestAnimationFrame(updateToolbar);
      }
    };

    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setToolbar(null);
      }
    };

    const handleScroll = () => {
      setToolbar(null);
    };

    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("selectionchange", handleSelectionChange);
    container?.addEventListener("scroll", handleScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", handleScroll, { passive: true });

    return () => {
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("selectionchange", handleSelectionChange);
      container?.removeEventListener("scroll", handleScroll, {
        capture: true,
      });
      window.removeEventListener("resize", handleScroll);
    };
  }, [containerRef, updateToolbar]);

  useEffect(() => {
    if (!toolbar) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setToolbar(null);
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "l") {
        e.preventDefault();
        triggerAction("quote", toolbar.text);
      } else if (key === "e") {
        e.preventDefault();
        triggerAction("side", toolbar.text);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [toolbar, triggerAction]);

  if (!toolbar) return null;

  const mod = isMac ? "⌘" : "Ctrl+";

  return (
    <div
      role="toolbar"
      aria-label="Hành động cho đoạn văn bản đã chọn"
      onMouseDown={(e) => e.preventDefault()}
      style={{ left: `${toolbar.x}px`, top: `${toolbar.y}px` }}
      className="fixed z-50 flex items-center overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-popover)]"
    >
      <button
        type="button"
        onClick={() => triggerAction("quote", toolbar.text)}
        className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)]"
      >
        <span>Quote</span>
        <kbd className="font-sans text-[11px] font-normal text-[var(--ink-muted)]">
          {mod}L
        </kbd>
      </button>
      <span className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
      <button
        type="button"
        onClick={() => triggerAction("side", toolbar.text)}
        className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)]"
      >
        <span>Side Question</span>
        <kbd className="font-sans text-[11px] font-normal text-[var(--ink-muted)]">
          {mod}E
        </kbd>
      </button>
    </div>
  );
}
