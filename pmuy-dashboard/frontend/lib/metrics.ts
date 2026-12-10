// State-level metric registry used by the map, rankings, comparison and
// profile pages. Definitions come from the pipeline's indicator catalogue
// (indicators.json); this file only decides which ones are offered where and
// how a value is read from a StateRecord.
import type { Indicator, StateRecord, Direction, IndicatorKind } from "./types";

export interface Metric {
  id: string;
  label: string;
  short: string;
  unit: string;
  kind: IndicatorKind;
  direction: Direction;
  formula: string | null;
  description: string;
  caveats: string[];
  sourceIds: string[];
  /** As-on date or period the value refers to. */
  period: string;
  /** True when the value is a count that scales with State size. */
  extensive: boolean;
}

const SHORT: Record<string, string> = {
  pmuy_connections: "PMUY connections",
  active_domestic_customers: "Active customers",
  distributors_total: "Distributors",
  domestic_sales_tmt_h1: "Domestic sales H1",
  waiting_list: "Waiting list",
  state_scheme_connections: "State-scheme connections",
  csr_connections: "CSR connections",
  bsc_done: "Safety checks done",
  hoses_replaced: "Hoses replaced",
  pmuy_share_of_active_pct: "PMUY share of active",
  pmuy_national_share_pct: "Share of national PMUY",
  rural_distributor_share_pct: "Rural/remote distributors",
  customers_per_distributor: "Customers per distributor",
  pmuy_per_distributor: "PMUY per distributor",
  kg_per_active_customer_h1: "Kg per customer (H1)",
  cylinders_per_active_customer_h1: "Cylinders per customer (H1)",
  pmuy_change_q1_h1: "PMUY change Jul→Oct 2026",
  pmuy_share_of_poor_household_schemes_pct: "PMUY share of welfare connections",
  hose_replacement_rate_pct: "Hose replacement rate",
  pmuy_pcc_fy26: "Refills per connection FY26",
  pmuy_pcc_fy25: "Refills per connection FY25",
  pmuy_pcc_change_fy25_fy26: "Change in refills FY25→FY26",
  zero_refill_fy25: "No-refill consumers FY25",
  zero_refill_share_fy25_pct: "No-refill share FY25",
  pmuy_connections_2025_04: "PMUY connections 1 Apr 2025",
  pmuy_growth_fy25_pct: "PMUY growth FY25",
  pmuy_cagr_2021_2025_pct: "PMUY CAGR 2021–25",
};

const PERIOD: Record<string, string> = {
  pmuy_connections: "as on 01.10.2026",
  active_domestic_customers: "as on 01.10.2026",
  distributors_total: "as on 01.10.2026",
  distributors_sheheri: "as on 01.10.2026",
  distributors_rurban: "as on 01.10.2026",
  distributors_gramin: "as on 01.10.2026",
  distributors_durgam: "as on 01.10.2026",
  domestic_sales_tmt_h1: "Apr–Sep 2026",
  waiting_list: "as on 01.10.2026",
  state_scheme_connections: "cumulative, as on 01.10.2026",
  csr_connections: "cumulative, as on 01.10.2026",
  bsc_done: "FY 2024-25 campaign",
  hoses_replaced: "FY 2024-25 campaign",
  pmuy_share_of_active_pct: "as on 01.10.2026",
  pmuy_national_share_pct: "as on 01.10.2026",
  rural_distributor_share_pct: "as on 01.10.2026",
  customers_per_distributor: "as on 01.10.2026",
  pmuy_per_distributor: "as on 01.10.2026",
  kg_per_active_customer_h1: "Apr–Sep 2026",
  cylinders_per_active_customer_h1: "Apr–Sep 2026",
  pmuy_change_q1_h1: "01.07.2026 → 01.10.2026",
  pmuy_share_of_poor_household_schemes_pct: "cumulative, as on 01.10.2026",
  hose_replacement_rate_pct: "FY 2024-25 campaign",
  pmuy_pcc_fy26: "FY 2025-26",
  pmuy_pcc_fy25: "FY 2024-25",
  pmuy_pcc_change_fy25_fy26: "FY 2024-25 → FY 2025-26",
  zero_refill_fy25: "FY 2024-25",
  zero_refill_share_fy25_pct: "FY 2024-25",
  pmuy_connections_2025_04: "as on 01.04.2025",
  pmuy_growth_fy25_pct: "01.04.2024 → 01.04.2025",
  pmuy_cagr_2021_2025_pct: "01.04.2021 → 01.04.2025",
};

