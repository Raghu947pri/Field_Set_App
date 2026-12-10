"use client";
// Two-state colour-scheme toggle: "follow the system" or "the opposite of the
// system", stored literally. Toggling back to the system's scheme removes the
// stored value instead of pinning it.
import { useEffect } from "react";
import { Moon, Sun } from "lucide-react";
import { SCHEME_KEY, applyStored, resolvedScheme, systemScheme } from "@/lib/scheme";

export function ThemeToggle() {
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SCHEME_KEY || e.key === null) applyStored(e.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function toggle() {
    const target = resolvedScheme() === "dark" ? "light" : "dark";
    let stored: string | null = target;
    try {
      if (target === systemScheme()) {
        localStorage.removeItem(SCHEME_KEY);
        stored = null;
      } else {
        localStorage.setItem(SCHEME_KEY, target);
      }
    } catch {
      // Storage blocked: still apply the scheme for this page view.
    }
    applyStored(stored);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="inline-flex size-9 items-center justify-center rounded-md border border-line text-ink-2 hover:bg-surface-2 hover:text-ink"
    >
      <span className="when-light items-center" aria-hidden="true">
        <Moon size={16} />
      </span>
      <span className="when-dark items-center" aria-hidden="true">
        <Sun size={16} />
      </span>
      <span className="when-light sr-only">Switch to dark theme</span>
      <span className="when-dark sr-only">Switch to light theme</span>
    </button>
  );
}
