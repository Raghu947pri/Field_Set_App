"use client";
// Geography page controller: one control row above everything it scopes
// (indicator, view, compare mode), the map, its legend and definition, a
// State panel, the compare tray, and the ranked bars / district table that
// carry every mapped value without hovering.
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Columns3, Layers, MousePointerClick, X } from "lucide-react";
import clsx from "clsx";
import type { CrosswalkRow, DistrictRecord, StateRecord } from "@/lib/types";
import type { Metric } from "@/lib/metrics";
import { metricValue, KIND_LABEL } from "@/lib/metrics";
import type { SourceRef } from "@/lib/sources";
import { classOf, quantileBreaks, rank } from "@/lib/ranking";
import { fmtNum, fmtValue } from "@/lib/format";
import { PALETTES } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { IndiaMap } from "./IndiaMap";
import { RankBars } from "@/components/charts/RankBars";
import { DataTable, type Column } from "@/components/ui/DataTable";

export interface DistrictMeta {
  period: string;
  sourceId: string;
  boundaryVintage: string;
  match: Record<string, number>;
  limitations: string[];
  blocked: CrosswalkRow[];
}

const DISTRICT_METRICS = [
  { id: "hose_replacement_rate_pct", label: "Hose replacement rate", unit: "%", formula: "hoses_replaced / bsc_done x 100" },
  { id: "bsc_done", label: "Safety checks done", unit: "households", formula: null },
  { id: "hoses_replaced", label: "Hoses replaced", unit: "hoses", formula: null },
] as const;
type DistrictMetricId = (typeof DISTRICT_METRICS)[number]["id"];

const N_CLASSES = 5;
const MAX_COMPARE = 5;

