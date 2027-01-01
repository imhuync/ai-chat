"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  LayoutGrid,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  SquarePen,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type { AuthUser, Conversation, ThemeMode } from "@/types/chat";
import { useTheme } from "./ThemeProvider";

interface ConversationGroup {
  label: string;
  items: Conversation[];
}

function groupConversations(conversations: Conversation[]): ConversationGroup[] {
  if (conversations.length === 0) return [];

  const pinned: Conversation[] = [];
  const today: Conversation[] = [];
  const yesterday: Conversation[] = [];
  const week: Conversation[] = [];
  const older: Conversation[] = [];

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 7 * 86_400_000;

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  for (const conv of sorted) {
    if (conv.pinned) {
      pinned.push(conv);
      continue;
    }
    if (conv.updatedAt >= startOfToday) {
      today.push(conv);
    } else if (conv.updatedAt >= startOfYesterday) {
      yesterday.push(conv);
    } else if (conv.updatedAt >= startOfWeek) {
      week.push(conv);
    } else {
      older.push(conv);
    }
  }

  const groups: ConversationGroup[] = [];
  if (pinned.length > 0) groups.push({ label: "Đã ghim", items: pinned });
  if (today.length > 0) groups.push({ label: "Hôm nay", items: today });
  if (yesterday.length > 0) groups.push({ label: "Hôm qua", items: yesterday });
  if (week.length > 0) groups.push({ label: "7 ngày qua", items: week });
  if (older.length > 0) groups.push({ label: "Trước đó", items: older });
  return groups;
}

const THEME_OPTIONS: Array<{
  mode: ThemeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { mode: "light", label: "Sáng", icon: Sun },
  { mode: "dark", label: "Tối", icon: Moon },
  { mode: "system", label: "Hệ thống", icon: Monitor },
];

