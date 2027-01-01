"use client";

import type { ReactNode } from "react";
import {
  ArrowRight,
  BookOpen,
  Code2,
  PenLine,
  PlugZap,
  Table2,
} from "lucide-react";
import { STARTER_PROMPTS, type StarterIconName } from "@/lib/presets";

function StarterIcon({ name }: { name: StarterIconName }) {
  switch (name) {
    case "code":
      return <Code2 className="h-4 w-4 text-[var(--ink-secondary)]" />;
    case "pen":
      return <PenLine className="h-4 w-4 text-[var(--ink-secondary)]" />;
    case "table":
      return <Table2 className="h-4 w-4 text-[var(--ink-secondary)]" />;
    case "book":
      return <BookOpen className="h-4 w-4 text-[var(--ink-secondary)]" />;
  }
}

export function WelcomeScreen({
  isConfigured,
  onSelectPrompt,
  onOpenSettings,
  composer,
}: {
  isConfigured: boolean;
  onSelectPrompt: (prompt: string) => void;
  onOpenSettings: () => void;
  composer?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-3.5 pb-14 pt-6 sm:px-4">
      <h1 className="text-center text-2xl font-medium tracking-tight text-[var(--ink-primary)] sm:text-[28px]">
        Hôm nay bạn dự định làm gì?
      </h1>

      {!isConfigured && (
        <div className="mt-5 flex w-full flex-col gap-3 rounded-2xl border border-amber-300/70 bg-amber-50/80 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-amber-500/30 dark:bg-amber-500/10">
          <div className="flex items-start gap-3">
            <PlugZap className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <div className="text-sm">
              <p className="font-medium text-amber-950 dark:text-amber-200">
                Chưa kết nối API ngoài
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-amber-800 dark:text-amber-300/90">
                Nhập Base URL và API Key từ Deploy Portal để bắt đầu trò chuyện.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <span>Cấu hình API ngay</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {composer && <div className="mt-6 w-full">{composer}</div>}

      <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
        {STARTER_PROMPTS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectPrompt(item.prompt)}
            className="group flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-left transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)]"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] transition-colors group-hover:bg-[var(--surface-hover)]">
              <StarterIcon name={item.icon} />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
                {item.title}
              </div>
              <div className="truncate text-[11px] text-[var(--ink-muted)]">
                {item.subtitle}
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
