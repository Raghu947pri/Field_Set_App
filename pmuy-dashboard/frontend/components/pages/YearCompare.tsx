"use client";
// Two-year comparison of national facts. Each value shows where it came from;
// a year without a published figure stays empty rather than estimated.
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight } from "lucide-react";
import type { FyFact } from "@/lib/history";
import type { SourceRef } from "@/lib/sources";
import { fmtNum, fmtPct, fmtSigned } from "@/lib/format";
import { KindBadge } from "@/components/ui/primitives";
import { downloadText, toCsv } from "@/lib/csv";

export function YearCompare({ facts, years, sources }: { facts: FyFact[]; years: string[]; sources: Record<string, SourceRef> }) {
  const [a, setA] = useState("2021-22");
  const [b, setB] = useState("2024-25");
  const groups = useMemo(() => [...new Set(facts.map((f) => f.group))], [facts]);

  const fmt = (f: FyFact, v: number | undefined) => (v === undefined ? "—" : f.unit === "%" ? fmtPct(v, f.decimals) : fmtNum(v, f.decimals));

  function exportCsv() {
    const rows = facts.map((f) => ({ f, va: f.values[a], vb: f.values[b] }));
    downloadText(
      `pmuy-fy-${a}-vs-${b}.csv`,
      toCsv(
        rows,
        [
          { key: "group", header: "Group", value: (r) => r.f.group },
          { key: "indicator", header: "Indicator", value: (r) => r.f.label },
          { key: "unit", header: "Unit", value: (r) => r.f.unit },
          { key: "kind", header: "Kind", value: (r) => r.f.kind },
          { key: "a", header: `FY ${a}`, value: (r) => r.va?.value ?? null },
          { key: "a_src", header: `FY ${a} source`, value: (r) => r.va?.sourceId ?? null },
          { key: "a_note", header: `FY ${a} note`, value: (r) => r.va?.note ?? r.f.gaps?.[a] ?? null },
          { key: "b", header: `FY ${b}`, value: (r) => r.vb?.value ?? null },
          { key: "b_src", header: `FY ${b} source`, value: (r) => r.vb?.sourceId ?? null },
          { key: "b_note", header: `FY ${b} note`, value: (r) => r.vb?.note ?? r.f.gaps?.[b] ?? null },
          { key: "change", header: "Change", value: (r) => (r.va && r.vb ? r.vb.value - r.va.value : null) },
        ],
        [`PMUY national facts, FY ${a} vs FY ${b}`, "Empty value: no figure published for that year (the note column gives the reason where one is known)"],
      ),
    );
  }

  return (
    <section id="compare-years" aria-labelledby="yc-heading" className="card flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 id="yc-heading" className="text-sm font-semibold">Compare two fiscal years</h2>
          <p className="mt-0.5 text-xs text-ink-2">National figures for any two years, with the change. Prices and subsidy are the values in force on the date named.</p>
        </div>
        <button type="button" onClick={exportCsv} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-surface-2 hover:text-ink">
          Download CSV
        </button>
      </div>
      <div className="no-print flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <YearSelect id="fy-a" label="From" value={a} years={years} onChange={setA} />
        <button
          type="button"
          onClick={() => {
            setA(b);
            setB(a);
          }}
          className="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-2 hover:bg-surface-2 hover:text-ink"
          aria-label="Swap the two years"
          title="Swap"
        >
          <ArrowLeftRight size={14} aria-hidden="true" />
        </button>
        <YearSelect id="fy-b" label="To" value={b} years={years} onChange={setB} />
      </div>
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Year comparison table">
        <table className="w-full min-w-[44rem] text-sm">
          <caption className="sr-only">National PMUY facts, FY {a} compared with FY {b}</caption>
          <thead className="text-xs text-ink-2">
            <tr className="border-b border-line">
              <th scope="col" className="px-4 py-2 text-start font-medium">Indicator</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">FY {a}</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">FY {b}</th>
              <th scope="col" className="px-4 py-2 text-end font-medium">Change</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr>
                <th scope="rowgroup" colSpan={4} className="bg-surface-2 px-4 py-1.5 text-start text-[0.6875rem] font-semibold uppercase tracking-wide text-ink-2">{g}</th>
              </tr>
              {facts
                .filter((f) => f.group === g)
                .map((f) => {
                  const va = f.values[a];
                  const vb = f.values[b];
                  const d = va && vb ? vb.value - va.value : null;
                  const pct = va && vb && va.value !== 0 && f.unit !== "%" ? (d! / va.value) * 100 : null;
                  return (
                    <tr key={f.id} className="border-b border-line last:border-0">
                      <th scope="row" className="px-4 py-2 text-start font-normal">
                        <span className="flex flex-wrap items-center gap-1.5">
                          {f.label} <span className="text-xs text-ink-3">({f.unit})</span> <KindBadge kind={f.kind} />
                        </span>
                      </th>
                      <Cell f={f} v={va} gap={f.gaps?.[a]} fmt={fmt} sources={sources} />
                      <Cell f={f} v={vb} gap={f.gaps?.[b]} fmt={fmt} sources={sources} />
                      <td className="num px-4 py-2 text-end">
                        {d === null ? (
                          <span className="text-ink-3">—</span>
                        ) : (
                          <>
                            <span className="font-medium">{fmtSigned(d, f.decimals)}</span>
                            {pct !== null && <span className="ms-1.5 text-xs text-ink-2">({fmtPct(pct, 1, true)})</span>}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          ))}
        </table>
      </div>
      <p className="border-t border-line px-4 py-2.5 text-xs text-ink-2">
        &ldquo;—&rdquo; means no figure was published for that year; where the reason is known it is shown instead. Sources are listed on{" "}
        <Link className="link" href="/sources">Sources &amp; validation</Link>.
      </p>
    </section>
  );
}

function YearSelect({ id, label, value, years, onChange }: { id: string; label: string; value: string; years: string[]; onChange: (v: string) => void }) {
  return (
    <label htmlFor={id} className="flex items-center gap-1.5 text-xs text-ink-2">
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink">
        {years.map((y) => (
          <option key={y} value={y}>FY {y}</option>
        ))}
      </select>
    </label>
  );
}

function Cell({
  f, v, gap, fmt, sources,
}: {
  f: FyFact;
  v: { value: number; sourceId: string; note?: string } | undefined;
  gap?: string;
  fmt: (f: FyFact, v: number | undefined) => string;
  sources: Record<string, SourceRef>;
}) {
  if (!v) return <td className={`px-3 py-2 text-end text-ink-3 ${gap ? "text-xs" : ""}`}>{gap ?? "—"}</td>;
  const s = sources[v.sourceId];
  return (
    <td className="px-3 py-2 text-end align-top">
      <span className="num font-medium" title={v.note}>{fmt(f, v.value)}</span>
      {s && (
        <Link href={`/sources#src-${s.id}`} className="block truncate text-[0.6875rem] text-ink-3 hover:text-ink-2" title={`${s.title}${v.note ? ` — ${v.note}` : ""}`}>
          {s.short}
        </Link>
      )}
    </td>
  );
}