export function Sidebar({
  open,
  mobileOpen,
  onCloseMobile,
  onCollapseDesktop,
  conversations,
  activeId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onAutoTitleConversation,
  autoTitlingId,
  onDeleteConversation,
  onTogglePin,
  apiStatusLabel,
  apiConfigured,
  onOpenSettings,
  activeView,
  onOpenLibrary,
  libraryCount,
  user,
  onOpenAuth,
  onLogout,
  hydrated = true,
}: {
  open: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  conversations: Conversation[];
  activeId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onAutoTitleConversation?: (id: string) => void;
  autoTitlingId?: string | null;
  onDeleteConversation: (id: string) => void;
  onTogglePin: (id: string) => void;
  apiStatusLabel: string;
  apiConfigured: boolean;
  onOpenSettings: () => void;
  activeView: "chat" | "library";
  onOpenLibrary: () => void;
  libraryCount: number;
  user: AuthUser | null;
  onOpenAuth: (mode: "login" | "register") => void;
  onLogout: () => void;
  hydrated?: boolean;
}) {
  const { theme, setTheme } = useTheme();
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [conversations, search]);

  const groups = useMemo(() => groupConversations(filtered), [filtered]);

  const startEdit = (conv: Conversation) => {
    setConfirmDeleteId(null);
    setEditingId(conv.id);
    setEditValue(conv.title);
  };

  const commitEdit = (id: string) => {
    const trimmed = editValue.trim();
    if (trimmed) {
      onRenameConversation(id, trimmed);
    }
    setEditingId(null);
    setEditValue("");
  };

  const sidebarContent = (
    <div className="flex h-full w-[268px] flex-col bg-[var(--surface-sidebar)] text-[var(--ink-primary)]">
      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between px-3">
        <span className="px-1.5 font-brand text-[19px] leading-none font-bold tracking-[-0.025em] text-[var(--ink-primary)] select-none">
          P.aiChat
        </span>
        <button
          type="button"
          onClick={() => {
            if (mobileOpen) {
              onCloseMobile();
            } else {
              onCollapseDesktop();
            }
          }}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
          aria-label="Thu gọn thanh bên"
          title="Thu gọn thanh bên"
        >
          {mobileOpen ? (
            <X className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* New Chat & Library navigation */}
      <div className="space-y-1.5 px-3 pb-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            if (mobileOpen) onCloseMobile();
          }}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2.5 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
        >
          <SquarePen className="h-4 w-4 text-[var(--accent)]" />
          <span>Cuộc trò chuyện mới</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenLibrary();
            if (mobileOpen) onCloseMobile();
          }}
          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] transition-colors ${
            activeView === "library"
              ? "bg-[var(--surface-hover)] font-medium text-[var(--ink-primary)]"
              : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]/70 hover:text-[var(--ink-primary)]"
          }`}
        >
          <span className="flex items-center gap-2.5">
            <LayoutGrid className="h-4 w-4" />
            <span>Thư viện</span>
          </span>
          {libraryCount > 0 && (
            <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
              {libraryCount}
            </span>
          )}
        </button>
      </div>

      {/* Search */}
      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm kiếm lịch sử…"
            aria-label="Tìm kiếm cuộc trò chuyện"
            className="w-full rounded-lg border border-transparent bg-[var(--surface-hover)]/65 py-1.5 pl-8 pr-7 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--surface-elevated)] focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Conversation list */}
      <nav
        aria-label="Lịch sử cuộc trò chuyện"
        className="chat-scroll flex-1 overflow-y-auto px-2 pb-3"
      >
        {!hydrated && groups.length === 0 ? (
          <div className="space-y-2 px-2.5 py-2" aria-hidden="true">
            <div className="h-3 w-16 animate-pulse rounded bg-[var(--surface-hover)]" />
            <div className="h-7 w-full animate-pulse rounded-lg bg-[var(--surface-hover)]/75" />
            <div className="h-7 w-5/6 animate-pulse rounded-lg bg-[var(--surface-hover)]/65" />
            <div className="h-7 w-4/5 animate-pulse rounded-lg bg-[var(--surface-hover)]/50" />
          </div>
        ) : groups.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
              {search.trim()
                ? "Không tìm thấy cuộc trò chuyện nào khớp với từ khóa."
                : "Chưa có cuộc trò chuyện nào. Hãy gửi tin nhắn đầu tiên để bắt đầu."}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--ink-muted)]">
                  {group.label}
                </div>
                <ul className="space-y-0.5">
                  {group.items.map((conv) => {
                    const isActive = activeView === "chat" && conv.id === activeId;
                    const isEditing = conv.id === editingId;
                    const isConfirmingDelete = conv.id === confirmDeleteId;

                    if (isEditing) {
                      return (
                        <li key={conv.id} className="px-1 py-0.5">
                          <div className="flex items-center gap-1 rounded-lg border border-[var(--accent)] bg-[var(--surface-elevated)] px-2 py-1">
                            <input
                              ref={editInputRef}
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  commitEdit(conv.id);
                                } else if (e.key === "Escape") {
                                  setEditingId(null);
                                }
                              }}
                              aria-label="Tên mới của cuộc trò chuyện"
                              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--ink-primary)] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => commitEdit(conv.id)}
                              aria-label="Lưu tên mới"
                              className="cursor-pointer rounded p-1 text-emerald-600 hover:bg-[var(--surface-hover)] dark:text-emerald-400"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              aria-label="Hủy đổi tên"
                              className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-hover)]"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    }

                    return (
                      <li
                        key={conv.id}
                        className={`group relative flex items-center rounded-lg transition-colors ${
                          isActive
                            ? "bg-[var(--surface-hover)] text-[var(--ink-primary)]"
                            : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)]/70 hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectConversation(conv.id);
                            if (mobileOpen) onCloseMobile();
                          }}
                          className={`min-w-0 flex-1 cursor-pointer truncate py-2 pl-2.5 text-left text-[13px] ${
                            isConfirmingDelete
                              ? "pr-14"
                              : onAutoTitleConversation && conv.messages.length > 0
                                ? "pr-2 group-hover:pr-[98px] group-focus-within:pr-[98px]"
                                : "pr-2 group-hover:pr-[74px] group-focus-within:pr-[74px]"
                          } ${isActive ? "font-medium" : "font-normal"}`}
                          title={conv.title}
                        >
                          {conv.title}
                        </button>

                        {isConfirmingDelete ? (
                          <div className="absolute right-1 flex items-center gap-0.5 rounded-md bg-[var(--surface-elevated)] px-0.5 py-0.5 shadow-sm">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteConversation(conv.id);
                                setConfirmDeleteId(null);
                              }}
                              aria-label="Xác nhận xóa"
                              title="Xác nhận xóa"
                              className="cursor-pointer rounded p-1 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              aria-label="Hủy xóa"
                              title="Hủy xóa"
                              className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-hover)]"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="pointer-events-none absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                            {onAutoTitleConversation &&
                              conv.messages.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAutoTitleConversation(conv.id)
                                  }
                                  disabled={autoTitlingId === conv.id}
                                  aria-label="Đặt tên bằng AI"
                                  title="Đặt tên bằng AI"
                                  className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--accent)] disabled:cursor-wait"
                                >
                                  {autoTitlingId === conv.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                                  ) : (
                                    <Sparkles className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => onTogglePin(conv.id)}
                              aria-label={conv.pinned ? "Bỏ ghim" : "Ghim"}
                              title={conv.pinned ? "Bỏ ghim" : "Ghim"}
                              className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-primary)]"
                            >
                              {conv.pinned ? (
                                <PinOff className="h-3.5 w-3.5" />
                              ) : (
                                <Pin className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(conv)}
                              aria-label="Đổi tên"
                              title="Đổi tên"
                              className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-primary)]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(conv.id)}
                              aria-label="Xóa"
                              title="Xóa"
                              className="cursor-pointer rounded p-1 text-[var(--ink-muted)] hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </nav>

      {/* Footer: Unified Account & Theme */}
      <div className="shrink-0 space-y-2 border-t border-[var(--border-subtle)] p-2.5">
        {!hydrated && !user ? (
          <div
            className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-2.5"
            aria-hidden="true"
          >
            <div className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-[var(--surface-hover)]" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3 w-20 animate-pulse rounded bg-[var(--surface-hover)]" />
              <div className="h-2.5 w-28 animate-pulse rounded bg-[var(--surface-hover)]/70" />
            </div>
          </div>
        ) : user ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-2">
            <button
              type="button"
              onClick={() => {
                onOpenSettings();
                if (mobileOpen) onCloseMobile();
              }}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg text-left transition-opacity hover:opacity-85"
              title={
                apiConfigured
                  ? `Cài đặt API (${apiStatusLabel})`
                  : "Cài đặt API — Chưa cấu hình"
              }
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-[var(--accent-ink)]">
                {(user.name.trim()[0] || user.email[0] || "U").toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--ink-primary)]">
                  {user.name}
                </div>
                <div className="truncate text-[11px] text-[var(--ink-muted)]">
                  {user.email}
                </div>
              </div>
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => {
                  onOpenSettings();
                  if (mobileOpen) onCloseMobile();
                }}
                aria-label="Cài đặt API"
                title={
                  apiConfigured
                    ? `Cài đặt API (${apiStatusLabel})`
                    : "Cài đặt API — Chưa cấu hình"
                }
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Đăng xuất"
                title="Đăng xuất"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-[var(--ink-primary)]">
                Tài khoản khách
              </span>
              <button
                type="button"
                onClick={() => {
                  onOpenSettings();
                  if (mobileOpen) onCloseMobile();
                }}
                aria-label="Cài đặt API"
                title={
                  apiConfigured
                    ? `Cài đặt API (${apiStatusLabel})`
                    : "Cài đặt API — Chưa cấu hình"
                }
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onOpenAuth("login");
                  if (mobileOpen) onCloseMobile();
                }}
                className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                Đăng nhập
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenAuth("register");
                  if (mobileOpen) onCloseMobile();
                }}
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-transparent px-2.5 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                Đăng ký
              </button>
            </div>
          </div>
        )}

        <div
          role="radiogroup"
          aria-label="Chế độ giao diện"
          className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-hover)]/70 p-1"
        >
          {THEME_OPTIONS.map(({ mode, label, icon: Icon }) => {
            const selected = theme === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setTheme(mode)}
                className={`flex cursor-pointer items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                  selected
                    ? "bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop collapsible sidebar (kept mounted to avoid unmount/remount jank) */}
      <aside
        className={`hidden h-full shrink-0 overflow-hidden border-r border-[var(--border-subtle)] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none md:block ${
          open ? "w-[268px]" : "w-0 border-r-0 pointer-events-none"
        }`}
        aria-hidden={!open}
        inert={!open}
      >
        <div
          className={`h-full w-[268px] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none ${
            open ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          {sidebarContent}
        </div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/45 transition-opacity"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full border-r border-[var(--border-subtle)] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
