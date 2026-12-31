"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { loadTheme, saveTheme } from "@/lib/storage";
import type { ThemeMode } from "@/types/chat";

interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: "light" | "dark";
  setTheme: (next: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      listeners.delete(listener);
    };
  }
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onMediaChange = () => listener();
  const onStorage = (e: StorageEvent) => {
    if (e.key === "ai-chat-theme") listener();
  };
  media.addEventListener("change", onMediaChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", onMediaChange);
    window.removeEventListener("storage", onStorage);
  };
}

function getSystemIsDark(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function getThemeSnapshot(): ThemeMode {
  return loadTheme();
}

function getThemeServerSnapshot(): ThemeMode {
  return "system";
}

function getResolvedSnapshot(): "light" | "dark" {
  const mode = loadTheme();
  const isDark = mode === "dark" || (mode === "system" && getSystemIsDark());
  return isDark ? "dark" : "light";
}

function getResolvedServerSnapshot(): "light" | "dark" {
  return "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(
    subscribe,
    getThemeSnapshot,
    getThemeServerSnapshot,
  );
  const resolvedTheme = useSyncExternalStore(
    subscribe,
    getResolvedSnapshot,
    getResolvedServerSnapshot,
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
  }, [resolvedTheme]);

  const setTheme = useCallback((next: ThemeMode) => {
    saveTheme(next);
    const isDark = next === "dark" || (next === "system" && getSystemIsDark());
    document.documentElement.classList.toggle("dark", isDark);
    notifyListeners();
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
