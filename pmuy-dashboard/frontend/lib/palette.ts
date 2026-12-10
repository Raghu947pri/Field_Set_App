// Chart colour tokens. Values come from the dataviz reference palette and were
// checked with its validator against this dashboard's surfaces
// (light #ffffff, dark #121820):
//   categorical (5 slots)  light: all checks pass, contrast WARN -> every chart
//                                 ships a legend and a table view
//                          dark:  all checks pass
//   sequential (5, choropleth) light #84b9f3..#0e3d7e / dark #1757ac..#cce3fd: pass (--ordinal)
//   ordinal (4, distributor categories): pass (--ordinal)
// Status colours are reserved for validation state and always ship with an
// icon and a word.

export type Scheme = "light" | "dark";

export interface ChartPalette {
  categorical: string[];
  sequential: string[];
  ordinal4: string[];
  surface: string;
  page: string;
  ink: string;
  ink2: string;
  grid: string;
  axis: string;
  hover: string;
  noData: string;
  boundary: string;
  selected: string;
  status: { good: string; warning: string; serious: string; critical: string };
}

export const PALETTES: Record<Scheme, ChartPalette> = {
  light: {
    categorical: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
    sequential: ["#84b9f3", "#519ced", "#2370cd", "#1757ac", "#0e3d7e"],
    ordinal4: ["#84b9f3", "#338ced", "#1b64be", "#0e3d7e"],
    surface: "#ffffff",
    page: "#f4f6f8",
    ink: "#14181d",
    ink2: "#5b6470",
    grid: "#e6e9ed",
    axis: "#c2c8cf",
    hover: "#f2a600",
    noData: "#e9ecef",
    boundary: "#ffffff",
    selected: "#14181d",
    status: { good: "#0aac23", warning: "#fbb315", serious: "#f18a59", critical: "#dc3c3d" },
  },
  dark: {
    categorical: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
    sequential: ["#1757ac", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd"],
    ordinal4: ["#1757ac", "#338ced", "#84b9f3", "#cce3fd"],
    surface: "#121820",
    page: "#0a0e13",
    ink: "#e9edf2",
    ink2: "#98a2ae",
    grid: "#232c37",
    axis: "#3a4552",
    hover: "#d28e05",
    noData: "#1e2630",
    boundary: "#0a0e13",
    selected: "#ffffff",
    status: { good: "#0aac23", warning: "#fbb315", serious: "#f18a59", critical: "#dc3c3d" },
  },
};

/** Fixed hue order for PPAC regions: colour follows the region everywhere. */
export const REGION_ORDER = ["North", "North-East", "East", "West", "South"] as const;
export function regionColor(region: string, p: ChartPalette): string {
  const i = REGION_ORDER.indexOf(region as (typeof REGION_ORDER)[number]);
  return p.categorical[i >= 0 ? i : 7];
}

/** Fixed hue order for the four metro price series. */
export const METRO_ORDER = ["Delhi", "Kolkata", "Mumbai", "Chennai"] as const;
export function metroColor(city: string, p: ChartPalette): string {
  const i = METRO_ORDER.indexOf(city as (typeof METRO_ORDER)[number]);
  return p.categorical[i >= 0 ? i : 7];
}

/** Distributor categories, ordered from urban to remote (ordinal ramp). */
export const DISTRIBUTOR_CATEGORIES = [
  { key: "distributors_sheheri", label: "Sheheri (urban)" },
  { key: "distributors_rurban", label: "Rurban" },
  { key: "distributors_gramin", label: "Gramin (rural)" },
  { key: "distributors_durgam", label: "Durgam (remote)" },
] as const;
