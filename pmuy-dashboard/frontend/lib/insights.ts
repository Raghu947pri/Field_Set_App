// Insights are computed from the processed data at build time, so every
// number in them changes when the data does. Each insight is one of three
// kinds, never mixed: an observed fact (a published figure), a calculated
// indicator (arithmetic on published figures, method stated) or an
// interpretation (a reading of the data that the data alone cannot prove).
import type { Bundle, StateRecord } from "./types";
import { metricValue } from "./metrics";
import { officialPcc } from "./derive";
import { fmtCompact, fmtDate, fmtNum, fmtPct, fmtRs, fmtSigned } from "./format";

export type InsightKind = "observed" | "calculated" | "interpretation";

export interface Insight {
  id: string;
  kind: InsightKind;
  title: string;
  body: string;
  figures: { label: string; value: string; href?: string }[];
  sources: string[];
  method?: string;
  link?: { href: string; label: string };
}

/** Pearson correlation over pairs where both values exist. */
export function pearson(pairs: [number, number][]): number | null {
  const n = pairs.length;
  if (n < 3) return null;
  const mx = pairs.reduce((a, p) => a + p[0], 0) / n;
  const my = pairs.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

const MIN_BASE = 5e5; // 5 lakh connections on 1 April 2021: growth rates from smaller bases are not compared

export function buildInsights(b: Bundle): Insight[] {
  const S = b.states.states;
  const v = (s: StateRecord, id: string) => metricValue(s, id);
  const sorted = (id: string, dir: "high" | "low", filter: (s: StateRecord) => boolean = () => true) =>
    S.filter((s) => v(s, id) !== null && filter(s)).sort((a, c) => (dir === "high" ? v(c, id)! - v(a, id)! : v(a, id)! - v(c, id)!));
  const names = (xs: StateRecord[], id: string, f: (x: number) => string) => xs.map((s) => ({ label: s.name, value: f(v(s, id)!), href: `/states/${s.code}` }));
  const out: Insight[] = [];
  const kpi = Object.fromEntries(b.national.kpis.map((k) => [k.id, k]));

  // ---------------- Observed facts
  const pcc = b.refills.series.pmuy_pcc ?? [];
  if (pcc.length >= 2) {
    const first = pcc[0];
    const last = pcc[pcc.length - 1];
    out.push({
      id: "pcc-rise",
      kind: "observed",
      title: `Refills per PMUY connection rose from ${fmtNum(first.value, 2)} to ${fmtNum(last.value, 2)} a year`,
      body: `Between FY ${first.fiscal_year} and FY ${last.fiscal_year}, as stated by the Government. The figure is an average over all connections, including those that take no refill.`,
      figures: pcc.map((r) => ({ label: `FY ${r.fiscal_year}`, value: fmtNum(r.value, 2) })),
      sources: [first.source_id, last.source_id],
      link: { href: "/affordability#usage", label: "All statements and revisions" },
    });
  }
  const regimes = b.prices.subsidy_regimes;
  if (regimes.length >= 3) {
    const caps = regimes.map((r) => r.refill_cap_per_year);
    out.push({
      id: "cap-cut",
      kind: "observed",
      title: `The subsidised-refill cap fell from ${caps[caps.length - 3]} to ${caps[caps.length - 1]} a year in two years`,
      body: `The targeted subsidy stayed at ₹${regimes[regimes.length - 1].subsidy_rs_per_cylinder} per 14.2-kg cylinder while the number of refills it covers fell: ${regimes.slice(-3).map((r) => `${r.refill_cap_per_year} from ${fmtDate(r.effective_from)}`).join(", ")}.`,
      figures: regimes.map((r) => ({ label: fmtDate(r.effective_from), value: `₹${r.subsidy_rs_per_cylinder} × ${r.refill_cap_per_year}` })),
      sources: [...new Set(regimes.slice(-3).map((r) => r.source_id))],
      link: { href: "/affordability", label: "Subsidy regimes" },
    });
  }
  if (kpi.pmuy_connections) {
    const q1 = S.reduce((a, s) => a + (s.metrics.pmuy_connections_q1 ?? 0), 0);
    out.push({
      id: "on-hold",
      kind: "observed",
      title: `${fmtCompact(kpi.pmuy_connections.value)} PMUY connections, with new issues on hold`,
      body: `PPAC reports ${fmtNum(kpi.pmuy_connections.value)} connections as on ${fmtDate(kpi.pmuy_connections.as_on)}, ${fmtSigned(kpi.pmuy_connections.value - q1)} since 1 Jul 2026. PPAC's report states: “issuance new Connections has been put on hold since the West Asia Crisis began.”`,
      figures: [
        { label: "1 Jul 2026", value: fmtNum(q1) },
        { label: fmtDate(kpi.pmuy_connections.as_on), value: fmtNum(kpi.pmuy_connections.value) },
      ],
      sources: ["ppac_lpg_profile_q1_fy27", "ppac_lpg_profile_h1_fy27"],
      link: { href: "/", label: "Overview" },
    });
  }

  // ---------------- Calculated indicators
  const growth = sorted("pmuy_cagr_2021_2025_pct", "high", (s) => (s.metrics.pmuy_connections_2021_04 ?? 0) >= MIN_BASE);
  if (growth.length) {
    out.push({
      id: "growth",
      kind: "calculated",
      title: "Fastest growth in PMUY connections, 2021 to 2025",
      body: `Compound annual growth of the cumulative count from 1 April 2021 to 1 April 2025, among States/UTs that already had at least ${fmtCompact(MIN_BASE)} connections in 2021 (smaller bases produce very high rates).`,
      figures: names(growth.slice(0, 5), "pmuy_cagr_2021_2025_pct", (x) => fmtPct(x, 1)),
      sources: ["ls18_us3088_2025"],
      method: "((connections 1 Apr 2025 / connections 1 Apr 2021)^(1/4) − 1) × 100",
      link: { href: "/states", label: "Rankings" },
    });
  }
  const national26 = officialPcc(b, "2025-26");
  const low = sorted("pmuy_pcc_fy26", "low");
  if (low.length && national26 !== null) {
    const below = S.filter((s) => v(s, "pmuy_pcc_fy26") !== null && v(s, "pmuy_pcc_fy26")! < national26);
    const stock = (xs: StateRecord[]) => xs.reduce((a, s) => a + (s.metrics.pmuy_connections_2025_04 ?? 0), 0);
    out.push({
      id: "low-refill",
      kind: "calculated",
      title: `${below.length} States/UTs refill less often than the All-India average`,
      body: `In FY 2025-26, ${below.length} States/UTs were below the All-India ${fmtNum(national26, 2)} refills per connection; together they hold ${fmtPct((stock(below) / stock(S)) * 100)} of PMUY connections (1 April 2025). The lowest five:`,
      figures: names(low.slice(0, 5), "pmuy_pcc_fy26", (x) => fmtNum(x, 2)),
      sources: ["ls18_us3110_2026", "ls18_us3088_2025"],
      method: "Count of States/UTs with refills per connection below the national figure; their share of connections as on 01.04.2025",
      link: { href: "/map?metric=pmuy_pcc_fy26", label: "Map of refills per connection" },
    });
  }
  const declines = sorted("pmuy_pcc_change_fy25_fy26", "low").filter((s) => v(s, "pmuy_pcc_change_fy25_fy26")! < 0);
  // Describe the falls from the data: how many are small, and how many were in
  // States/UTs that refilled more often than All-India the year before.
  const SMALL_FALL = 0.2;
  const pccFy25 = officialPcc(b, "2024-25");
  const nSmall = declines.filter((s) => v(s, "pmuy_pcc_change_fy25_fy26")! > -SMALL_FALL).length;
  const nAbove = pccFy25 === null ? null : declines.filter((s) => (v(s, "pmuy_pcc_fy25") ?? -Infinity) > pccFy25).length;
  out.push({
    id: "declines",
    kind: "calculated",
    title: declines.length ? `Refills per connection fell in ${declines.length} States/UTs in FY 2025-26` : "No State/UT saw refills per connection fall in FY 2025-26",
    body: declines.length
      ? `Compared with FY 2024-25. ${nSmall} of the ${declines.length} falls are smaller than ${SMALL_FALL} refills a year` +
        (nAbove !== null && pccFy25 !== null ? `, and ${nAbove} of these States/UTs refilled more often than the All-India ${fmtNum(pccFy25, 2)} in FY 2024-25` : "") +
        `. The largest fall is in ${declines[0].name} (${fmtSigned(v(declines[0], "pmuy_pcc_change_fy25_fy26")!, 2)}).`
      : "Compared with FY 2024-25.",
    figures: names(declines, "pmuy_pcc_change_fy25_fy26", (x) => fmtSigned(x, 2)),
    sources: ["ls18_us3110_2026"],
    method: "refills per connection FY 2025-26 − FY 2024-25 (same Lok Sabha table)",
    link: { href: "/states#flags", label: "Flags on the rankings page" },
  });
  const zero = sorted("zero_refill_share_fy25_pct", "high");
  if (zero.length) {
    const z = S.reduce((a, s) => a + (s.metrics.zero_refill_fy25 ?? 0), 0);
    const d = S.reduce((a, s) => a + (s.metrics.pmuy_connections_2025_04 ?? 0), 0);
    out.push({
      id: "zero",
      kind: "calculated",
      title: `${fmtPct((z / d) * 100)} of PMUY connections took no refill in FY 2024-25`,
      body: `${fmtCompact(z)} connections across India. The share is far higher in some States/UTs:`,
      figures: names(zero.slice(0, 5), "zero_refill_share_fy25_pct", (x) => fmtPct(x)),
      sources: ["ls18_us3088_2025"],
      method: "consumers with no refill in FY 2024-25 / connections as on 01.04.2025 × 100",
      link: { href: "/map?metric=zero_refill_share_fy25_pct", label: "Map of no-refill share" },
    });
  }
  const pairs = (a: string, c: string) =>
    S.map((s) => [v(s, a), v(s, c)] as [number | null, number | null]).filter((p): p is [number, number] => p[0] !== null && p[1] !== null);
  const rUse = pearson(pairs("pmuy_pcc_fy26", "kg_per_active_customer_h1"));
  const rShare = pearson(pairs("pmuy_share_of_active_pct", "kg_per_active_customer_h1"));
  if (rUse !== null && rShare !== null) {
    out.push({
      id: "corr",
      kind: "calculated",
      title: "Where PMUY is a larger share of customers, less LPG is bought per customer",
      body: `Across the ${pairs("pmuy_share_of_active_pct", "kg_per_active_customer_h1").length} States/UTs, the PMUY share of active customers and domestic LPG sold per active customer move in opposite directions (r = ${fmtNum(rShare, 2)}). Refills per PMUY connection (from Parliament) and LPG sold per customer (from PPAC) move together (r = ${fmtNum(rUse, 2)}). The two measures come from different publications.`,
      figures: [
        { label: "PMUY share vs kg per customer", value: `r = ${fmtNum(rShare, 2)}` },
        { label: "PMUY refills vs kg per customer", value: `r = ${fmtNum(rUse, 2)}` },
      ],
      sources: ["ppac_lpg_profile_h1_fy27", "ls18_us3110_2026"],
      method: "Pearson correlation across States/UTs, unweighted; association only, not cause",
      link: { href: "/", label: "Scatter on the Overview" },
    });
  }
  const eff = b.prices.pmuy_effective_delhi;
  if (eff.length >= 2) {
    const fy25 = [...eff].reverse().find((e) => e.date <= "2025-04-01");
    const now = eff[eff.length - 1];
    const maxNow = (regimes[regimes.length - 1]?.subsidy_rs_per_cylinder ?? 0) * (regimes[regimes.length - 1]?.refill_cap_per_year ?? 0);
    const maxPrev = (regimes[regimes.length - 2]?.subsidy_rs_per_cylinder ?? 0) * (regimes[regimes.length - 2]?.refill_cap_per_year ?? 0);
    if (fy25) {
      out.push({
        id: "afford",
        kind: "calculated",
        title: `A subsidised refill in Delhi costs a PMUY household ${fmtRs(now.effective_price_rs - fy25.effective_price_rs)} more than in April 2025`,
        body: `Net price ${fmtRs(fy25.effective_price_rs)} on 1 April 2025 and ${fmtRs(now.effective_price_rs)} from ${fmtDate(now.date)} (${fmtPct(((now.effective_price_rs - fy25.effective_price_rs) / fy25.effective_price_rs) * 100, 1, true)}). The most subsidy a household can receive in a year fell from ${fmtRs(maxPrev)} to ${fmtRs(maxNow)}.`,
        figures: [
          { label: "Net price, 1 Apr 2025", value: fmtRs(fy25.effective_price_rs) },
          { label: `Net price, ${fmtDate(now.date)}`, value: fmtRs(now.effective_price_rs) },
          { label: "Annual subsidy ceiling", value: `${fmtRs(maxPrev)} → ${fmtRs(maxNow)}` },
        ],
        sources: ["iocl_prices_current", "pib_2154117", "mopng_page47"],
        method: "market price − targeted subsidy in force; ceiling = subsidy × refill cap",
        link: { href: "/affordability", label: "Affordability" },
      });
    }
  }
  const pmuyBudget = b.budget.filter((l) => l.series === "PMUY" && l.estimate_type === "Actual").sort((a, c) => a.fiscal_year.localeCompare(c.fiscal_year));
  if (pmuyBudget.length >= 2) {
    const last = pmuyBudget[pmuyBudget.length - 1];
    const prev = pmuyBudget[pmuyBudget.length - 2];
    out.push({
      id: "budget",
      kind: "observed",
      title: `Spending on the PMUY Budget line reached ₹${fmtNum(last.amount_rs_crore)} crore in FY ${last.fiscal_year}`,
      body: `Actual expenditure on the line printed as “LPG Connection to Poor Households”, up from ₹${fmtNum(prev.amount_rs_crore)} crore in FY ${prev.fiscal_year}. Actuals for later years are not yet published.`,
      figures: pmuyBudget.slice(-5).map((l) => ({ label: `FY ${l.fiscal_year}`, value: `₹${fmtNum(l.amount_rs_crore)} cr` })),
      sources: [last.source_id],
      link: { href: "/timeline#budget-heading", label: "Budget series" },
    });
  }

  // ---------------- Interpretations
  const g = kpi.pmuy_yoy_growth_pct?.value ?? null;
  const p25 = officialPcc(b, "2024-25");
  out.push({
    id: "i-usage",
    kind: "interpretation",
    title: "LPG use under PMUY now grows mainly through refills, not new connections",
    body: `${g !== null ? `Connections grew ${fmtPct(g, 1)} in the year to 1 April 2026 (the 25 lakh extension) and new issues are now on hold, ` : ""}while refills per connection rose ${p25 && national26 ? fmtPct(((national26 - p25) / p25) * 100, 1) : "further"} in FY 2025-26. This reading assumes the refill figures are comparable across years; the Government has revised several of them after publication.`,
    figures: [],
    sources: ["ls18_us3110_2026", "ppac_lpg_profile_h1_fy27"],
  });
  const lowRegions = low.slice(0, 8).reduce<Record<string, number>>((a, s) => ((a[s.region] = (a[s.region] ?? 0) + 1), a), {});
  const topRegion = Object.entries(lowRegions).sort((a, c) => c[1] - a[1])[0];
  if (topRegion) {
    out.push({
      id: "i-region",
      kind: "interpretation",
      title: `Low refilling clusters in the ${topRegion[0]} region`,
      body: `${topRegion[1]} of the 8 States/UTs with the fewest refills per connection are in the ${topRegion[0]} region (PPAC grouping). Distance to distributors, access to free biomass and incomes are plausible reasons; none is measured here.`,
      figures: [],
      sources: ["ls18_us3110_2026"],
    });
  }
  out.push({
    id: "i-cap",
    kind: "interpretation",
    title: "The 4-refill cap may push part of average consumption to the full price",
    body: national26 !== null ? `Average use was ${fmtNum(national26, 2)} refills in FY 2025-26, above the FY 2026-27 cap of 4. Whether households cut back or pay more will only show when FY 2026-27 consumption is published.` : "Not enough data.",
    figures: [],
    sources: ["mopng_page47", "ls18_us3110_2026"],
  });
  out.push({
    id: "i-district",
    kind: "interpretation",
    title: "District-level coverage gaps cannot be measured from public data",
    body: "No official district-wise count of PMUY connections or refills was found. The only district data, from the LPG safety-check campaign, shows how many households were checked, not how many use LPG; it is mapped for context only.",
    figures: [],
    sources: ["pmuy_bsc_district"],
  });
  return out;
}
