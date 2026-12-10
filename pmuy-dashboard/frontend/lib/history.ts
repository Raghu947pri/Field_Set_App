// Fiscal-year facts for the historical comparison. Every value is read from a
// processed document and keeps the id of the source it came from; sums over
// States are marked as calculated. Nothing is interpolated: a year without a
// published figure stays empty.
import type { Bundle, IndicatorKind, PriceRevision } from "./types";
import { fmtDate } from "./format";

export interface FyValue {
  value: number;
  sourceId: string;
  note?: string;
}

export interface FyFact {
  id: string;
  label: string;
  unit: string;
  kind: IndicatorKind;
  decimals: number;
  group: string;
  values: Record<string, FyValue>;
  /** Why a year has no value, where the reason is known (e.g. "Nil"). */
  gaps?: Record<string, string>;
}

export const FY_RANGE = [
  "2016-17", "2017-18", "2018-19", "2019-20", "2020-21", "2021-22", "2022-23", "2023-24", "2024-25", "2025-26", "2026-27",
];

/** "2017" (as on 1 April 2017) -> FY starting then, "2017-18". */
const fyStarting = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
/** Flow labelled "2017" (FY ending March 2017) -> "2016-17". */
const fyEnding = (y: number) => `${y - 1}-${String(y % 100).padStart(2, "0")}`;

function priceOn(revisions: PriceRevision[], city: string, date: string): PriceRevision | null {
  let best: PriceRevision | null = null;
  for (const r of revisions) {
    if (r.city !== city || r.effective_date > date) continue;
    if (!best || r.effective_date > best.effective_date) best = r;
  }
  return best;
}

