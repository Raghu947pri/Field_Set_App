"use client";
// Scheme timeline: every event is an official statement with its source and
// the exact wording. Filters (category, year, text) sit in one row above the
// list they scope and report how many events they leave.
import { useMemo, useState } from "react";
import clsx from "clsx";
import {
  AlertTriangle, BadgeIndianRupee, Flag, HeartHandshake, Rocket, ScrollText, Tag, Target, type LucideIcon,
} from "lucide-react";
import type { EventCategory, TimelineEvent } from "@/lib/types";
import type { SourceRef } from "@/lib/sources";
import { fmtDate, fmtNum } from "@/lib/format";
import { SourceChip } from "@/components/ui/primitives";

export const CATEGORY_META: Record<EventCategory, { label: string; Icon: LucideIcon }> = {
  launch: { label: "Launch", Icon: Rocket },
  target: { label: "Target / expansion", Icon: Target },
  milestone: { label: "Milestone", Icon: Flag },
  subsidy: { label: "Subsidy", Icon: BadgeIndianRupee },
  price: { label: "Price", Icon: Tag },
  relief: { label: "Relief", Icon: HeartHandshake },
  policy: { label: "Policy", Icon: ScrollText },
  crisis: { label: "Supply crisis", Icon: AlertTriangle },
};
const ORDER = Object.keys(CATEGORY_META) as EventCategory[];

export function TimelineExplorer({ events, sources }: { events: TimelineEvent[]; sources: Record<string, SourceRef> }) {
  const [cats, setCats] = useState<Set<EventCategory>>(new Set(ORDER));
  const [year, setYear] = useState("all");
  const [q, setQ] = useState("");

  const years = useMemo(() => [...new Set(events.map((e) => e.date.slice(0, 4)))].sort(), [events]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of events) c[e.category] = (c[e.category] ?? 0) + 1;
    return c;
  }, [events]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return events
      .filter((e) => cats.has(e.category))
      .filter((e) => year === "all" || e.date.startsWith(year))
      .filter((e) => !needle || `${e.title} ${e.quote ?? ""}`.toLowerCase().includes(needle))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [events, cats, year, q]);

  const byYear = useMemo(() => {
    const m = new Map<string, TimelineEvent[]>();
    for (const e of shown) {
      const y = e.date.slice(0, 4);
      m.set(y, [...(m.get(y) ?? []), e]);
    }
    return [...m.entries()];
  }, [shown]);

  const toggle = (c: EventCategory) =>
    setCats((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next.size ? next : new Set(ORDER);
    });
  const filtered = cats.size !== ORDER.length || year !== "all" || q.trim() !== "";

  return (
    <section aria-labelledby="events-heading" className="card flex flex-col">
      <div className="border-b border-line px-4 py-3">
        <h2 id="events-heading" className="text-sm font-semibold">Scheme events, 2016 to 2026</h2>
        <p className="mt-0.5 text-xs text-ink-2">Each event is taken from an official release; open it to read the exact wording.</p>
      </div>
      <div className="no-print flex flex-col gap-2 border-b border-line px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Event categories">
          {ORDER.filter((c) => counts[c]).map((c) => {
            const { label, Icon } = CATEGORY_META[c];
            const on = cats.has(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(c)}
                className={clsx(
                  "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs",
                  on ? "border-line-strong bg-surface-3 text-ink" : "border-line text-ink-3 hover:text-ink-2",
                )}
              >
                <Icon size={12} aria-hidden="true" /> {label}
                <span className="num text-ink-3">{counts[c]}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-ink-2">
            Year
            <select value={year} onChange={(e) => setYear(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink">
              <option value="all">All years</option>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-ink-2">
            <span className="sr-only">Search events</span>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search titles and quotes"
              className="h-8 w-56 rounded-md border border-line bg-surface px-2 text-sm text-ink placeholder:text-ink-3"
            />
          </label>
          <p className="text-xs text-ink-2" role="status">
            {shown.length} of {events.length} events
          </p>
          {filtered && (
            <button
              type="button"
              onClick={() => {
                setCats(new Set(ORDER));
                setYear("all");
                setQ("");
              }}
              className="text-xs text-ink-2 underline-offset-2 hover:text-ink hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>
      <div className="max-h-[44rem] overflow-y-auto px-4 py-3" tabIndex={0} aria-label="Events">
        {byYear.length === 0 && <p className="text-sm text-ink-2">No events match these filters.</p>}
        {byYear.map(([y, list]) => (
          <div key={y} className="relative">
            <h3 className="sticky top-0 z-[1] -mx-4 bg-surface/95 px-4 py-1.5 text-xs font-semibold text-ink-2 backdrop-blur">{y}</h3>
            <ol className="ms-2 border-s border-line ps-4">
              {list.map((e) => {
                const { label, Icon } = CATEGORY_META[e.category] ?? CATEGORY_META.policy;
                return (
                  <li key={`${e.date}-${e.title}`} className="relative pb-3">
                    <span aria-hidden="true" className="absolute -start-[1.4rem] top-1 flex size-[1.1rem] items-center justify-center rounded-full border border-line bg-surface text-ink-2">
                      <Icon size={10} />
                    </span>
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <time dateTime={e.date} className="mono text-[0.6875rem] text-ink-3">{fmtDate(e.date)}</time>
                      <span className="text-[0.6875rem] text-ink-3">· {label}</span>
                    </div>
                    <p className="text-sm font-medium leading-snug">{e.title}</p>
                    {e.value !== null && e.unit && (
                      <p className="num text-xs text-ink-2">
                        <span className="font-semibold text-ink">{fmtNum(e.value, e.value % 1 === 0 ? 0 : 2)}</span> {e.unit}
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <SourceChip source={sources[e.source_id]} />
                      {e.quote && (
                        <details className="text-xs text-ink-2">
                          <summary className="cursor-pointer select-none text-ink-3 hover:text-ink-2">Official wording</summary>
                          <blockquote className="mt-1 max-w-2xl border-s-2 border-line-strong ps-3 italic leading-relaxed">“{e.quote}”</blockquote>
                        </details>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}