const EXTENSIVE = new Set([
  "pmuy_connections", "active_domestic_customers", "distributors_total", "distributors_sheheri",
  "distributors_rurban", "distributors_gramin", "distributors_durgam", "domestic_sales_tmt_h1",
  "waiting_list", "state_scheme_connections", "csr_connections", "bsc_done", "hoses_replaced",
  "pmuy_change_q1_h1", "zero_refill_fy25", "pmuy_connections_2025_04",
]);

/** Metrics offered in selectors, in display order. */
export const MAP_METRICS = [
  "pmuy_pcc_fy26",
  "pmuy_pcc_change_fy25_fy26",
  "zero_refill_share_fy25_pct",
  "pmuy_cagr_2021_2025_pct",
  "pmuy_share_of_active_pct",
  "pmuy_connections",
  "pmuy_national_share_pct",
  "active_domestic_customers",
  "kg_per_active_customer_h1",
  "cylinders_per_active_customer_h1",
  "customers_per_distributor",
  "rural_distributor_share_pct",
  "pmuy_per_distributor",
  "distributors_total",
  "waiting_list",
  "hose_replacement_rate_pct",
  "pmuy_share_of_poor_household_schemes_pct",
  "pmuy_change_q1_h1",
];

/**
 * Metrics eligible for the composite index: intensive (not scaled by State
 * size) and with a defensible direction. The hose replacement rate is left out
 * because a higher rate is not clearly better or worse; cylinders per customer
 * is left out because it is kg per customer divided by 14.2.
 */
export const COMPOSITE_CANDIDATES = [
  "pmuy_pcc_fy26",
  "zero_refill_share_fy25_pct",
  "kg_per_active_customer_h1",
  "customers_per_distributor",
  "rural_distributor_share_pct",
  "waiting_list_per_lakh_customers",
];

export function buildMetrics(indicators: Indicator[]): Map<string, Metric> {
  const out = new Map<string, Metric>();
  for (const ind of indicators) {
    if (ind.level !== "state" && ind.id !== "hose_replacement_rate_pct") continue;
    out.set(ind.id, {
      id: ind.id,
      label: ind.label,
      short: SHORT[ind.id] ?? ind.label,
      unit: ind.unit,
      kind: ind.kind,
      direction: ind.direction,
      formula: ind.formula,
      description: ind.description,
      caveats: ind.caveats,
      sourceIds: ind.source_ids,
      period: PERIOD[ind.id] ?? "",
      extensive: EXTENSIVE.has(ind.id),
    });
  }
  // Derived here (not in the pipeline) because it only exists for ranking:
  out.set("waiting_list_per_lakh_customers", {
    id: "waiting_list_per_lakh_customers",
    label: "LPG waiting list per lakh active customers",
    short: "Waiting list per lakh customers",
    unit: "applications per lakh",
    kind: "calculated",
    direction: "down",
    formula: "waiting_list / active_domestic_customers x 100,000 (both as on 01.10.2026)",
    description: "Pending applications for a new LPG connection relative to the size of the active customer base: a pointer to unmet demand.",
    caveats: ["PPAC Table 10 does not list Ladakh.", "Waiting lists cover all new domestic connections, not only PMUY."],
    sourceIds: ["ppac_lpg_profile_h1_fy27"],
    period: "as on 01.10.2026",
    extensive: false,
  });
  return out;
}

export function metricValue(s: StateRecord, id: string): number | null {
  if (id === "waiting_list_per_lakh_customers") {
    const w = s.metrics.waiting_list;
    const a = s.metrics.active_domestic_customers;
    return w !== null && w !== undefined && a ? (w / a) * 1e5 : null;
  }
  const v = s.metrics[id] ?? s.calculated[id];
  return v === undefined ? null : v;
}

export const KIND_LABEL: Record<IndicatorKind | "interpretation", string> = {
  observed: "Observed",
  "official-estimate": "Official estimate",
  calculated: "Calculated",
  composite: "Composite",
  interpretation: "Interpretation",
};
