"use client";
// State/UT rankings explorer:
//  * one sortable table of every State/UT, with a rank beside each metric that
//    has a defensible better/worse direction;
//  * a focus chart for any one metric with the top and bottom five;
//  * a composite index whose weights the reader sets and whose arithmetic
//    (lib/ranking.ts) is printed next to the result;
//  * flag lists that point to possible coverage gaps.
// Ranks are always computed across every State/UT with data. Filters only hide
// rows and recede bars, so a State's rank never changes because of a filter.
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, RotateCcw, Search, X } from "lucide-react";
import type { Metric } from "@/lib/metrics";
import type { SourceRef } from "@/lib/sources";
import type { Direction } from "@/lib/types";
import { composite, rank } from "@/lib/ranking";
import { fmtNum, fmtSigned, fmtValue } from "@/lib/format";
import { REGION_ORDER } from "@/lib/palette";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { RankBars, type RankRow } from "@/components/charts/RankBars";
import { Card, KindBadge, Sources } from "@/components/ui/primitives";

export interface StateRow {
  code: string;
  name: string;
  region: string;
  kind: string;
  values: Record<string, number | null>;
}

interface Props {
  rows: StateRow[];
  metrics: Metric[];
  compositeMetrics: Metric[];
  national: Record<string, number | null>;
  sources: Record<string, SourceRef>;
}

const MAX_COMPARE = 5;
const DIRECTION_TEXT: Record<Direction, string> = {
  up: "higher is better",
  down: "lower is better",
  neutral: "no better/worse direction",
};
const SELECT = "h-9 rounded-md border border-line bg-surface px-2 text-sm text-ink";

function fmtMetric(m: Metric, v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return m.id.includes("change") ? fmtSigned(v) : fmtValue(v, m.unit);
}

