"use client";
// Global search (Ctrl/⌘ K or "/"): pages, States/UTs, districts, indicators
// and sources. A native modal <dialog> supplies focus containment, Esc and
// focus return; the list follows the combobox/listbox pattern.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Search } from "lucide-react";
import clsx from "clsx";

export interface SearchEntry {
  kind: "Page" | "State/UT" | "District" | "Indicator" | "Source";
  label: string;
  hint: string;
  href: string;
  keywords?: string;
}

function norm(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

function score(entry: SearchEntry, q: string): number {
  const label = norm(entry.label);
  const hay = `${label} ${norm(entry.hint)} ${norm(entry.keywords ?? "")}`;
  if (!q) return entry.kind === "Page" ? 1 : 0;
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (label.split(" ").some((w) => w.startsWith(q))) return 60;
  const terms = q.split(" ");
  if (terms.every((t) => hay.includes(t))) return 40 - Math.min(label.length, 30) / 10;
  return 0;
}

const KIND_ORDER: Record<SearchEntry["kind"], number> = { Page: 0, "State/UT": 1, Indicator: 2, District: 3, Source: 4 };

export function CommandPalette({ index }: { index: SearchEntry[] }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const router = useRouter();
  const listId = useId();
  const titleId = useId();

  const results = useMemo(() => {
    const nq = norm(q);
    return index
      .map((e) => ({ e, s: score(e, nq) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s || KIND_ORDER[a.e.kind] - KIND_ORDER[b.e.kind] || a.e.label.localeCompare(b.e.label))
      .slice(0, 40)
      .map((r) => r.e);
  }, [index, q]);

  const open = useCallback(() => {
    setQ("");
    setActive(0);
    dialogRef.current?.showModal();
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialogRef.current?.open) dialogRef.current.close();
        else open();
      } else if (e.key === "/" && !typing && !dialogRef.current?.open) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Light dismiss where `closedby` is unsupported (Safari).
  useEffect(() => {
    const d = dialogRef.current;
    if (!d || "closedBy" in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const outside = (e: PointerEvent) => {
      const r = d.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const down = (e: PointerEvent) => { pressedOutside = outside(e); };
    const up = (e: PointerEvent) => { if (pressedOutside && outside(e)) d.close(); };
    d.addEventListener("pointerdown", down);
    d.addEventListener("pointerup", up);
    return () => {
      d.removeEventListener("pointerdown", down);
      d.removeEventListener("pointerup", up);
    };
  }, []);

  function go(entry: SearchEntry | undefined) {
    if (!entry) return;
    dialogRef.current?.close();
    router.push(entry.href);
  }

  function onInputKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[active]);
    }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-surface px-3 text-left text-[0.8125rem] text-ink-3 hover:border-line-strong sm:max-w-sm"
      >
        <Search size={15} aria-hidden="true" />
        <span className="truncate">Search States, districts, indicators…</span>
        <kbd className="mono ml-auto hidden rounded border border-line px-1.5 text-[0.6875rem] text-ink-3 sm:inline">Ctrl K</kbd>
      </button>
      <dialog
        ref={dialogRef}
        closedby="any"
        aria-labelledby={titleId}
        className="m-auto mt-[12vh] w-[min(640px,calc(100vw-2rem))] max-h-[70vh] overflow-hidden rounded-xl border border-line-strong bg-surface p-0 text-ink shadow-2xl"
      >
        <h1 id={titleId} className="sr-only">Search the dashboard</h1>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={16} aria-hidden="true" className="text-ink-3" />
          <input
            ref={inputRef}
            autoFocus
            type="search"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results.length ? `${listId}-${active}` : undefined}
            aria-label="Search"
            placeholder="Type a State, district, indicator or page"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKey}
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-ink-3"
          />
        </div>
        <ul id={listId} role="listbox" aria-label="Results" className="max-h-[calc(70vh-3.25rem)] overflow-y-auto p-2">
          {results.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-ink-3" role="presentation">
              No matches. Try a State name, a district or an indicator such as “refill”.
            </li>
          )}
          {results.map((r, i) => (
            <li
              key={`${r.kind}-${r.href}-${r.label}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerMove={() => setActive(i)}
              onClick={() => go(r)}
              className={clsx(
                "flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm",
                i === active ? "bg-accent-soft" : "",
              )}
            >
              <span className="mono w-20 shrink-0 text-[0.6875rem] uppercase tracking-wide text-ink-3">{r.kind}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{r.label}</span>
                <span className="block truncate text-xs text-ink-3">{r.hint}</span>
              </span>
              {i === active && <CornerDownLeft size={14} aria-hidden="true" className="text-ink-3" />}
            </li>
          ))}
        </ul>
      </dialog>
    </>
  );
}
