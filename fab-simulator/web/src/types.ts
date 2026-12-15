// Contract types mirroring docs/08_api_and_telemetry_contract.md (telemetry schema v1).

export type E10State = 'PRD' | 'SBY' | 'ENG' | 'SDT' | 'UDT' | 'NST';
export type Provenance = 'REAL' | 'ESTIMATED' | 'SIMPLIFIED' | 'FICTIONAL';
export type ParamTuple = [number | string, string, 'R' | 'E' | 'S' | 'F', (string | null)?, string?];

export interface Building {
  id: string;
  name: string;
  category: string;
  rect: [number, number, number, number];
  height_m: ParamTuple;
  description: string;
  yard?: boolean;
  block?: [number, number, number, number];
  levels?: { id: string; name: string; z0: number; z1: number }[];
  roof_equipment?: { type: string; label: string; count: number; rect: [number, number, number, number]; height: number }[];
  cells?: { rows: number; cols: number };
}

export interface Campus {
  site: { id: string; name: string; extent_m: [number, number]; latitude_deg: ParamTuple };
  buildings: Building[];
  roads: { id: string; name: string; width_m: number; points: [number, number][] }[];
  bridges: { id: string; name: string; kind: string; points: [number, number][]; z_m: number; width_m: number }[];
  pipe_racks: { id: string; name: string; services: string[]; points: [number, number][]; z_m: number }[];
  tanks: { id: string; label: string; center: [number, number]; diameter_m: number; height_m: number }[];
  boxes: { id: string; label: string; rect: [number, number, number, number]; height_m: number }[];
}

export interface Zone {
  id: string;
  name: string;
  building: string;
  rect: [number, number, number, number];
  side: 'N' | 'S';
  floor_z: number;
  iso_class: number;
  ffu_coverage: number;
  face_velocity_mps: number;
  yellow_light: boolean;
  groups: string[];
  color: string;
  aisles: { x: number; y0: number; y1: number }[];
}

export interface ToolPlacement {
  id: string;
  type: string;
  zone: string;
  building: string;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  h: number;
  facing: 'E' | 'W';
  port: [number, number];
  aisle: number;
  side: 'W' | 'E';
}

export interface Stocker {
  id: string;
  zone: string;
  building: string;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  h: number;
  port: [number, number];
}

export interface Layout {
  campus: Campus;
  zones: Zone[];
  airlocks: { id: string; name: string; building: string; kind: string; rect: [number, number, number, number] }[];
  tools: ToolPlacement[];
  stockers: Stocker[];
  rail: { nodes: [number, number, number][]; edges: [number, number][]; keys: Record<string, number>; track_length_m: number };
  rail_z: number;
  locations: Record<string, [number, number, number]>;
}

export interface ParamDict {
  value: number | string;
  unit: string;
  provenance: Provenance;
  source?: string;
  note?: string;
}

export interface EquipmentType {
  id: string;
  name: string;
  category: string;
  shape: string;
  stages: string[];
  time_model: string;
  description: string;
  chambers: number;
  footprint_m: [number, number, number];
  params: Record<string, ParamDict>;
  power_kw: Record<string, ParamDict>;
  reliability: Record<string, ParamDict>;
  quality: Record<string, ParamDict>;
  cost_musd: ParamDict;
  availability_estimate: number;
  refs: string[];
}

export interface Stage {
  n: number;
  code: string;
  name: string;
  groups: string[];
  inputs: string[];
  outputs: string[];
  quality: string;
  model: string;
}

export interface RouteStep {
  index: number;
  op: string;
  stage: number;
  group: string;
  recipe: string;
  name: string;
  module: string;
  layer: string | null;
  level: string | null;
  sampling: number;
  params: Record<string, ParamDict>;
  flags: string[];
}

export interface ProcessDescription {
  route_id: string;
  route_name: string;
  stages: Stage[];
  steps: RouteStep[];
  mask_layers: string[];
  products: { id: string; name: string; mix: number; die_area_cm2: number }[];
  raw_process_time_h: Record<string, number>;
  gross_die_per_wafer: Record<string, number>;
}

export interface Meta {
  version: string;
  site: string;
  modes: { id: string; name: string; description: string }[];
  dispatch_rules: string[];
  provenance_legend: Record<Provenance, string>;
  provenance_summary: Record<Provenance, number>;
  tools: number;
  route_steps: number;
  mask_layers: number;
}

// [id, state, substate, lotIds]
export type ToolBrief = [string, E10State, string, string[]];
// [id, product, step, status, location, wafers, priority]
export type LotBrief = [string, string, number, string, string, number, number];

export interface TransportJob {
  id: string;
  kind: 'OHT' | 'AGV';
  veh: string;
  lot: string;
  src: string;
  dst: string;
  t: [number, number, number, number, number];
  empty: [number, number, number][];
  loaded: [number, number, number][];
}

export interface Alarm {
  id: string;
  t: number;
  severity: 'info' | 'warning' | 'major' | 'critical';
  category: string;
  source: string;
  message: string;
  active: boolean;
  t_clear: number | null;
}

export interface GroupRow {
  group: string;
  tools: number;
  utilization: number;
  availability: number;
  queue_lots: number;
  avg_wait_h: number;
  max_wait_h: number;
  down: number;
  planned_utilization: number | null;
  zone: string;
  bottleneck_score: number;
}