export function MapExplorer({
  states, metrics, national, sources, districts, districtMeta,
}: {
  states: StateRecord[];
  metrics: Metric[];
  national: Record<string, number | null>;
  sources: Record<string, SourceRef>;
  districts: DistrictRecord[];
  districtMeta: DistrictMeta;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const scheme = useScheme();
  const p = PALETTES[scheme];

  const metricId = params.get("metric") && metrics.some((m) => m.id === params.get("metric")) ? params.get("metric")! : metrics[0].id;
  const view = params.get("view") === "districts" ? "districts" : "states";
  const focus = params.get("state") && states.some((s) => s.code === params.get("state")) ? params.get("state")! : null;
  const dMetricId = (DISTRICT_METRICS.find((d) => d.id === params.get("dmetric"))?.id ?? "hose_replacement_rate_pct") as DistrictMetricId;
  const compare = (params.get("compare") ?? "").split(",").filter((c) => states.some((s) => s.code === c)).slice(0, MAX_COMPARE);
  const [compareMode, setCompareMode] = useState(compare.length > 0);

  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  const metric = metrics.find((m) => m.id === metricId)!;
  const byCode = useMemo(() => new Map(states.map((s) => [s.code, s])), [states]);

  // ---- State classes
  const stateValues = useMemo(() => Object.fromEntries(states.map((s) => [s.code, metricValue(s, metricId)])), [states, metricId]);
  const stateBreaks = useMemo(
    () => quantileBreaks(Object.values(stateValues).filter((v): v is number => v !== null), N_CLASSES),
    [stateValues],
  );
  const stateRanks = useMemo(
    () => new Map(rank(states.map((s) => ({ code: s.code, value: stateValues[s.code] })), metric.direction).map((r) => [r.code, r])),
    [states, stateValues, metric.direction],
  );

  // ---- District classes (breaks across all districts of India so colours compare across States)
  const dMetric = DISTRICT_METRICS.find((d) => d.id === dMetricId)!;
  const districtValues = useMemo(
    () => Object.fromEntries(districts.map((d) => [d.district_id, d[dMetricId] ?? null])),
    [districts, dMetricId],
  );
  const districtBreaks = useMemo(
    () => quantileBreaks(Object.values(districtValues).filter((v): v is number => v !== null), N_CLASSES),
    [districtValues],
  );

  const inDistricts = view === "districts" && !!focus;
  const breaks = inDistricts ? districtBreaks : stateBreaks;
  const classes = useMemo(() => {
    const vals = inDistricts ? districtValues : stateValues;
    return Object.fromEntries(Object.entries(vals).map(([id, v]) => [id, v === null ? null : classOf(v, breaks)]));
  }, [inDistricts, districtValues, stateValues, breaks]);
  const nClasses = breaks.length + 1;
  const ramp = useMemo(() => {
    const r = p.sequential;
    if (nClasses >= r.length) return r;
    return Array.from({ length: nClasses }, (_, i) => r[Math.round((i * (r.length - 1)) / Math.max(nClasses - 1, 1))]);
  }, [p, nClasses]);

  const unit = inDistricts ? dMetric.unit : metric.unit;
  const legendItems = useMemo(() => {
    const items: { color: string; label: string }[] = [];
    const vals = Object.values(inDistricts ? districtValues : stateValues).filter((v): v is number => v !== null);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const edges = [min, ...breaks, max];
    for (let i = 0; i < nClasses; i++) {
      items.push({ color: ramp[i], label: `${fmtValue(edges[i], unit, { compact: true })} – ${fmtValue(edges[i + 1], unit, { compact: true })}` });
    }
    return items;
  }, [inDistricts, districtValues, stateValues, breaks, nClasses, ramp, unit]);

  const districtById = useMemo(() => new Map(districts.map((d) => [d.district_id, d])), [districts]);

  const tooltip = useCallback(
    (id: string) => {
      const d = districtById.get(id);
      if (d) {
        return {
          title: `${d.district_name}, ${byCode.get(d.state_code)?.name ?? d.state_code}`,
          lines: [
            { label: "hose replacement rate", value: fmtValue(d.hose_replacement_rate_pct, "%") },
            { label: "safety checks done", value: fmtNum(d.bsc_done) },
            { label: "hoses replaced", value: fmtNum(d.hoses_replaced) },
          ],
          foot: `${districtMeta.period} campaign`,
        };
      }
      const s = byCode.get(id);
      if (!s) return null;
      const r = stateRanks.get(id);
      return {
        title: `${s.name} · ${s.region}`,
        lines: [
          { label: metric.short, value: fmtValue(stateValues[id], metric.unit) },
          { label: "PMUY connections", value: fmtNum(s.metrics.pmuy_connections) },
        ],
        foot: r?.rank ? `Position ${r.rank} of ${r.of} · ${metric.period}` : "No published value",
      };
    },
    [byCode, districtById, districtMeta.period, metric, stateRanks, stateValues],
  );

  function onSelect(id: string) {
    const code = districtById.get(id)?.state_code ?? id;
    if (compareMode && byCode.has(code)) {
      const has = compare.includes(code);
      const next = has ? compare.filter((c) => c !== code) : [...compare, code].slice(0, MAX_COMPARE);
      setParams({ compare: next.join(",") || null });
      return;
    }
    if (byCode.has(code)) setParams({ state: code });
  }

  const selected = focus ? byCode.get(focus) ?? null : null;
  const focusDistricts = useMemo(
    () => (focus ? districts.filter((d) => d.state_code === focus) : []),
    [districts, focus],
  );
  const focusBlocked = districtMeta.blocked.filter((c) => c.state_code === focus);

  const grouped = useMemo(() => {
    const g: Record<string, Metric[]> = {};
    for (const m of metrics) (g[KIND_LABEL[m.kind]] ??= []).push(m);
    return g;
  }, [metrics]);

  const reference = national[metricId];

  return (
    <div className="flex flex-col gap-4">
      {/* Control row: scopes the map, legend, panel and ranking below */}
      <div className="card flex flex-wrap items-end gap-3 px-4 py-3" role="group" aria-label="Map controls">
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-xs text-ink-2 sm:flex-none">
          State indicator
          <select
            value={metricId}
            onChange={(e) => setParams({ metric: e.target.value })}
            className="h-9 rounded-md border border-line bg-surface px-2 text-sm text-ink"
          >
            {Object.entries(grouped).map(([kind, ms]) => (
              <optgroup key={kind} label={kind}>
                {ms.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1 text-xs text-ink-2">
          <span id="view-label">View</span>
          <div role="group" aria-labelledby="view-label" className="flex h-9 rounded-md border border-line p-0.5">
            {(["states", "districts"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setParams({ view: v === "states" ? null : "districts", state: v === "districts" ? focus ?? "UP" : focus })}
                className={clsx("rounded px-3 text-sm capitalize", view === v ? "bg-surface-3 text-ink" : "text-ink-2 hover:text-ink")}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
        <label className="flex min-w-48 flex-col gap-1 text-xs text-ink-2">
          State / UT
          <select
            value={focus ?? ""}
            onChange={(e) => setParams({ state: e.target.value || null })}
            className="h-9 rounded-md border border-line bg-surface px-2 text-sm text-ink"
          >
            <option value="">All India</option>
            {[...states].sort((a, b) => a.name.localeCompare(b.name)).map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {view === "districts" && (
          <label className="flex min-w-48 flex-col gap-1 text-xs text-ink-2">
            District indicator
            <select
              value={dMetricId}
              onChange={(e) => setParams({ dmetric: e.target.value })}
              className="h-9 rounded-md border border-line bg-surface px-2 text-sm text-ink"
            >
              {DISTRICT_METRICS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          aria-pressed={compareMode}
          onClick={() => setCompareMode((c) => !c)}
          className={clsx(
            "inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm",
            compareMode ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-2 hover:text-ink",
          )}
        >
          <Columns3 size={15} aria-hidden="true" /> Compare mode {compareMode ? "on" : "off"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-2">
          <IndiaMap
            classes={classes}
            nClasses={nClasses}
            mode={inDistricts ? "districts" : "states"}
            focusState={focus}
            selected={focus}
            outlined={compare}
            onSelect={onSelect}
            tooltip={tooltip}
            height="min(72vh, 640px)"
            ariaLabel={inDistricts ? `Map of ${selected?.name ?? ""} districts coloured by ${dMetric.label}` : `Map of India coloured by ${metric.label}`}
          />
          <p className="flex items-center gap-1.5 text-xs text-ink-3">
            <MousePointerClick size={13} aria-hidden="true" />
            {compareMode ? "Compare mode: click States to add or remove them (up to five)." : "Hover for values; click a State to open its panel. Scroll or pinch to zoom."}
          </p>
        </div>

        <aside className="flex flex-col gap-3" aria-label="Legend and details">
          <section className="card p-4" aria-labelledby="legend-title">
            <h2 id="legend-title" className="text-sm font-semibold">
              {inDistricts ? `${dMetric.label} by district` : metric.label}
            </h2>
            <p className="mono mt-0.5 text-[0.6875rem] uppercase tracking-wide text-ink-3">
              {inDistricts ? `${districtMeta.period} campaign` : metric.period} · quantile classes
            </p>
            <ul className="mt-3 flex flex-col gap-1.5 text-xs">
              {legendItems.map((l) => (
                <li key={l.label} className="flex items-center gap-2">
                  <span aria-hidden="true" className="inline-block h-3 w-6 rounded-sm" style={{ background: l.color }} />
                  <span className="num text-ink">{l.label}</span>
                </li>
              ))}
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="inline-block h-3 w-6 rounded-sm border border-line" style={{ background: p.noData }} />
                <span className="text-ink-2">No data / not reported</span>
              </li>
            </ul>
            <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs leading-relaxed text-ink-2">
              {inDistricts ? (
                <>
                  <p>
                    Households given a free Basic Safety Check and hoses replaced, by district. This is the only district-level LPG
                    dataset the PMUY portal publishes openly; district counts of PMUY connections sit behind an OTP login.
                  </p>
                  {dMetric.formula && <p className="mono rounded bg-surface-2 px-2 py-1 text-[0.6875rem] text-ink">{dMetric.formula}</p>}
                  <p>Colour classes use all districts in India, so shades compare across States.</p>
                </>
              ) : (
                <>
                  <p>{metric.description}</p>
                  {metric.formula && <p className="mono rounded bg-surface-2 px-2 py-1 text-[0.6875rem] text-ink">{metric.formula}</p>}
                  {metric.extensive && (
                    <p className="text-ink">
                      This is a count: large States rank high because they are large. Use a ratio for performance comparisons.
                    </p>
                  )}
                  {metric.caveats.map((c) => (
                    <p key={c}>• {c}</p>
                  ))}
                  {reference !== null && reference !== undefined && (
                    <p>
                      All-India value: <span className="num font-medium text-ink">{fmtValue(reference, metric.unit)}</span>
                    </p>
                  )}
                </>
              )}
              <p className="flex flex-wrap gap-1">
                {(inDistricts ? [districtMeta.sourceId] : metric.sourceIds).map((id) =>
                  sources[id] ? (
                    <Link key={id} href={`/sources#src-${id}`} className="link">
                      {sources[id].short}
                    </Link>
                  ) : null,
                )}
              </p>
            </div>
          </section>

          {selected && (
            <section className="card p-4" aria-labelledby="state-panel-title">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="eyebrow">{selected.kind} · {selected.region}</p>
                  <h2 id="state-panel-title" className="text-base font-semibold">{selected.name}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setParams({ state: null, view: null })}
                  className="inline-flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-surface-2"
                  aria-label="Close State panel"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <Stat label="PMUY connections" value={fmtNum(selected.metrics.pmuy_connections)} />
                <Stat label="Active customers" value={fmtNum(selected.metrics.active_domestic_customers)} />
                <Stat label="PMUY ÷ active" value={fmtValue(selected.calculated.pmuy_share_of_active_pct, "%")} />
                <Stat label="Kg per customer (H1)" value={fmtValue(selected.calculated.kg_per_active_customer_h1, "kg")} />
                <Stat label="Distributors" value={fmtNum(selected.metrics.distributors_total)} />
                <Stat label="Customers / distributor" value={fmtNum(selected.calculated.customers_per_distributor)} />
              </dl>
              <p className="mt-3 text-xs text-ink-2">
                {metric.short}: <span className="num font-medium text-ink">{fmtValue(stateValues[selected.code], metric.unit)}</span>
                {stateRanks.get(selected.code)?.rank ? ` · position ${stateRanks.get(selected.code)!.rank} of ${stateRanks.get(selected.code)!.of}` : ""}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/states/${selected.code}`} className="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-xs font-medium text-accent-ink">
                  Full profile <ArrowRight size={13} aria-hidden="true" />
                </Link>
                {view !== "districts" && (
                  <button type="button" onClick={() => setParams({ view: "districts" })} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-3 text-xs text-ink-2 hover:text-ink">
                    <Layers size={13} aria-hidden="true" /> Districts
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setParams({ compare: [...new Set([...compare, selected.code])].slice(0, MAX_COMPARE).join(",") })}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-3 text-xs text-ink-2 hover:text-ink"
                >
                  <Columns3 size={13} aria-hidden="true" /> Add to compare
                </button>
              </div>
            </section>
          )}

          <section className="card p-4" aria-labelledby="compare-title">
            <h2 id="compare-title" className="text-sm font-semibold">Comparison set</h2>
            {compare.length === 0 ? (
              <p className="mt-1 text-xs text-ink-2">Turn on compare mode and click up to five States, or use “Add to compare”.</p>
            ) : (
              <>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {compare.map((c, i) => (
                    <li key={c}>
                      <button
                        type="button"
                        onClick={() => setParams({ compare: compare.filter((x) => x !== c).join(",") || null })}
                        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-surface-2 pl-2 pr-1.5 text-xs"
                        aria-label={`Remove ${byCode.get(c)?.name} from comparison`}
                      >
                        <span aria-hidden="true" className="inline-block size-2.5 rounded-full" style={{ background: p.categorical[i] }} />
                        {byCode.get(c)?.name}
                        <X size={12} aria-hidden="true" className="text-ink-3" />
                      </button>
                    </li>
                  ))}
                </ul>
                <Link href={`/compare?s=${compare.join(",")}`} className="link mt-2 inline-flex items-center gap-1 text-xs">
                  Open side-by-side comparison <ArrowRight size={12} aria-hidden="true" />
                </Link>
              </>
            )}
          </section>
        </aside>
      </div>

      {inDistricts && selected ? (
        <section className="card flex flex-col gap-3 p-4" aria-labelledby="district-table-title">
          <div>
            <h2 id="district-table-title" className="text-sm font-semibold">
              {selected.name}: safety-check campaign by district ({districtMeta.period})
            </h2>
            <p className="mt-0.5 text-xs text-ink-2">
              District names in the source are matched to {districtMeta.boundaryVintage} boundaries; renamed and split districts are
              mapped through a documented crosswalk.
            </p>
          </div>
          {focusBlocked.length > 0 && (
            <p className="rounded-md bg-tint-warning px-3 py-2 text-xs text-ink-2">
              Not drawn on the map: {focusBlocked.map((b) => `${b.district_label} (${b.match_note})`).join("; ")}.
            </p>
          )}
          <DataTable<DistrictRecord>
            caption={`Basic Safety Check campaign by district, ${selected.name}`}
            captionHidden
            rows={focusDistricts}
            rowKey={(r) => r.district_id}
            csvName={`bsc-districts-${selected.code}`}
            csvProvenance={[`Source: ${sources[districtMeta.sourceId]?.title ?? districtMeta.sourceId}`, `Period: ${districtMeta.period}`]}
            initialSort={{ key: "rate", dir: "descending" }}
            columns={districtColumns}
          />
        </section>
      ) : (
        <RankBars
          title={`${metric.label}, all States and UTs`}
          subtitle={`${metric.period}. ${metric.direction === "neutral" ? "Ordered high to low; the order is a position, not a performance verdict." : metric.direction === "up" ? "Higher is treated as better." : "Lower is treated as better."}`}
          filename={`rank-${metric.id}`}
          metricLabel={metric.label}
          unit={metric.unit}
          rows={states.map((s) => ({
            code: s.code,
            name: s.name,
            region: s.region,
            value: stateValues[s.code],
            rank: stateRanks.get(s.code)?.rank ?? null,
          }))}
          colorBy="region"
          highlight={compare.length ? compare : focus ? [focus] : []}
          ascending={metric.direction === "down"}
          reference={reference !== null && reference !== undefined ? { value: reference, label: `All India ${fmtValue(reference, metric.unit, { compact: true })}` } : null}
          provenance={[`Indicator: ${metric.label} (${metric.unit}), ${metric.period}`, `Formula: ${metric.formula ?? "published value"}`]}
        />
      )}
    </div>
  );
}

const districtColumns: Column<DistrictRecord>[] = [
  { key: "name", header: "District", value: (r) => r.district_name, rowHeader: true, render: (r) => <span id={`d-${r.district_id}`}>{r.district_name}</span> },
  { key: "bsc", header: "Safety checks done", value: (r) => r.bsc_done, render: (r) => fmtNum(r.bsc_done), align: "end" },
  { key: "hoses", header: "Hoses replaced", value: (r) => r.hoses_replaced, render: (r) => fmtNum(r.hoses_replaced), align: "end" },
  { key: "rate", header: "Hose replacement rate", value: (r) => r.hose_replacement_rate_pct, render: (r) => fmtValue(r.hose_replacement_rate_pct, "%"), align: "end" },
  { key: "labels", header: "Name in source", value: (r) => r.source_labels.join(" + "), sortable: false },
];

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-ink-3">{label}</dt>
      <dd className="num text-sm font-medium text-ink">{value}</dd>
    </div>
  );
}
