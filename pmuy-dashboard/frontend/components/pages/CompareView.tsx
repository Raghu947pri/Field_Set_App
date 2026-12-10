"use client";
// Side-by-side comparison of up to five States/UTs. The selection lives in the
// URL (?s=UP,BR,,WB): a State keeps its position, and so its colour, until it
// is removed, so removing one never repaints the others. All-India is a
// neutral reference, never a categorical hue.
import { useCallback, useMemo } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Plus, X } from "lucide-react";
import type { Metric } from "@/lib/metrics";
import type { SourceRef } from "@/lib/sources";
import { rank } from "@/lib/ranking";
import { fmtValue, fmtSigned, fmtNum } from "@/lib/format";
import { PALETTES, REGION_ORDER } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Card, EmptyState, KindBadge, Sources } from "@/components/ui/primitives";

export interface CompareState {
  code: string;
  name: string;
  region: string;
  kind: "State" | "UT";
  values: Record<string, number | null>;
  pcc: Record<string, number | null>;
  zeroShare: Record<string, number | null>;
}

export interface CompareViewProps {
  states: CompareState[];
  metrics: Metric[];
  national: Record<string, number | null>;
  nationalPcc: Record<string, number | null>;
  nationalZeroShare: Record<string, number | null>;
  sources: Record<string, SourceRef>;
}

const MAX = 5;
const FY_PCC = ["2021-22", "2022-23", "2023-24", "2024-25", "2025-26"];
const FY_ZERO = ["2020-21", "2021-22", "2022-23", "2023-24", "2024-25"];

