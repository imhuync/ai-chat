"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Loader2, X } from "lucide-react";
import type { ApiConfig, AuthUser, Conversation } from "@/types/chat";

export function AuthModal({
  mode,
  onClose,
  onSwitchMode,
  guestConversationsCount,
  onAuthSuccess,
}: {
  mode: "login" | "register" | null;
  onClose: () => void;
  onSwitchMode: (next: "login" | "register") => void;
  guestConversationsCount: number;
  onAuthSuccess: (
    user: AuthUser,
    importGuest: boolean,
    preloaded?: { conversations?: Conversation[]; apiConfig?: ApiConfig | null },
  ) => Promise<void>;
}) {
  if (!mode) return null;

  return (
    <AuthModalInner
      key={mode}
      mode={mode}
      onClose={onClose}
      onSwitchMode={onSwitchMode}
      guestConversationsCount={guestConversationsCount}
      onAuthSuccess={onAuthSuccess}
    />
  );
}

function AuthModalInner({
  mode,
  onClose,
  onSwitchMode,
  guestConversationsCount,
  onAuthSuccess,
}: {
  mode: "login" | "register";
  onClose: () => void;
  onSwitchMode: (next: "login" | "register") => void;
  guestConversationsCount: number;
  onAuthSuccess: (
    user: AuthUser,
    importGuest: boolean,
    preloaded?: { conversations?: Conversation[]; apiConfig?: ApiConfig | null },
  ) => Promise<void>;
}) {
  const isRegister = mode === "register";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [importGuest, setImportGuest] = useState(
    isRegister && guestConversationsCount > 0,
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    if (isRegister && !trimmedName) {
      setError("Vui lòng nhập tên hiển thị.");
      return;
    }
    if (!trimmedEmail) {
      setError("Vui lòng nhập địa chỉ email.");
      return;
    }
    if (isRegister && password.length < 6) {
      setError("Mật khẩu phải có ít nhất 6 ký tự.");
      return;
    }
    if (!password) {
      setError("Vui lòng nhập mật khẩu.");
      return;
    }
    if (isRegister && password !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
      const payload = isRegister
        ? { name: trimmedName, email: trimmedEmail, password }
        : { email: trimmedEmail, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        user?: AuthUser;
        conversations?: Conversation[];
        apiConfig?: ApiConfig | null;
        error?: string;
      };

      if (!res.ok || !data.user) {
        setError(data.error || "Không thể xác thực. Vui lòng thử lại.");
        return;
      }

      const preloaded =
        data.conversations !== undefined
          ? {
              conversations: data.conversations,
              apiConfig: data.apiConfig ?? null,
            }
          : undefined;
      await onAuthSuccess(
        data.user,
        guestConversationsCount > 0 && importGuest,
        preloaded,
      );
      onClose();
    } catch {
      setError("Không thể kết nối tới máy chủ. Vui lòng thử lại.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div
        className="fixed inset-0 bg-black/50 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-popover)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between px-5 pb-2 pt-5">
          <div>
            <h2
              id="auth-modal-title"
              className="text-base font-semibold text-[var(--ink-primary)]"
            >
              {isRegister ? "Tạo tài khoản mới" : "Đăng nhập tài khoản"}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              Lưu trữ và đồng bộ lịch sử trò chuyện riêng theo từng tài khoản.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại tài khoản"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode switch tabs */}
        <div className="px-5 pt-3">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-subtle)] p-1">
            <button
              type="button"
              onClick={() => onSwitchMode("login")}
              className={`cursor-pointer rounded-lg py-2 text-xs font-medium transition-colors ${
                !isRegister
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => onSwitchMode("register")}
              className={`cursor-pointer rounded-lg py-2 text-xs font-medium transition-colors ${
                isRegister
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              Đăng ký
            </button>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5 px-5 py-5">
          {isRegister && (
            <div>
              <label
                htmlFor="auth-name"
                className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
              >
                Tên hiển thị
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ví dụ: Nguyễn Minh"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
            >
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ban@domain.com"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
            >
              Mật khẩu
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? "text" : "password"}
                autoComplete={isRegister ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isRegister ? "Tối thiểu 6 ký tự" : "Nhập mật khẩu"}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] py-2.5 pl-3.5 pr-10 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {isRegister && (
            <div>
              <label
                htmlFor="auth-confirm-password"
                className="mb-1.5 block text-xs font-medium text-[var(--ink-secondary)]"
              >
                Xác nhận mật khẩu
              </label>
              <input
                id="auth-confirm-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-main)] px-3.5 py-2.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

          {guestConversationsCount > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/70 px-3 py-2.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                checked={importGuest}
                onChange={(e) => setImportGuest(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
              />
              <span>
                Chuyển {guestConversationsCount} cuộc trò chuyện khách hiện tại
                vào tài khoản này
              </span>
            </label>
          )}

          {error && (
            <p className="rounded-xl border border-rose-300/70 bg-rose-50/85 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{isRegister ? "Đăng ký" : "Đăng nhập"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
