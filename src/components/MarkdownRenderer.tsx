"use client";

import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Download, Maximize2, Minimize2 } from "lucide-react";
import { extensionForCodeLanguage } from "@/lib/file-blocks";

function normalizeInlineMathSegment(segment: string): string {
  // Split around inline code spans so code examples stay untouched
  const parts = segment.split(/(`[^`\n]*`)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      let out = part;
      // Convert \( ... \) -> $...$
      out = out.replace(/\\\(([\s\S]+?)\\\)/g, (_m, inner: string) => {
        const trimmed = inner.trim();
        return trimmed ? `$${trimmed}$` : _m;
      });
      // Convert \[ ... \] -> display math block
      out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => {
        const trimmed = inner.trim();
        return trimmed ? `\n$$\n${trimmed}\n$$\n` : _m;
      });
      return out;
    })
    .join("");
}

function normalizeMathDelimiters(markdown: string): string {
  if (!markdown || (!markdown.includes("$") && !markdown.includes("\\[") && !markdown.includes("\\("))) {
    return markdown;
  }

  // Split by fenced code blocks (``` or ~~~) so code blocks are never altered
  const segments = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;

      // Convert standalone \[ ... \] / \( ... \) outside code spans
      let out = normalizeInlineMathSegment(seg);

      // Expand single-line $$...$$ blocks so remark-math renders them as display math
      out = out.replace(
        /^([ \t]*)\$\$([^\n$]+?)\$\$[ \t]*$/gm,
        (_m, indent: string, expr: string) => {
          const trimmed = expr.trim();
          return trimmed ? `${indent}$$\n${indent}${trimmed}\n${indent}$$` : _m;
        },
      );

      return out;
    })
    .join("");
}

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractText(props?.children);
  }
  return "";
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const match = /language-([^\s]+)/.exec(className || "");
  const language = match ? match[1].toLowerCase() : "code";

  const rawText = extractText(children).replace(/\n$/, "");
  const lineCount = rawText ? rawText.split("\n").length : 0;
  const isLong = lineCount > 18;

  const handleCopy = useCallback(async () => {
    const raw = extractText(children).replace(/\n$/, "");
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }, [children]);

  const handleDownload = useCallback(() => {
    const raw = extractText(children).replace(/\n$/, "");
    const ext = extensionForCodeLanguage(language);
    const filename = ext === "Dockerfile" ? "Dockerfile" : `code.${ext}`;
    const blob = new Blob([raw], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [children, language]);

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-code-body)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-code-header)] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-xs font-medium text-[var(--ink-secondary)]">
            {language}
          </span>
          {isLong && (
            <span className="tabular-nums text-[11px] text-[var(--ink-muted)]">
              · {lineCount} dòng
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {isLong && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              aria-label={expanded ? "Thu gọn đoạn mã" : "Mở rộng đoạn mã"}
              title={expanded ? "Thu gọn" : "Mở rộng toàn bộ"}
            >
              {expanded ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Thu gọn</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Mở rộng</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            aria-label="Tải đoạn mã thành tệp"
            title="Tải tệp"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Tải tệp</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
            aria-label="Sao chép đoạn mã"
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
        </div>
      </div>
      <div
        className={`chat-scroll overflow-auto p-4 ${
          expanded ? "" : "max-h-[420px]"
        }`}
      >
        <code
          className={`${className || ""} block whitespace-pre font-mono text-[13px] leading-[1.6]`}
        >
          {children}
        </code>
      </div>
    </div>
  );
}

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
}: {
  content: string;
}) {
  const normalizedContent = useMemo(
    () => normalizeMathDelimiters(content),
    [content],
  );

  return (
    <div className="chat-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex, rehypeHighlight]}
        components={{
          pre({ children }) {
            const child = Array.isArray(children) ? children[0] : children;
            if (
              child &&
              typeof child === "object" &&
              "props" in child &&
              (child as { props?: { className?: string; children?: ReactNode } })
                .props
            ) {
              const props = (
                child as { props: { className?: string; children?: ReactNode } }
              ).props;
              return (
                <CodeBlock className={props.className}>
                  {props.children}
                </CodeBlock>
              );
            }
            return (
              <pre className="chat-scroll my-4 max-h-[420px] overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-code-body)] p-4 font-mono text-[13px]">
                {children}
              </pre>
            );
          },
          code({ className, children, ...props }) {
            return (
              <code
                className={
                  className ||
                  "rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[0.87em] text-[var(--ink-primary)]"
                }
                {...props}
              >
                {children}
              </code>
            );
          },
          table({ children }) {
            return (
              <div className="chat-scroll my-4 max-h-[420px] overflow-auto rounded-xl border border-[var(--border-subtle)]">
                <table className="w-full min-w-[420px] border-collapse text-left text-sm">
                  {children}
                </table>
              </div>
            );
          },
          thead({ children }) {
            return (
              <thead className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-primary)]">
                {children}
              </thead>
            );
          },
          th({ children }) {
            return (
              <th className="px-3.5 py-2.5 text-xs font-semibold tracking-wide text-[var(--ink-secondary)]">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="border-t border-[var(--border-subtle)] px-3.5 py-2.5 align-top text-[var(--ink-primary)]">
                {children}
              </td>
            );
          },
          a({ href, children }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  );
});
