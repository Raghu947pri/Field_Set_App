// Small, documented derivations shared by several pages. Every number here is
// either read straight from the processed documents or computed with the
// formula written next to it.
import type { Bundle, Kpi, RegionAggregate, Series, StateRecord } from "./types";
import { metricValue } from "./metrics";
import { rank } from "./ranking";

export function kpiMap(b: Bundle): Record<string, Kpi> {
  return Object.fromEntries(b.national.kpis.map((k) => [k.id, k]));
}

/** "2026-04-01" stock points are labelled "1 Apr 2026"; the extra mid-year column keeps its date. */
export function stockLabel(asOn: string, label: string): string {
  if (/^\d{4}$/.test(label)) return `1 Apr ${label}`;
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(label);
  if (m) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${Number(m[1])} ${months[Number(m[2]) - 1]} ${m[3]}`;
  }
  return label || asOn;
}

/** Flow series in PPAC Table 1 are fiscal-year totals; the mid-year column is a partial year. */
export function flowLabel(asOn: string, label: string): { label: string; partial: boolean } {
  if (/^\d{4}$/.test(label)) {
    const y = Number(label);
    return { label: `FY ${y - 1}-${String(y).slice(-2)}`, partial: false };
  }
  return { label: "Apr–Sep 2026 (H1 FY 2026-27, partial)", partial: true };
}

export function seriesPoints(s: Series | undefined, kind: "stock" | "flow") {
  if (!s) return [];
  return s.points
    .filter((p) => p.value !== null)
    .map((p) => {
      if (kind === "stock") return { x: p.as_on, y: p.value, label: stockLabel(p.as_on, p.label), flag: p.flag, partial: false };
      const f = flowLabel(p.as_on, p.label);
      return { x: p.as_on, y: p.value, label: f.label, flag: p.flag, partial: f.partial };
    });
}

export interface RegionRow extends RegionAggregate {
  pmuyShareOfNational: number;
  pmuyShareOfActive: number;
  ruralRemoteShare: number;
  customersPerDistributor: number;
}

export function regionRows(b: Bundle): RegionRow[] {
  const total = b.national.regions.reduce((s, r) => s + r.pmuy_connections, 0);
  return b.national.regions.map((r) => ({
    ...r,
    pmuyShareOfNational: (r.pmuy_connections / total) * 100,
    pmuyShareOfActive: (r.pmuy_connections / r.active_domestic_customers) * 100,
    ruralRemoteShare: (r.distributors_rural_remote / r.distributors_total) * 100,
    customersPerDistributor: r.active_domestic_customers / r.distributors_total,
  }));
}

export function rankedStates(states: StateRecord[], metricId: string, direction: "up" | "down" | "neutral") {
  const r = rank(states.map((s) => ({ code: s.code, value: metricValue(s, metricId) })), direction);
  const byCode = new Map(r.map((x) => [x.code, x]));
  return states.map((s) => ({
    code: s.code,
    name: s.name,
    region: s.region,
    value: metricValue(s, metricId),
    rank: byCode.get(s.code)?.rank ?? null,
  }));
}

/** National (All-India) value of a State metric, for reference lines. */
export function nationalValue(b: Bundle, metricId: string): number | null {
  const s = b.states.states;
  const sum = (k: string) => s.reduce((a, x) => a + (x.metrics[k] ?? 0), 0);
  switch (metricId) {
    case "pmuy_share_of_active_pct":
      return (sum("pmuy_connections") / sum("active_domestic_customers")) * 100;
    case "rural_distributor_share_pct":
      return ((sum("distributors_gramin") + sum("distributors_durgam")) / sum("distributors_total")) * 100;
    case "customers_per_distributor":
      return sum("active_domestic_customers") / sum("distributors_total");
    case "pmuy_per_distributor":
      return sum("pmuy_connections") / sum("distributors_total");
    case "kg_per_active_customer_h1":
      return (sum("domestic_sales_tmt_h1") * 1e6) / sum("active_domestic_customers");
    case "cylinders_per_active_customer_h1":
      return (sum("domestic_sales_tmt_h1") * 1e6) / sum("active_domestic_customers") / 14.2;
    case "hose_replacement_rate_pct":
      return (sum("hoses_replaced") / sum("bsc_done")) * 100;
    case "waiting_list_per_lakh_customers": {
      const withList = s.filter((x) => x.metrics.waiting_list !== null && x.metrics.waiting_list !== undefined);
      const w = withList.reduce((a, x) => a + (x.metrics.waiting_list ?? 0), 0);
      const c = withList.reduce((a, x) => a + (x.metrics.active_domestic_customers ?? 0), 0);
      return (w / c) * 1e5;
    }
    case "pmuy_pcc_fy26":
      return officialPcc(b, "2025-26");
    case "pmuy_pcc_fy25":
      return officialPcc(b, "2024-25");
    case "pmuy_pcc_change_fy25_fy26": {
      const a = officialPcc(b, "2025-26");
      const z = officialPcc(b, "2024-25");
      return a !== null && z !== null ? a - z : null;
    }
    case "zero_refill_share_fy25_pct":
      return (sum("zero_refill_fy25") / sum("pmuy_connections_2025_04")) * 100;
    case "pmuy_growth_fy25_pct":
      return (sum("pmuy_connections_2025_04") / sum("pmuy_connections_2024_04") - 1) * 100;
    case "pmuy_cagr_2021_2025_pct":
      return ((sum("pmuy_connections_2025_04") / sum("pmuy_connections_2021_04")) ** 0.25 - 1) * 100;
    case "pmuy_share_of_poor_household_schemes_pct": {
      const p = sum("pmuy_connections");
      return (p / (p + sum("state_scheme_connections") + sum("csr_connections"))) * 100;
    }
    default:
      return null;
  }
}

/**
 * All-India refills per PMUY connection as published by the Government for a
 * fiscal year (not re-derived from State figures: the connection-weighted mean
 * of State values differs slightly, see Methodology).
 */
export function officialPcc(b: Bundle, fiscalYear: string): number | null {
  return b.refills.series.pmuy_pcc?.find((r) => r.fiscal_year === fiscalYear)?.value ?? null;
}

/** Fiscal-year series of a State refill metric, oldest first. */
export function stateRefillSeries(s: StateRecord, metric: string): { fy: string; value: number | null }[] {
  const m = s.refills[metric] ?? {};
  return Object.keys(m)
    .sort()
    .map((fy) => ({ fy, value: m[fy] }));
}

/** "2025-26" -> "FY 2025-26"; ISO dates pass through fmtDate elsewhere. */
export function fyLabel(fy: string): string {
  return /^\d{4}-\d{2}$/.test(fy) ? `FY ${fy}` : fy;
}

/** Last day of a fiscal year "2025-26" -> "2026-03-31", used to place FY values on a time axis. */
export function fyEnd(fy: string): string {
  return `${Number(fy.slice(0, 4)) + 1}-03-31`;
}