export function CompareView({ states, metrics, national, nationalPcc, nationalZeroShare, sources }: CompareViewProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const scheme = useScheme();
  const p = PALETTES[scheme];
  const byCode = useMemo(() => new Map(states.map((s) => [s.code, s])), [states]);

  // Positions are preserved: "UP,,WB" keeps WB in slot 2.
  const slots: string[] = useMemo(() => {
    const raw = (params.get("s") ?? "").split(",").slice(0, MAX).map((c) => (byCode.has(c.toUpperCase()) ? c.toUpperCase() : ""));
    const seen = new Set<string>();
    return raw.map((c) => (c && !seen.has(c) ? (seen.add(c), c) : ""));
  }, [params, byCode]);
  const selected = slots.map((c, i) => ({ code: c, slot: i })).filter((x) => x.code);

  const write = useCallback(
    (next: string[]) => {
      while (next.length && !next[next.length - 1]) next.pop();
      const q = new URLSearchParams(params.toString());
      if (next.length) q.set("s", next.join(","));
      else q.delete("s");
      router.replace(`${pathname}${q.toString() ? `?${q}` : ""}`, { scroll: false });
    },
    [params, pathname, router],
  );
  const add = (code: string) => {
    if (!code || slots.includes(code)) return;
    const next = [...slots];
    const empty = next.indexOf("");
    if (empty >= 0) next[empty] = code;
    else if (next.length < MAX) next.push(code);
    else return;
    write(next);
  };
  const remove = (code: string) => write(slots.map((c) => (c === code ? "" : c)));
  const full = selected.length >= MAX;

  const ranks = useMemo(() => {
    const out: Record<string, Map<string, { rank: number | null; of: number }>> = {};
    for (const m of metrics) {
      const r = rank(states.map((s) => ({ code: s.code, value: s.values[m.id] ?? null })), m.direction);
      out[m.id] = new Map(r.map((x) => [x.code, { rank: x.rank, of: x.of }]));
    }
    return out;
  }, [states, metrics]);

  const presets = useMemo(() => {
    const top = (id: string, dir: "high" | "low") =>
      states
        .filter((s) => s.values[id] !== null && s.values[id] !== undefined)
        .sort((a, b) => (dir === "high" ? b.values[id]! - a.values[id]! : a.values[id]! - b.values[id]!))
        .slice(0, MAX)
        .map((s) => s.code);
    return [
      { label: "Five largest PMUY bases", codes: top("pmuy_connections", "high") },
      { label: "Most refills per connection", codes: top("pmuy_pcc_fy26", "high") },
      { label: "Fewest refills per connection", codes: top("pmuy_pcc_fy26", "low") },
    ];
  }, [states]);

  const colorOf = (slot: number) => p.categorical[slot];
  const chosen = selected.map((x) => ({ ...byCode.get(x.code)!, slot: x.slot }));

  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Choose States and UTs to compare" className="card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-0 max-w-full flex-col gap-1 text-xs font-medium text-ink-2">
            Add a State/UT ({selected.length} of {MAX})
            <select
              className="h-9 w-56 max-w-full rounded-md border border-line bg-surface px-2 text-sm text-ink disabled:opacity-50"
              value=""
              disabled={full}
              onChange={(e) => add(e.target.value)}
            >
              <option value="">{full ? "Remove one to add another" : "Choose…"}</option>
              {REGION_ORDER.map((r) => (
                <optgroup key={r} label={`${r} region`}>
                  {states
                    .filter((s) => s.region === r && !slots.includes(s.code))
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name}
                        {s.kind === "UT" ? " (UT)" : ""}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Presets">
            <span className="text-xs text-ink-3">Presets:</span>
            {presets.map((pr) => (
              <button
                key={pr.label}
                type="button"
                onClick={() => write(pr.codes)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                <Plus size={12} aria-hidden="true" /> {pr.label}
              </button>
            ))}
            {selected.length > 0 && (
              <button type="button" onClick={() => write([])} className="h-8 px-2 text-xs text-ink-2 underline-offset-2 hover:text-ink hover:underline">
                Clear
              </button>
            )}
          </div>
        </div>
        {selected.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Selected">
            {chosen.map((s) => (
              <li key={s.code} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2 py-1 pe-1 ps-2.5 text-sm">
                <span aria-hidden="true" className="inline-block size-2.5 rounded-full" style={{ background: colorOf(s.slot) }} />
                <Link href={`/states/${s.code}`} className="hover:underline">{s.name}</Link>
                <button
                  type="button"
                  onClick={() => remove(s.code)}
                  aria-label={`Remove ${s.name}`}
                  className="inline-flex size-6 items-center justify-center rounded-full text-ink-2 hover:bg-surface-3 hover:text-ink"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected.length === 0 ? (
        <EmptyState title="Pick up to five States or UTs">
          Use the menu or a preset above. The selection is kept in the page address, so a comparison can be bookmarked or shared. You
          can also tick States in the <Link className="link" href="/states">rankings table</Link> or use compare mode on the{" "}
          <Link className="link" href="/map">map</Link>.
        </EmptyState>
      ) : (
        <>
          <section aria-labelledby="mult-heading" className="flex flex-col gap-3">
            <h2 id="mult-heading" className="text-base font-semibold">Indicator by indicator</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {metrics.map((m) => (
                <MetricCard
                  key={m.id}
                  m={m}
                  rows={chosen.map((s) => ({ code: s.code, name: s.name, color: colorOf(s.slot), value: s.values[m.id] ?? null, rank: ranks[m.id]?.get(s.code) }))}
                  india={m.extensive ? null : national[m.id] ?? null}
                  inkColor={p.ink2}
                  sources={sources}
                />
              ))}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <SeriesChart
              title="Refills per PMUY connection per year, by fiscal year"
              subtitle="14.2-kg refill equivalents per connection. Dashed: All-India as stated by the Government."
              badges={<><KindBadge kind="observed" /><Sources ids={["ls18_us3110_2026", "ls18_us1869_2025"]} index={sources} /></>}
              filename="pmuy-compare-refills-per-connection"
              ariaLabel="Refills per PMUY connection for the selected States/UTs and All-India"
              unitLabel="refills / year"
              decimals={2}
              xMode="category"
              showSymbols
              series={[
                ...chosen.map((s) => ({ id: s.code, name: s.name, slot: s.slot, points: FY_PCC.map((fy) => ({ x: `FY ${fy}`, y: s.pcc[fy] ?? null, label: `FY ${fy}` })) })),
                { id: "india", name: "All-India", slot: 0, reference: true, points: FY_PCC.map((fy) => ({ x: `FY ${fy}`, y: nationalPcc[fy] ?? null, label: `FY ${fy}` })) },
              ]}
              provenance={["Refills per PMUY connection, selected States/UTs", "Sources: Lok Sabha US 3110 (06.08.2026) Annexure-A; US 1869 (11.12.2025) Annexure-B"]}
            />
            <SeriesChart
              title="Share of PMUY connections with no refill in the year (%)"
              subtitle="No-refill consumers in the fiscal year / connections as on 1 April after it. Dashed: All-India (sum over States/UTs)."
              badges={<><KindBadge kind="calculated" /><Sources ids={["ls18_us3088_2025"]} index={sources} /></>}
              filename="pmuy-compare-no-refill-share"
              ariaLabel="Share of PMUY connections with no refill for the selected States/UTs and All-India"
              unitLabel="%"
              decimals={1}
              suffix="%"
              xMode="category"
              showSymbols
              series={[
                ...chosen.map((s) => ({ id: s.code, name: s.name, slot: s.slot, points: FY_ZERO.map((fy) => ({ x: `FY ${fy}`, y: s.zeroShare[fy] ?? null, label: `FY ${fy}` })) })),
                { id: "india", name: "All-India", slot: 0, reference: true, points: FY_ZERO.map((fy) => ({ x: `FY ${fy}`, y: nationalZeroShare[fy] ?? null, label: `FY ${fy}` })) },
              ]}
              footer="FY 2020-21 was the year of free PMGKY refills, so few connections went without one."
              provenance={["Share of PMUY connections with no refill, selected States/UTs", "Source: Lok Sabha US 3088 (18.12.2025), Annexures A and C"]}
            />
          </div>

          <Card title="All selected indicators in one table" subtitle="Values with rank among all States/UTs with data (# = rank where a better direction exists; pos. = position high to low).">
            <CompareTable metrics={metrics} chosen={chosen} national={national} ranks={ranks} />
          </Card>
        </>
      )}
    </div>
  );
}

interface BarRow {
  code: string;
  name: string;
  color: string;
  value: number | null;
  rank?: { rank: number | null; of: number };
}

function MetricCard({ m, rows, india, inkColor, sources }: { m: Metric; rows: BarRow[]; india: number | null; inkColor: string; sources: Record<string, SourceRef> }) {
  const vals = [...rows.map((r) => r.value), india].filter((v): v is number => v !== null);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  const zero = ((0 - lo) / span) * 100;
  const pos = (v: number) => ({ left: `${Math.min(zero, ((v - lo) / span) * 100)}%`, width: `${Math.max((Math.abs(v) / span) * 100, 0.6)}%` });
  const signed = m.id.includes("change");
  const fmt = (v: number | null) => (signed && v !== null ? fmtSigned(v, 2) : fmtValue(v, m.unit, { compact: true }));
  const dirText = m.direction === "up" ? "higher is better" : m.direction === "down" ? "lower is better" : "no better direction";
  return (
    <section className="card flex flex-col">
      <div className="border-b border-line px-4 py-3">
        <h3 className="text-sm font-semibold leading-snug">
          <Link href={`/methodology#ind-${m.id}`} className="hover:underline">{m.label}</Link>
        </h3>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
          <KindBadge kind={m.kind} /> <span>{m.period}</span> · <span>{dirText}</span>
        </p>
      </div>
      <ul className="flex flex-col gap-2 px-4 py-3">
        {rows.map((r) => (
          <li key={r.code} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-2 text-xs">
            <span className="truncate text-ink" title={r.name}>{r.name}</span>
            <span className="relative h-3.5" aria-hidden="true">
              {r.value !== null && <span className="absolute inset-y-0 rounded-[4px]" style={{ ...pos(r.value), background: r.color }} />}
              {lo < 0 && <span className="absolute inset-y-[-2px] w-px bg-line-strong" style={{ left: `${zero}%` }} />}
            </span>
            <span className="num whitespace-nowrap text-end">
              {r.value === null ? <span className="text-ink-3">no data</span> : fmt(r.value)}
              {r.rank?.rank != null && (
                <span className="ms-1.5 text-[0.6875rem] text-ink-3">
                  {m.direction === "neutral" ? "pos." : "#"}
                  {r.rank.rank}/{r.rank.of}
                </span>
              )}
            </span>
          </li>
        ))}
        {india !== null && (
          <li className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-2 border-t border-dashed border-line pt-2 text-xs">
            <span className="text-ink-2">All-India</span>
            <span className="relative h-3.5" aria-hidden="true">
              <span className="absolute inset-y-0 rounded-[4px] border border-dashed" style={{ ...pos(india), borderColor: inkColor }} />
            </span>
            <span className="num whitespace-nowrap text-end text-ink-2">{fmt(india)}</span>
          </li>
        )}
      </ul>
      <div className="mt-auto border-t border-line px-4 py-2">
        <Sources ids={m.sourceIds.slice(0, 2)} index={sources} />
      </div>
    </section>
  );
}

function CompareTable({
  metrics, chosen, national, ranks,
}: {
  metrics: Metric[];
  chosen: (CompareState & { slot: number })[];
  national: Record<string, number | null>;
  ranks: Record<string, Map<string, { rank: number | null; of: number }>>;
}) {
  const columns: Column<Metric>[] = [
    { key: "label", header: "Indicator", value: (m) => m.label, rowHeader: true, render: (m) => <span title={m.formula ?? undefined}>{m.short}</span> },
    { key: "period", header: "Period", value: (m) => m.period, render: (m) => <span className="text-xs text-ink-2">{m.period}</span> },
    ...chosen.map<Column<Metric>>((s) => ({
      key: s.code,
      header: s.name,
      align: "end",
      value: (m) => s.values[m.id] ?? null,
      render: (m) => {
        const r = ranks[m.id]?.get(s.code);
        return (
          <span className="whitespace-nowrap">
            {fmtValue(s.values[m.id] ?? null, m.unit)}
            {r?.rank != null && <span className="ms-1 text-[0.6875rem] text-ink-3">{m.direction === "neutral" ? "pos." : "#"}{r.rank}</span>}
          </span>
        );
      },
    })),
    {
      key: "india",
      header: "All-India",
      align: "end",
      value: (m) => (m.extensive ? null : national[m.id] ?? null),
      render: (m) => (m.extensive ? <span className="text-ink-3">—</span> : fmtValue(national[m.id] ?? null, m.unit)),
    },
  ];
  return (
    <DataTable
      caption="Selected States/UTs: indicator values"
      columns={columns}
      rows={metrics}
      rowKey={(m) => m.id}
      csvName={`pmuy-compare-${chosen.map((s) => s.code.toLowerCase()).join("-")}`}
      csvProvenance={[`Comparison of ${chosen.map((s) => s.name).join(", ")}`, `Generated from the processed PMUY dataset; ${fmtNum(metrics.length)} indicators, each with its own period`]}
      dense
    />
  );
}