export function RankingsExplorer({ rows, metrics, compositeMetrics, national, sources }: Props) {
  const [region, setRegion] = useState("all");
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  const byId = useMemo(() => new Map([...metrics, ...compositeMetrics].map((m) => [m.id, m])), [metrics, compositeMetrics]);

  // Global ranks per metric (rank 1 = best for directional metrics).
  const ranks = useMemo(() => {
    const out: Record<string, { byCode: Map<string, number | null>; of: number }> = {};
    for (const m of byId.values()) {
      const r = rank(rows.map((x) => ({ code: x.code, value: x.values[m.id] ?? null })), m.direction);
      out[m.id] = { byCode: new Map(r.map((x) => [x.code, x.rank])), of: r[0]?.of ?? 0 };
    }
    return out;
  }, [rows, byId]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          (region === "all" || r.region === region) &&
          (kind === "all" || r.kind === kind) &&
          (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase() === q),
      ),
    [rows, region, kind, q],
  );
  const filtered = region !== "all" || kind !== "all" || q !== "";
  const highlight = filtered ? visible.map((r) => r.code) : [];
  const filterText = [
    region !== "all" ? region : null,
    kind !== "all" ? (kind === "UT" ? "Union Territories" : "States") : null,
    q ? `matching “${query.trim()}”` : null,
  ]
    .filter(Boolean)
    .join(", ");

  function toggle(code: string) {
    setSelected((s) => (s.includes(code) ? s.filter((c) => c !== code) : s.length >= MAX_COMPARE ? s : [...s, code]));
  }
  const nameOf = (code: string) => rows.find((r) => r.code === code)?.name ?? code;

  const columns: Column<StateRow>[] = [
    {
      key: "name",
      header: "State/UT",
      rowHeader: true,
      value: (r) => r.name,
      render: (r) => (
        <span className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={selected.includes(r.code)}
            disabled={!selected.includes(r.code) && selected.length >= MAX_COMPARE}
            onChange={() => toggle(r.code)}
            aria-label={`Add ${r.name} to the comparison`}
            className="size-3.5"
          />
          <Link href={`/states/${r.code}`} className="link whitespace-nowrap">
            {r.name}
          </Link>
          {r.kind === "UT" && <span className="rounded bg-surface-3 px-1 text-[0.625rem] font-medium text-ink-2">UT</span>}
        </span>
      ),
    },
    { key: "region", header: "Region", value: (r) => r.region, className: "whitespace-nowrap" },
    ...metrics.map<Column<StateRow>>((m) => ({
      key: m.id,
      header: m.short,
      align: "end",
      title: `${m.label}. ${m.formula ? `Formula: ${m.formula}.` : "Published figure."} ${m.period}. Rank: ${DIRECTION_TEXT[m.direction]}.`,
      value: (r) => r.values[m.id] ?? null,
      render: (r) => {
        const rk = ranks[m.id]?.byCode.get(r.code) ?? null;
        return (
          <span className="inline-flex items-baseline justify-end gap-1.5 whitespace-nowrap">
            <span>{fmtMetric(m, r.values[m.id])}</span>
            {m.direction !== "neutral" && rk !== null && (
              <span className="min-w-[2.2ch] text-start text-[0.6875rem] text-ink-3">
                <span className="sr-only">, rank </span>
                <span aria-hidden="true">#</span>
                {rk}
              </span>
            )}
          </span>
        );
      },
    })),
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* One filter row scopes everything below. */}
      <div className="card flex flex-wrap items-end gap-3 px-4 py-3" role="group" aria-label="Filters">
        <label className="flex min-w-44 flex-col gap-1 text-xs text-ink-2">
          Region
          <select value={region} onChange={(e) => setRegion(e.target.value)} className={SELECT}>
            <option value="all">All regions</option>
            {REGION_ORDER.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-40 flex-col gap-1 text-xs text-ink-2">
          Type
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={SELECT}>
            <option value="all">States and UTs</option>
            <option value="State">States only</option>
            <option value="UT">Union Territories only</option>
          </select>
        </label>
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-ink-2 sm:flex-none">
          Find a State/UT
          <span className="relative">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name or code, e.g. Bihar or BR"
              className={`${SELECT} w-full ps-8`}
            />
          </span>
        </label>
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setRegion("all");
              setKind("all");
              setQuery("");
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            <RotateCcw size={13} aria-hidden="true" /> Clear filters
          </button>
        )}
        <p className="ms-auto self-center text-xs text-ink-2" aria-live="polite">
          Showing {visible.length} of {rows.length}
          {filtered ? ` (${filterText})` : ""}. Ranks are always out of all States/UTs with data.
        </p>
      </div>

      {selected.length > 0 && (
        <div className="card flex flex-wrap items-center gap-2 px-4 py-2.5" role="region" aria-label="Comparison selection">
          <span className="text-xs text-ink-2">
            Selected for comparison ({selected.length}/{MAX_COMPARE}):
          </span>
          {selected.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => toggle(c)}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 text-xs hover:border-line-strong"
              aria-label={`Remove ${nameOf(c)} from the comparison`}
            >
              {nameOf(c)} <X size={12} aria-hidden="true" />
            </button>
          ))}
          <Link
            href={`/compare?s=${selected.join(",")}`}
            className="ms-auto inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-ink hover:opacity-90"
          >
            Compare side by side <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}

      <Card
        title="All States and UTs"
        subtitle={
          <>
            Values as published or calculated from PPAC&apos;s State tables. A <span className="num">#</span> rank appears only where a metric has a
            better/worse direction; hover a column header for its formula, or open the definitions below the table.
          </>
        }
        actions={<Sources ids={["ppac_lpg_profile_h1_fy27", "pmuy_bsc_state"]} index={sources} />}
      >
        {visible.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-2">No State or UT matches these filters.</p>
        ) : (
          <DataTable
            caption="States and UTs with each metric and, where it has a direction, its rank (1 = best)"
            captionHidden
            rows={visible}
            columns={columns}
            rowKey={(r) => r.code}
            initialSort={{ key: "name", dir: "ascending" }}
            csvName="pmuy-state-metrics"
            csvProvenance={[
              "Source: PPAC LPG Profile H1 FY 2026-27 (State tables, as on 01.10.2026); MoPNG BSC campaign FY 2024-25 (hose replacement)",
              "Calculated columns follow the formulas on /methodology. Ranks are not exported; recompute them from the values.",
            ]}
            maxHeight="34rem"
            highlight={(r) => selected.includes(r.code)}
          />
        )}
        <details className="mt-3 text-xs text-ink-2">
          <summary className="cursor-pointer font-medium text-ink">Column definitions and formulas</summary>
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
            {metrics.map((m) => (
              <div key={m.id} className="flex flex-col gap-0.5">
                <dt className="flex flex-wrap items-center gap-2 font-medium text-ink">
                  {m.short}
                  <KindBadge kind={m.kind} />
                </dt>
                <dd>
                  {m.label} · {m.period} · {DIRECTION_TEXT[m.direction]}
                </dd>
                {m.formula && <dd className="mono text-[0.6875rem]">{m.formula}</dd>}
                {m.caveats.slice(0, 2).map((c) => (
                  <dd key={c}>{c}</dd>
                ))}
              </div>
            ))}
          </dl>
        </details>
      </Card>

      <FocusMetric rows={rows} visible={visible} metrics={metrics} ranks={ranks} highlight={highlight} national={national} sources={sources} />

      <CompositeBuilder rows={rows} components={compositeMetrics} highlight={highlight} sources={sources} />

      <Flags visible={visible} byId={byId} ranks={ranks} filterText={filterText} />
    </div>
  );
}