export function fyFacts(b: Bundle): FyFact[] {
  const facts: FyFact[] = [];
  const add = (f: Omit<FyFact, "values" | "gaps">, values: Record<string, FyValue>, gaps?: Record<string, string>) => {
    if (Object.keys(values).length) facts.push({ ...f, values, ...(gaps && Object.keys(gaps).length ? { gaps } : {}) });
  };

  // ---- PPAC Table 1 (stocks as on 1 April; flows per fiscal year)
  const stock = (key: string) => {
    const s = b.national.series[key];
    const out: Record<string, FyValue> = {};
    for (const p of s?.points ?? []) {
      if (p.value === null || !/^\d{4}$/.test(p.label)) continue;
      out[fyStarting(Number(p.label))] = { value: p.value, sourceId: s.source_id };
    }
    return out;
  };
  const flow = (key: string) => {
    const s = b.national.series[key];
    const out: Record<string, FyValue> = {};
    for (const p of s?.points ?? []) {
      if (p.value === null || !/^\d{4}$/.test(p.label)) continue;
      out[fyEnding(Number(p.label))] = { value: p.value, sourceId: s.source_id };
    }
    return out;
  };

  add({ id: "pmuy_start", label: "PMUY connections at the start of the year (1 April)", unit: "lakh", kind: "observed", decimals: 1, group: "Connections" }, stock("pmuy_beneficiaries"));

  // ---- Connections released: PIB (national) and Lok Sabha (sum of States)
  const pib: Record<string, FyValue> = {};
  for (const r of b.refills.national) {
    if (r.metric !== "pmuy_connections_released_lakh" || !r.fiscal_year || r.value === null) continue;
    pib[r.fiscal_year] = { value: r.value, sourceId: r.source_id };
  }
  add({ id: "released_pib", label: "Connections released in the year (PIB, national)", unit: "lakh", kind: "observed", decimals: 1, group: "Connections" }, pib);

  const stateSum = (metric: string, divisor: number) => {
    const out: Record<string, FyValue> = {};
    const tot: Record<string, { v: number; n: number; src: string }> = {};
    for (const r of b.refills.state) {
      if (r.metric !== metric || !r.fiscal_year || r.value === null) continue;
      const t = (tot[r.fiscal_year] ??= { v: 0, n: 0, src: r.source_id });
      t.v += r.value;
      t.n++;
    }
    for (const [fy, t] of Object.entries(tot)) out[fy] = { value: t.v / divisor, sourceId: t.src, note: `Sum over ${t.n} States/UTs` };
    return out;
  };
  add({ id: "released_ls", label: "Connections released in the year (sum of State figures, Lok Sabha)", unit: "lakh", kind: "calculated", decimals: 2, group: "Connections" }, stateSum("connections_released", 1e5));

  // ---- Usage
  const series = (key: string) =>
    Object.fromEntries(
      (b.refills.series[key] ?? []).filter((r) => r.fiscal_year && r.value !== null).map((r) => [r.fiscal_year!, { value: r.value!, sourceId: r.source_id, note: r.notes ?? undefined }]),
    ) as Record<string, FyValue>;
  add({ id: "pcc", label: "Refills per PMUY connection", unit: "refills / year", kind: "observed", decimals: 2, group: "Usage" }, series("pmuy_pcc"));
  add({ id: "refills_total", label: "Refills taken by PMUY households", unit: "crore", kind: "observed", decimals: 2, group: "Usage" }, series("pmuy_refills_total_crore"));
  add({ id: "refilling", label: "PMUY households taking refills", unit: "crore", kind: "observed", decimals: 2, group: "Usage" }, series("pmuy_beneficiaries_refilling_crore"));
  add({ id: "zero_refill", label: "PMUY connections with no refill (sum of State figures)", unit: "lakh", kind: "calculated", decimals: 2, group: "Usage" }, stateSum("zero_refill_beneficiaries", 1e5));

  // ---- Prices and subsidy
  const delhiStart: Record<string, FyValue> = {};
  const delhiEnd: Record<string, FyValue> = {};
  const subsidyEnd: Record<string, FyValue> = {};
  const capEnd: Record<string, FyValue> = {};
  const subsidyGaps: Record<string, string> = {};
  const firstRegime = [...b.prices.subsidy_regimes].sort((x, y) => x.effective_from.localeCompare(y.effective_from))[0];
  const today = b.meta.generated_at.slice(0, 10);
  for (const fy of FY_RANGE) {
    const y = Number(fy.slice(0, 4));
    const start = `${y}-04-01`;
    const endFull = `${y + 1}-03-31`;
    const end = endFull > today ? today : endFull;
    const ps = priceOn(b.prices.revisions, "Delhi", start);
    const pe = priceOn(b.prices.revisions, "Delhi", end);
    if (ps) delhiStart[fy] = { value: ps.price_rs, sourceId: ps.source_id, note: `Revision of ${ps.effective_date}` };
    if (pe) delhiEnd[fy] = { value: pe.price_rs, sourceId: pe.source_id, note: `Revision of ${pe.effective_date}${end !== endFull ? " (year in progress)" : ""}` };
    const reg = b.prices.subsidy_regimes.find((r) => r.effective_from <= end && (!r.effective_to || end <= r.effective_to));
    const changes = b.prices.subsidy_regimes.filter((r) => r.effective_from > start && r.effective_from <= end);
    if (reg?.subsidy_rs_per_cylinder != null) {
      const note = changes.length ? `Changed during the year: ${changes.map((c) => `from ${c.effective_from}, Rs ${c.subsidy_rs_per_cylinder} for up to ${c.refill_cap_per_year} refills`).join("; ")}` : undefined;
      subsidyEnd[fy] = { value: reg.subsidy_rs_per_cylinder, sourceId: reg.source_id, note };
      if (reg.refill_cap_per_year != null) capEnd[fy] = { value: reg.refill_cap_per_year, sourceId: reg.source_id, note };
    } else if (firstRegime && end < firstRegime.effective_from) {
      subsidyGaps[fy] = `Not yet introduced (began ${fmtDate(firstRegime.effective_from)})`;
    }
  }
  add({ id: "delhi_start", label: "14.2-kg cylinder, Delhi, on 1 April", unit: "Rs", kind: "observed", decimals: 0, group: "Price and subsidy" }, delhiStart);
  add({ id: "delhi_end", label: "14.2-kg cylinder, Delhi, at year end", unit: "Rs", kind: "observed", decimals: 0, group: "Price and subsidy" }, delhiEnd);
  add({ id: "subsidy_end", label: "PMUY targeted subsidy per cylinder, at year end", unit: "Rs", kind: "observed", decimals: 0, group: "Price and subsidy" }, subsidyEnd, subsidyGaps);
  add({ id: "cap_end", label: "Subsidised refills allowed per year, at year end", unit: "refills", kind: "observed", decimals: 0, group: "Price and subsidy" }, capEnd, subsidyGaps);

  // ---- Budget (Rs crore)
  // A line printed as "..." (nil) is kept as a gap with that reason, not as zero.
  const budget = (series: string, type: "BE" | "RE" | "Actual"): [Record<string, FyValue>, Record<string, string>] => {
    const rows = b.budget.filter((l) => l.series === series && l.estimate_type === type);
    const values = Object.fromEntries(
      rows
        .filter((l) => l.amount_rs_crore !== null)
        .map((l) => [l.fiscal_year, { value: l.amount_rs_crore!, sourceId: l.source_id, note: `${l.document ?? ""}${l.page ? `, ${l.page}` : ""}` }]),
    ) as Record<string, FyValue>;
    const gaps = Object.fromEntries(rows.filter((l) => l.amount_rs_crore === null).map((l) => [l.fiscal_year, "Nil (printed as “...”)"]));
    return [values, gaps];
  };
  const PMUY_LINE = "PMUY Budget line (“LPG Connection to Poor Households”)";
  add({ id: "budget_pmuy_be", label: `${PMUY_LINE}: Budget Estimate`, unit: "Rs crore", kind: "observed", decimals: 2, group: "Budget" }, ...budget("PMUY", "BE"));
  add({ id: "budget_pmuy_re", label: `${PMUY_LINE}: Revised Estimate`, unit: "Rs crore", kind: "observed", decimals: 2, group: "Budget" }, ...budget("PMUY", "RE"));
  add({ id: "budget_pmuy_actual", label: `${PMUY_LINE}: Actual`, unit: "Rs crore", kind: "observed", decimals: 2, group: "Budget" }, ...budget("PMUY", "Actual"));
  add({ id: "budget_dbtl_actual", label: "Union Budget, DBT for LPG (PAHAL): Actual", unit: "Rs crore", kind: "observed", decimals: 2, group: "Budget" }, ...budget("DBT_LPG", "Actual"));
  add({ id: "budget_lpg_actual", label: "Union Budget, LPG subsidy (Statement 7): Actual", unit: "Rs crore", kind: "observed", decimals: 2, group: "Budget" }, ...budget("LPG_SUBSIDY_STAT7", "Actual"));

  // ---- Wider LPG market (PPAC Table 1)
  add({ id: "active_start", label: "Active domestic LPG customers, all schemes (1 April)", unit: "lakh", kind: "observed", decimals: 0, group: "LPG market" }, stock("active_domestic_customers"));
  add({ id: "coverage_start", label: "LPG coverage, PPAC estimate (1 April)", unit: "%", kind: "official-estimate", decimals: 1, group: "LPG market" }, stock("lpg_coverage_estimated"));
  add({ id: "sales", label: "Domestic LPG sales in the year", unit: "MMT", kind: "observed", decimals: 1, group: "LPG market" }, flow("domestic_lpg_sales_fy"));
  add({ id: "distributors_start", label: "LPG distributors (1 April)", unit: "distributors", kind: "observed", decimals: 0, group: "LPG market" }, stock("lpg_distributors"));
  return facts;
}
