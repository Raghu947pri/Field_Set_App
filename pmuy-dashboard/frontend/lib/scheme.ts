"use client";
// Resolved colour scheme for code that cannot use CSS (canvas charts, WebGL
// map). Mirrors the CSS rule: data-theme on <html> wins, otherwise the system
// preference. Subscribes to both, so charts re-render on any change.
import { useSyncExternalStore } from "react";
import type { Scheme } from "./palette";
import { SCHEME_KEY } from "./scheme-key";

export { SCHEME_KEY };
const QUERY = "(prefers-color-scheme: dark)";

export function systemScheme(): Scheme {
  return window.matchMedia(QUERY).matches ? "dark" : "light";
}

export function resolvedScheme(): Scheme {
  const t = document.documentElement.getAttribute("data-theme");
  return t === "dark" || t === "light" ? t : systemScheme();
}

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", onChange);
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    mq.removeEventListener("change", onChange);
    mo.disconnect();
  };
}

export function useScheme(): Scheme {
  return useSyncExternalStore(subscribe, resolvedScheme, () => "light");
}

/** Applies a stored override (or clears it) — shared by the toggle and the storage-event sync. */
export function applyStored(value: string | null): void {
  const root = document.documentElement;
  if (value === "light" || value === "dark") root.setAttribute("data-theme", value);
  else root.removeAttribute("data-theme");
}