type Ranks = Record<string, { byCode: Map<string, number | null>; of: number }>;

function FocusMetric({
  rows, visible, metrics, ranks, highlight, national, sources,
}: {
  rows: StateRow[];
  visible: StateRow[];
  metrics: Metric[];
  ranks: Ranks;
  highlight: string[];
  national: Record<string, number | null>;
  sources: Record<string, SourceRef>;
}) {
  const [focusId, setFocusId] = useState(metrics.some((m) => m.id === "pmuy_pcc_fy26") ? "pmuy_pcc_fy26" : metrics[0]?.id);
  const m = metrics.find((x) => x.id === focusId) ?? metrics[0];
  if (!m) return null;
  const nat = national[m.id];
  const barRows: RankRow[] = rows.map((r) => ({
    code: r.code,
    name: r.name,
    region: r.region,
    value: r.values[m.id] ?? null,
    rank: ranks[m.id]?.byCode.get(r.code) ?? null,
  }));
  const withValue = visible.filter((r) => r.values[m.id] !== null && r.values[m.id] !== undefined);
  const ordered = [...withValue].sort((a, b) => (m.direction === "down" ? a.values[m.id]! - b.values[m.id]! : b.values[m.id]! - a.values[m.id]!));
  const n = Math.min(5, Math.floor(ordered.length / 2));
  const top = ordered.slice(0, n);
  const bottom = ordered.slice(-n).reverse();
  const neutral = m.direction === "neutral";

  return (
    <section aria-labelledby="focus-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="focus-heading" className="text-base font-semibold">
            One metric across States and UTs
          </h2>
          <p className="text-xs text-ink-2">Bars are coloured by region. Click a bar to open that State&apos;s profile.</p>
        </div>
        <label className="flex min-w-64 flex-col gap-1 text-xs text-ink-2">
          Metric
          <select value={m.id} onChange={(e) => setFocusId(e.target.value)} className={SELECT}>
            {metrics.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <RankBars
            title={`${m.label} (${m.period})`}
            subtitle={
              <>
                {m.formula ? (
                  <>
                    Formula: <span className="mono">{m.formula}</span>.{" "}
                  </>
                ) : (
                  "Published figure. "
                )}
                {neutral ? "Ordered high to low; no better/worse direction is assigned." : `Ranked so that ${DIRECTION_TEXT[m.direction]}.`}
              </>
            }
            badges={
              <>
                <KindBadge kind={m.kind} />
                <Sources ids={m.sourceIds} index={sources} />
              </>
            }
            filename={`rank-${m.id}`}
            rows={barRows}
            unit={m.unit}
            metricLabel={m.short}
            colorBy="region"
            highlight={highlight}
            ascending={m.direction === "down"}
            reference={nat !== null && nat !== undefined && !m.extensive ? { value: nat, label: `All-India ${fmtValue(nat, m.unit)}` } : null}
            provenance={[`Metric: ${m.label} (${m.period})`, m.formula ? `Formula: ${m.formula}` : "Published figure", `Sources: ${m.sourceIds.join(", ")}`]}
            footer={m.caveats[0]}
          />
        </div>
        <Card
          title={neutral ? "Highest and lowest" : "Top and bottom performers"}
          subtitle={
            <>
              {isFiltered(highlight) ? "Within the current filter. " : ""}
              {neutral ? "This metric describes; it does not score." : `On this metric alone, ${DIRECTION_TEXT[m.direction]}.`}
            </>
          }
        >
          {n === 0 ? (
            <p className="text-sm text-ink-2">Too few States/UTs with a value under the current filter.</p>
          ) : (
            <div className="flex flex-col gap-4">
              <RankList title={neutral ? "Highest" : "Top"} rows={top} m={m} ranks={ranks} tone="good" neutral={neutral} />
              <RankList title={neutral ? "Lowest" : "Bottom"} rows={bottom} m={m} ranks={ranks} tone="critical" neutral={neutral} />
              {nat !== null && nat !== undefined && (
                <p className="border-t border-line pt-3 text-xs text-ink-2">
                  All-India: <span className="num font-medium text-ink">{fmtMetric(m, nat)}</span>
                  {m.extensive ? " (total)" : ""}
                </p>
              )}
            </div>
          )}
        </Card>
      </div>
    </section>
  );
}

function isFiltered(highlight: string[]) {
  return highlight.length > 0;
}

function RankList({
  title, rows, m, ranks, tone, neutral,
}: {
  title: string;
  rows: StateRow[];
  m: Metric;
  ranks: Ranks;
  tone: "good" | "critical";
  neutral: boolean;
}) {
  return (
    <div>
      <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-2">
        {!neutral && <span aria-hidden="true" className={tone === "good" ? "size-2 rounded-full bg-good" : "size-2 rounded-full bg-critical"} />}
        {title} {rows.length}
      </h3>
      <ol className="flex flex-col divide-y divide-line">
        {rows.map((r) => {
          const rk = ranks[m.id]?.byCode.get(r.code);
          return (
            <li key={r.code} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="num w-7 shrink-0 text-xs text-ink-3">{neutral ? "" : `#${rk}`}</span>
                <Link href={`/states/${r.code}`} className="link truncate">
                  {r.name}
                </Link>
              </span>
              <span className="num shrink-0">{fmtMetric(m, r.values[m.id])}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CompositeBuilder({
  rows, components, highlight, sources,
}: {
  rows: StateRow[];
  components: Metric[];
  highlight: string[];
  sources: Record<string, SourceRef>;
}) {
  const initial = useMemo(() => Object.fromEntries(components.map((m) => [m.id, 1])), [components]);
  const [weights, setWeights] = useState<Record<string, number>>(initial);

  const values = useMemo(
    () => Object.fromEntries(rows.map((r) => [r.code, Object.fromEntries(components.map((m) => [m.id, r.values[m.id] ?? null]))])),
    [rows, components],
  );
  const scores = useMemo(
    () => composite(values, components.map((m) => ({ id: m.id, weight: weights[m.id] ?? 0, direction: m.direction }))),
    [values, components, weights],
  );
  const scoreRank = useMemo(() => {
    const r = rank(scores.map((s) => ({ code: s.code, value: s.score })), "up");
    return new Map(r.map((x) => [x.code, x.rank]));
  }, [scores]);

  const active = components.filter((m) => (weights[m.id] ?? 0) > 0);
  const wsum = active.reduce((s, m) => s + (weights[m.id] ?? 0), 0);
  const ranges = components.map((m) => {
    const xs = rows
      .filter((r) => r.values[m.id] !== null && r.values[m.id] !== undefined)
      .map((r) => ({ v: r.values[m.id]!, name: r.name }));
    const min = xs.reduce((a, b) => (b.v < a.v ? b : a), xs[0]);
    const max = xs.reduce((a, b) => (b.v > a.v ? b : a), xs[0]);
    return { m, min, max, n: xs.length };
  });
  const nameOf = new Map(rows.map((r) => [r.code, r]));
  const unscored = scores.filter((s) => s.score === null && active.length > 0);
  const weightsText = components.map((m) => `${m.short}=${weights[m.id] ?? 0}`).join("; ");

  const barRows: RankRow[] = scores.map((s) => {
    const r = nameOf.get(s.code)!;
    return { code: s.code, name: r.name, region: r.region, value: s.score === null ? null : Math.round(s.score * 10) / 10, rank: scoreRank.get(s.code) ?? null };
  });

  type ScoreRow = (typeof scores)[number] & { name: string };
  const tableRows: ScoreRow[] = scores.map((s) => ({ ...s, name: nameOf.get(s.code)!.name }));
  const tableCols: Column<ScoreRow>[] = [
    { key: "name", header: "State/UT", rowHeader: true, value: (r) => r.name },
    { key: "score", header: "Score (0–100)", align: "end", value: (r) => (r.score === null ? null : Math.round(r.score * 10) / 10), render: (r) => (r.score === null ? "not scored" : fmtNum(r.score, 1)) },
    { key: "rank", header: "Rank", align: "end", value: (r) => scoreRank.get(r.code) ?? null },
    ...active.map<Column<ScoreRow>>((m) => ({
      key: `n_${m.id}`,
      header: `n · ${m.short}`,
      align: "end",
      title: `Normalised ${m.label} (0 = worst, 100 = best State/UT; ${DIRECTION_TEXT[m.direction]})`,
      value: (r) => (r.parts[m.id] === null || r.parts[m.id] === undefined ? null : Math.round(r.parts[m.id]! * 1000) / 10),
      render: (r) => (r.parts[m.id] === null || r.parts[m.id] === undefined ? "missing" : fmtNum(r.parts[m.id]! * 100, 1)),
    })),
  ];

  return (
    <section id="composite" aria-labelledby="composite-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="composite-heading" className="flex flex-wrap items-center gap-2 text-base font-semibold">
          Build your own composite index <KindBadge kind="composite" />
        </h2>
        <p className="max-w-3xl text-xs leading-relaxed text-ink-2">
          Combine usage and access indicators with weights you choose. The score is relative: 100 means best among States/UTs on every
          selected indicator, not &ldquo;fully covered&rdquo;. It is a description under your weights, not an official ranking. The
          indicators come from different periods (FY 2024-25, FY 2025-26 and 2026), shown next to each weight.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card title="Weights and formula" className="xl:col-span-2" subtitle="Set a weight to 0 to leave an indicator out.">
          <div className="flex flex-col gap-4">
            <ul className="flex flex-col gap-3">
              {ranges.map(({ m, min, max, n }) => (
                <li key={m.id} className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface-2 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <label htmlFor={`w-${m.id}`} className="text-sm font-medium leading-snug">
                      {m.label}
                    </label>
                    <span className="num shrink-0 rounded bg-surface-3 px-1.5 py-0.5 text-xs" aria-hidden="true">
                      w = {weights[m.id] ?? 0}
                    </span>
                  </div>
                  <input
                    id={`w-${m.id}`}
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={weights[m.id] ?? 0}
                    aria-valuetext={`weight ${weights[m.id] ?? 0}`}
                    onChange={(e) => setWeights((w) => ({ ...w, [m.id]: Number(e.target.value) }))}
                    className="w-full"
                  />
                  <p className="text-xs text-ink-2">
                    {DIRECTION_TEXT[m.direction]} · {m.period} · range {fmtValue(min?.v, m.unit)} ({min?.name}) to {fmtValue(max?.v, m.unit)} ({max?.name}), {n} with data
                  </p>
                </li>
              ))}
            </ul>
            <div className="rounded-lg border border-line p-3 text-xs leading-relaxed">
              <p className="font-medium">How the score is computed</p>
              <pre className="mono mt-2 overflow-x-auto whitespace-pre-wrap text-[0.6875rem] text-ink-2">
{`n_i = (x − min) / (max − min)   if higher is better
n_i = (max − x) / (max − min)   if lower is better
Score = Σ w_i · n_i / Σ w_i × 100`}
              </pre>
              <p className="mono mt-2 text-[0.6875rem] text-ink">
                {active.length === 0
                  ? "All weights are 0: no score."
                  : `Score = (${active.map((m) => `${weights[m.id]}·n[${m.short}]`).join(" + ")}) ÷ ${wsum} × 100`}
              </p>
              <p className="mt-2 text-ink-2">
                min and max are taken across all States/UTs with data. A State/UT missing any selected indicator gets no score: nothing is
                imputed.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWeights(initial)}
              className="inline-flex h-8 w-fit items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              <RotateCcw size={13} aria-hidden="true" /> Equal weights
            </button>
          </div>
        </Card>
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-3">
          {active.length === 0 ? (
            <Card title="Composite score">
              <p className="text-sm text-ink-2">Set at least one weight above zero to compute a score.</p>
            </Card>
          ) : (
            <RankBars
              title="Composite score by State/UT (0–100)"
              subtitle={`Weights: ${active.map((m) => `${m.short} ${weights[m.id]}`).join(", ")}. Click a bar to open the State profile.`}
              badges={
                <>
                  <KindBadge kind="composite" />
                  <Sources ids={["ppac_lpg_profile_h1_fy27"]} index={sources} />
                </>
              }
              filename="pmuy-composite-index"
              rows={barRows}
              unit="score"
              metricLabel="Composite score"
              colorBy="region"
              highlight={highlight}
              provenance={["Composite index computed by this dashboard from PPAC State tables (as on 01.10.2026; sales Apr–Sep 2026)", `Weights: ${weightsText}`, "Score = sum(w_i * n_i) / sum(w_i) * 100; n_i min-max normalised, inverted where lower is better"]}
              footer={
                unscored.length > 0 ? (
                  <>
                    Not scored:{" "}
                    {unscored
                      .map((s) => `${nameOf.get(s.code)?.name} (no ${s.missing.map((id) => components.find((c) => c.id === id)?.short ?? id).join(", ")})`)
                      .join("; ")}
                    .
                  </>
                ) : undefined
              }
            />
          )}
        </div>
      </div>
      {active.length > 0 && (
        <details className="card px-4 py-3 text-sm">
          <summary className="cursor-pointer text-sm font-medium">Normalised components for every State/UT</summary>
          <div className="mt-3">
            <DataTable
              caption="Composite score and its normalised components (0 = lowest-scoring State/UT on that indicator, 100 = highest)"
              rows={tableRows}
              columns={tableCols}
              rowKey={(r) => r.code}
              initialSort={{ key: "rank", dir: "ascending" }}
              csvName="pmuy-composite-components"
              csvProvenance={[`Weights: ${weightsText}`, "n values are min-max normalised x 100 (inverted where lower is better)"]}
              dense
            />
          </div>
        </details>
      )}
    </section>
  );
}

const FLAGS: { id: string; order: "high" | "low"; title: string; reading: string }[] = [
  {
    id: "pmuy_pcc_change_fy25_fy26",
    order: "low",
    title: "Refills per PMUY connection fell, FY 2024-25 → FY 2025-26",
    reading: "A fall can follow price rises, the cap on subsidised refills falling from 12 to 9, or a switch back to other fuels; the data cannot separate them.",
  },
  {
    id: "zero_refill_share_fy25_pct",
    order: "high",
    title: "Highest share of PMUY connections with no refill, FY 2024-25",
    reading: "Connections that took no cylinder all year. Affordability, distance to a distributor and recording practices are possible reasons; none is shown by this data.",
  },
  {
    id: "waiting_list_per_lakh_customers",
    order: "high",
    title: "Largest waiting lists relative to the customer base",
    reading: "Pending applications for new connections (any scheme) per lakh active customers: a pointer to unmet demand.",
  },
  {
    id: "kg_per_active_customer_h1",
    order: "low",
    title: "Least LPG bought per active customer, Apr–Sep 2026",
    reading: "Fewer refills, use of other fuels and smaller households all lower this ratio; the data cannot separate them.",
  },
  {
    id: "pmuy_change_q1_h1",
    order: "low",
    title: "Largest net fall in PMUY connections, 1 Jul → 1 Oct 2026",
    reading: "New issues were on hold, so a fall reflects records removed (closures, duplicates or clean-up); PPAC gives no reason.",
  },
  {
    id: "customers_per_distributor",
    order: "high",
    title: "Most active customers per distributor",
    reading: "Larger catchments per distributor. Dense urban UTs top this list by design, so read it with the rural share.",
  },
];

function Flags({ visible, byId, ranks, filterText }: { visible: StateRow[]; byId: Map<string, Metric>; ranks: Ranks; filterText: string }) {
  return (
    <section id="flags" aria-labelledby="flags-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="flags-heading" className="flex flex-wrap items-center gap-2 text-base font-semibold">
          Where to look: falling refills and possible coverage gaps <KindBadge kind="calculated" />
        </h2>
        <p className="max-w-3xl text-xs leading-relaxed text-ink-2">
          Each list sorts one calculated indicator{filterText ? ` within the current filter (${filterText})` : ""}. The lists flag places
          for closer reading; the line under each title is an interpretation of what the indicator can mean, not a finding about causes.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {FLAGS.map((f) => {
          const m = byId.get(f.id);
          if (!m) return null;
          const xs = visible
            .filter((r) => r.values[f.id] !== null && r.values[f.id] !== undefined)
            .sort((a, b) => (f.order === "high" ? b.values[f.id]! - a.values[f.id]! : a.values[f.id]! - b.values[f.id]!))
            .slice(0, 5);
          return (
            <Card
              key={f.id}
              title={f.title}
              subtitle={
                <>
                  <span className="mono">{m.formula ?? m.label}</span> · {m.period}
                </>
              }
              footer={
                <span className="flex items-start gap-1.5">
                  <KindBadge kind="interpretation" className="shrink-0" />
                  <span>{f.reading}</span>
                </span>
              }
            >
              {xs.length === 0 ? (
                <p className="text-sm text-ink-2">No values under the current filter.</p>
              ) : (
                <ol className="flex flex-col divide-y divide-line">
                  {xs.map((r) => (
                    <li key={r.code} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <Link href={`/states/${r.code}`} className="link truncate">
                          {r.name}
                        </Link>
                        {r.kind === "UT" && <span className="rounded bg-surface-3 px-1 text-[0.625rem] font-medium text-ink-2">UT</span>}
                      </span>
                      <span className="num shrink-0">
                        {fmtMetric(m, r.values[f.id])}
                        {m.direction !== "neutral" && (
                          <span className="ms-1.5 text-[0.6875rem] text-ink-3">
                            #{ranks[f.id]?.byCode.get(r.code)}/{ranks[f.id]?.of}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
