import { useSyncExternalStore } from "react";

const root = document.documentElement;
const listeners = new Set<() => void>();

export function setDark(dark: boolean) {
  root.classList.toggle("dark", dark);
  try {
    localStorage.setItem("theme", dark ? "dark" : "light");
  } catch {
    // Storage is blocked. The choice still applies to this page.
  }
  for (const notify of listeners) notify();
}

export const useDark = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => root.classList.contains("dark"),
  );
