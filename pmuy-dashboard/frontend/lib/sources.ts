import type { Source } from "./types";
import { fmtDate } from "./format";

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
  mopng_page46: "MoPNG · PMUY scheme page",
  mopng_page47: "MoPNG · PMUY subsidy & usage page",
};

/** Rule-based short labels for the large families of sources (Parliament, PIB, Budget). */
function ruleLabel(s: Source): string | null {
  let m = /^ls(\d+)_us(\d+)_/.exec(s.id);
  if (m) return `Lok Sabha · US ${m[2]} (${fmtDate(s.published_on)})`;
  m = /^ub_(\d{4})_(\d{2})_(sbe|stat7)$/.exec(s.id);
  if (m) return `Union Budget ${m[1]}-${m[2]} · ${m[3] === "sbe" ? "MoPNG demand" : "Statement 7"}`;
  if (s.id.startsWith("pib_doc_")) {
    const when = /\(([A-Z][a-z]{2} \d{4})\)/.exec(s.title)?.[1];
    return `PIB backgrounder${when ? ` · ${when}` : ""}`;
  }
  m = /^pib_(\d+)$/.exec(s.id);
  if (m) return `PIB ${m[1]}${s.published_on ? ` · ${fmtDate(s.published_on)}` : ""}`;
  m = /^mopng_ar_(\d{4})_(\d{2})$/.exec(s.id);
  if (m) return `MoPNG · Annual Report ${m[1]}-${m[2]}`;
  return null;
}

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
      short: SHORT[s.id] ?? ruleLabel(s) ?? `${acronym(s.publisher)} · ${s.title.length > 48 ? `${s.title.slice(0, 46)}…` : s.title}`,
      title: s.title,
      publisher: s.publisher,
      url: s.url,
      asOn: s.as_on,
      status: s.status,
    };
  }
  return out;
}