export interface KPI {
  t: number;
  datetime: string;
  wip_lots: number;
  wip_wafers: number;
  wip_by_stage: Record<string, number>;
  wip_by_status: Record<string, number>;
  starts_per_day: number;
  fab_outs_per_day: number;
  moves_per_day: number;
  units_shipped_per_day: number;
  wafers_shipped_per_day: number;
  cycle_time_days: number | null;
  days_per_mask_layer: number | null;
  x_factor: number | null;
  littles_law: { wip_fab_lots: number; throughput_lots_per_day: number; cycle_time_days: number | null; predicted_wip_lots: number | null };
  utilization: number;
  availability: number;
  oee: number;
  die_yield: number | null;
  d0_per_cm2: number | null;
  line_yield: number | null;
  final_test_yield: number | null;
  reworks_per_day: number;
  udt_hours_per_day: number;
  tools_down: number;
  tools_total: number;
  queue_lots: number;
  schedule_attainment: number | null;
  cost_per_wafer_usd: number | null;
  cost_per_day_usd: number;
  power_mw: number | null;
  upw_m3h: number | null;
  city_water_m3_per_day: number | null;
  cooling_mw: number | null;
  chemical_l_per_day: number | null;
  oht_utilization: number;
  amhs_avg_wait_s: number;
  alarms_active: Record<string, number>;
  bottlenecks: GroupRow[];
  groups: GroupRow[];
  quality: Record<string, number>;
}

export interface CleanroomZoneState {
  id: string;
  name: string;
  building: string;
  area_m2: number;
  iso_spec: number;
  iso_actual: number;
  particles_0p5_m3: number;
  iso_limit_0p5_m3: number;
  temperature_c: number;
  supply_air_c: number;
  rh_pct: number;
  dp_pa: number;
  people: number;
  ffu_count: number;
  recirc_m3_s: number;
  face_velocity_mps: number;
  filter: string;
  status: string;
}

export interface Facility {
  t: number;
  outdoor_temp_c: number;
  electrical: { total_mw: number; tools_mw: number; facility_mw: number; office_mw: number; breakdown_kw: Record<string, number>;
    apparent_mva: number; transformer_loading: number; n_minus_1_ok: boolean };
  cooling: { load_mw: number; chillers_running: number; chillers_total: number; chiller_power_kw: number; cop: number; redundancy_ok: boolean;
    tower: Record<string, number> };
  hvac: { outdoor_air_m3_s: number; exhaust_m3_s: number; ffu_total: number; ffu_power_kw: number };
  cleanroom: CleanroomZoneState[];
  upw: { production_m3h: number; capacity_m3h: number; load_fraction: number; resistivity_mohm_cm: number; toc_ppb: number; feed_m3h: number };
  water: { city_water_m3h: number; city_water_m3_per_day: number; reclaim_m3h: number; wastewater_m3h: number; cooling_tower_makeup_m3h: number; recycle_rate: number };
  gases: { n2_nm3h: number; asu_capacity_nm3h: number; asu_load: number };
  chemicals: { id: string; name: string; level_pct: number; use_l_per_h: number; deliveries: number; delivery_pending: boolean }[];
  chemical_use_l_per_day: number;
  costs: Record<string, number | string>;
}

export interface Snapshot {
  type: 'snapshot';
  v: number;
  seq: number;
  sim_time: number;
  datetime: string;
  sun: { elevation_deg: number; azimuth_deg: number };
  speed: number;
  paused: boolean;
  tools: ToolBrief[];
  lots: LotBrief[];
  transports: TransportJob[];
  vehicles: [string, number, number, number][];
  kpi: KPI;
  facility: Facility;
  alarms: Alarm[];
  recent_events: Alarm[];
  dispatch_rule: string;
  wafer_starts_per_day: number;
}

export interface Frame {
  type: 'frame';
  seq: number;
  sim_time: number;
  datetime: string;
  sun: { elevation_deg: number; azimuth_deg: number };
  speed: number;
  paused: boolean;
  tools: ToolBrief[];
  lots: LotBrief[];
  lots_removed: string[];
  transports: TransportJob[];
  alarms: Alarm[];
  alarms_cleared: string[];
  kpi?: KPI;
  facility?: Facility;
}

export interface ToolDetail {
  id: string;
  type: string;
  type_name: string;
  category: string;
  zone: string;
  building: string;
  state: E10State;
  state_label: string;
  substate: string;
  e10_fractions: Record<E10State, number>;
  lots: string[];
  reserved: string[];
  setup_family: string | null;
  wafers_processed: number;
  lots_processed: number;
  failures: number;
  pm_count: number;
  hours_since_pm: number;
  pm_due_in_h: number;
  excursion_active: boolean;
  current_step: number | null;
  current_timing: Record<string, number | string> | null;
  current_step_detail?: RouteStep;
  equipment_type: EquipmentType;
  queue: string[];
}

export interface LotDetail {
  id: string;
  product: string;
  product_name: string;
  wafers: number;
  wafers_start: number;
  priority: number;
  status: string;
  location: string;
  step: number;
  steps_total: number;
  current_step: RouteStep;
  stage: number;
  release_time: number;
  due_time: number;
  fab_out_time: number | null;
  defect_density_cm2: number;
  rework_count: number;
  hold_reason: string;
  packaging: boolean;
  good_die: number;
  gross_die: number;
  units: number;
  initial_wip: boolean;
  history: { step: number; name: string; op: string; stage: number; tool: string; t_start: number; t_end: number;
    substages: Record<string, [number, number]> | null }[];
  transport: TransportJob | null;
}
