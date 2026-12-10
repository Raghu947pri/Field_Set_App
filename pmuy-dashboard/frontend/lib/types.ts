// Shapes of the documents produced by pipeline/pmuy_pipeline/build.py
// (data/processed/*.json) and served unchanged by the FastAPI service.

export type IndicatorKind = "observed" | "official-estimate" | "calculated" | "composite";
export type Direction = "up" | "down" | "neutral";

export interface Meta {
  generated_at: string;
  run_id: string;
  pipeline_version: string;
  data_mode: "historical" | "live";
  data_mode_label: string;
  latest_as_on: string;
  vintage: Record<string, string>;
  observations: number;
  checks: { pass: number; warn: number; fail: number };
}

export interface Kpi {
  id: string;
  label: string;
  value: number;
  unit: string;
  kind: IndicatorKind;
  as_on: string | null;
  period?: string | null;
  source_id: string;
  formula?: string | null;
  note?: string | null;
  published_on?: string | null;
  previous?: { value: number; period: string } | null;
}

export interface SeriesPoint {
  as_on: string;
  label: string;
  value: number | null;
  flag: string | null;
}

export interface Series {
  unit: string;
  source_id: string;
  points: SeriesPoint[];
}

export interface Headline {
  value?: number;
  as_on?: string;
  quote: string;
}

export interface PortalCounter {
  metric: string;
  label: string;
  as_on: string | null;
  value: number;
  quote: string;
}

export interface RegionAggregate {
  region: string;
  states: string[];
  pmuy_connections: number;
  active_domestic_customers: number;
  distributors_total: number;
  distributors_rural_remote: number;
  domestic_sales_tmt_h1: number;
}

export interface National {
  kpis: Kpi[];
  series: Record<string, Series>;
  headlines: Record<string, Record<string, Headline>>;
  portal_counters: PortalCounter[];
  regions: RegionAggregate[];
}

export interface StateRecord {
  code: string;
  name: string;
  kind: "State" | "UT";
  region: string;
  metrics: Record<string, number | null>;
  calculated: Record<string, number | null>;
  refills: Record<string, Record<string, number | null>>;
}

export interface StatesDoc {
  as_on: Record<string, string>;
  states: StateRecord[];
  regions: RegionAggregate[];
}

export interface DistrictRecord {
  district_id: string;
  district_name: string;
  state_code: string;
  bsc_done: number | null;
  hoses_replaced: number | null;
  source_labels: string[];
  hose_replacement_rate_pct: number | null;
}

export interface CrosswalkRow {
  state_code: string;
  district_label: string;
  district_id: string | null;
  match_method: "exact" | "alias" | "fuzzy" | "blocked" | "unmatched";
  match_score: number | null;
  match_note: string | null;
}

export interface DistrictsDoc {
  source_id: string;
  period: string;
  boundary_vintage: string;
  crosswalk: CrosswalkRow[];
  match_summary: Record<string, number>;
  districts: DistrictRecord[];
}

export interface PriceRevision {
  effective_date: string;
  city: string;
  price_rs: number;
  carried_forward: boolean;
  source_id: string;
}

export interface SubsidyRegime {
  effective_from: string;
  effective_to: string | null;
  subsidy_rs_per_cylinder: number | null;
  refill_cap_per_year: number | null;
  applies_to: string | null;
  source_id: string;
  quote: string | null;
  notes?: string | null;
}

export interface EffectivePrice {
  date: string;
  market_price_rs: number;
  subsidy_rs: number;
  effective_price_rs: number;
  refill_cap_per_year: number | null;
  source_id: string;
}

export interface PricesDoc {
  unit: string;
  cities: string[];
  revisions: PriceRevision[];
  current?: { as_on: string; source_id: string; prices: Record<string, number> } | null;
  subsidy_regimes: SubsidyRegime[];
  pmuy_effective_delhi: EffectivePrice[];
}

export type EventCategory = "launch" | "milestone" | "target" | "subsidy" | "price" | "relief" | "crisis" | "policy";

export interface TimelineEvent {
  date: string;
  event_type: string;
  category: EventCategory;
  title: string;
  description: string | null;
  value: number | null;
  unit: string | null;
  source_id: string;
  quote: string | null;
}

export interface BudgetLine {
  fiscal_year: string;
  estimate_type: "BE" | "RE" | "Actual";
  series: string;
  line_item: string;
  amount_rs_crore: number | null;
  document: string | null;
  source_id: string;
  page: string | null;
  notes: string | null;
}

export interface RefillRow {
  metric: string;
  period?: string | null;
  fiscal_year?: string | null;
  as_on?: string | null;
  value: number | null;
  unit: string | null;
  source_id: string;
  quote?: string | null;
  state_label?: string;
  state_code?: string;
  table_ref?: string | null;
  partial?: string | null;
  published_on?: string | null;
  notes?: string | null;
}

export interface RefillsDoc {
  national: RefillRow[];
  /** One full-year value per fiscal year (latest publication wins). */
  series: Record<string, RefillRow[]>;
  state: RefillRow[];
  metrics: Record<string, { label: string; unit: string; direction: Direction }>;
}

export interface Indicator {
  id: string;
  label: string;
  unit: string;
  kind: IndicatorKind;
  level: "national" | "state" | "district";
  description: string;
  source_ids: string[];
  formula: string | null;
  direction: Direction;
  caveats: string[];
}

export interface Source {
  id: string;
  title: string;
  publisher: string;
  url: string;
  landing_page: string | null;
  local_path: string | null;
  file_format: string;
  reporting_period: string;
  as_on: string | null;
  published_on: string | null;
  retrieved_on: string;
  geographic_coverage: string;
  granularity: string;
  methodology: string;
  limitations: string[];
  underlying_source: string | null;
  status: string;
  fetchable: boolean;
  sha256?: string | null;
  bytes?: number | null;
}

export interface ValidationCheck {
  id: string;
  dataset: string;
  description: string;
  status: "pass" | "warn" | "fail";
  details: string;
}

export interface Bundle {
  meta: Meta;
  national: National;
  states: StatesDoc;
  districts: DistrictsDoc;
  prices: PricesDoc;
  timeline: TimelineEvent[];
  budget: BudgetLine[];
  refills: RefillsDoc;
  indicators: Indicator[];
  sources: Source[];
  validation: ValidationCheck[];
}
