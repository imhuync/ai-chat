"use client";

import { ArrowRight, PlugZap } from "lucide-react";

export const WELCOME_GREETINGS = [
  "Hôm nay bạn dự định làm gì?",
  "Bạn đang nghĩ gì thế?",
  "Chúng ta bắt đầu từ đâu nhỉ?",
  "Tôi có thể giúp gì cho bạn hôm nay?",
  "Có ý tưởng nào muốn bàn cùng nhau không?",
  "Hôm nay bạn muốn khám phá điều gì?",
  "Sẵn sàng chưa? Cứ hỏi bất cứ điều gì nhé.",
  "Bạn cần giải quyết việc gì trước tiên?",
  "Hôm nay có bài toán nào thú vị không?",
  "Kể tôi nghe điều bạn đang tìm kiếm đi.",
] as const;

export function WelcomeScreen({
  isConfigured,
  onOpenSettings,
  greeting,
}: {
  isConfigured: boolean;
  onOpenSettings: () => void;
  greeting?: string;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-3 pb-6 sm:px-4">
      <h1 className="text-center text-2xl font-medium tracking-tight text-[var(--ink-primary)] sm:text-[28px]">
        {greeting || WELCOME_GREETINGS[0]}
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
    </div>
  );
}
