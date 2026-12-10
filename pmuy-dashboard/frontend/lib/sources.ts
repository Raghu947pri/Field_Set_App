import type { Source } from "./types";

/** Short citation used in source chips. Falls back to the publisher acronym. */
const SHORT: Record<string, string> = {
  ppac_pmuy_statewise: "PPAC · State-wise PMUY workbook",
  ppac_lpg_profile_h1_fy27: "PPAC · LPG Profile H1 FY 2026-27",
  ppac_lpg_profile_q1_fy27: "PPAC · LPG Profile Q1 FY 2026-27",
  pmuy_portal_home: "MoPNG · PMUY portal",
  iocl_indane_14kg_history: "IOCL · Indane price history",
  iocl_prices_current: "IOCL · Current LPG prices",
  pmuy_bsc_district: "MoPNG · BSC campaign (districts)",
  pmuy_bsc_state: "MoPNG · BSC campaign (States)",
};

export interface SourceRef {
  id: string;
  short: string;
  title: string;
  publisher: string;
  url: string;
  asOn: string | null;
  status: string;
}

function acronym(publisher: string): string {
  const m = /\(([A-Z][A-Za-z&]{1,10})\)/.exec(publisher);
  if (m) return m[1];
  return publisher.split(/[,(]/)[0].trim();
}

export function sourceIndex(sources: Source[]): Record<string, SourceRef> {
  const out: Record<string, SourceRef> = {};
  for (const s of sources) {
    out[s.id] = {
      id: s.id,
      short: SHORT[s.id] ?? `${acronym(s.publisher)} · ${s.title.length > 48 ? `${s.title.slice(0, 46)}…` : s.title}`,
      title: s.title,
      publisher: s.publisher,
      url: s.url,
      asOn: s.as_on,
      status: s.status,
    };
  }
  return out;
}
