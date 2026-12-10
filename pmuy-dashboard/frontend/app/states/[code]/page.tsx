import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Columns3, Map as MapIcon } from "lucide-react";
import { getBundle } from "@/lib/data";
import { buildMetrics, metricValue, type Metric } from "@/lib/metrics";
import { nationalValue, officialPcc, fyLabel } from "@/lib/derive";
import { rank, quantileBreaks } from "@/lib/ranking";
import { sourceIndex } from "@/lib/sources";
import { fmtCompact, fmtDate, fmtNum, fmtPct, fmtSigned, fmtValue } from "@/lib/format";
import { DISTRIBUTOR_CATEGORIES } from "@/lib/palette";
import type { Bundle, StateRecord } from "@/lib/types";
import { PageHeader, Card, Callout, Sources, KindBadge } from "@/components/ui/primitives";
import { KpiTile } from "@/components/ui/KpiTile";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { BarsChart } from "@/components/charts/BarsChart";
import { CompositionBar } from "@/components/charts/CompositionBar";
import { StateDistricts } from "@/components/pages/StateDistricts";
import { YearTable, IndicatorTable, type YearRow, type IndicatorRow } from "@/components/pages/ProfileTables";

export const dynamicParams = false;

export async function generateStaticParams() {
  const b = await getBundle();
  return b.states.states.map((s) => ({ code: s.code }));
}

export async function generateMetadata({ params }: PageProps<"/states/[code]">): Promise<Metadata> {
  const { code } = await params;
  const b = await getBundle();
  const s = b.states.states.find((x) => x.code === code);
  return { title: s ? `${s.name} — State profile` : "State profile" };
}

const LS_SOURCES = ["ls18_us3110_2026", "ls18_us1869_2025", "ls18_us3088_2025"];
const FYS = ["2020-21", "2021-22", "2022-23", "2023-24", "2024-25", "2025-26"];

/** Stock as on 1 April after the fiscal year: "2024-25" -> "2025-04-01". */
const yearEnd = (fy: string) => `${Number(fy.slice(0, 4)) + 1}-04-01`;

function sumRefill(states: StateRecord[], metric: string, key: string): number | null {
  let n = 0;
  let total = 0;
  for (const s of states) {
    const v = s.refills[metric]?.[key];
    if (v === null || v === undefined) continue;
    total += v;
    n++;
  }
  return n ? total : null;
}

function rankOf(b: Bundle, m: Metric, code: string) {
  const r = rank(b.states.states.map((s) => ({ code: s.code, value: metricValue(s, m.id) })), m.direction);
  const mine = r.find((x) => x.code === code);
  return { rank: mine?.rank ?? null, of: mine?.of ?? 0 };
}

function rankText(m: Metric, r: { rank: number | null; of: number }) {
  if (r.rank === null) return null;
  return m.direction === "neutral" ? `Position ${r.rank} of ${r.of}` : `#${r.rank} of ${r.of}`;
}

export default async function StateProfile({ params }: PageProps<"/states/[code]">) {
  const { code } = await params;
  const b = await getBundle();
  const s = b.states.states.find((x) => x.code === code);
  if (!s) notFound();
  const src = sourceIndex(b.sources);
  const metrics = buildMetrics(b.indicators);
  const M = (id: string) => metrics.get(id)!;
  const v = (id: string) => metricValue(s, id);
  // All-India: the published or derived national value; for counts, the sum over States/UTs.
  const india = (id: string) => {
    const n = nationalValue(b, id);
    if (n !== null || !metrics.get(id)?.extensive) return n;
    const xs = b.states.states.map((x) => metricValue(x, id)).filter((x): x is number => x !== null);
    return xs.length ? xs.reduce((a, c) => a + c, 0) : null;
  };

  // ---- Year-by-year (Lok Sabha annexures)
  const pcc = s.refills.pcc ?? {};
  const zero = s.refills.zero_refill_beneficiaries ?? {};
  const released = s.refills.connections_released ?? {};
  const stock = s.refills.pmuy_connections_as_on ?? {};
  const years: YearRow[] = FYS.map((fy) => {
    const stockEnd = stock[yearEnd(fy)] ?? null;
    const z = zero[fy] ?? null;
    const zi = sumRefill(b.states.states, "zero_refill_beneficiaries", fy);
    const si = sumRefill(b.states.states, "pmuy_connections_as_on", yearEnd(fy));
    return {
      fy,
      released: released[fy] ?? null,
      stockEnd,
      pcc: pcc[fy] ?? null,
      pccIndia: officialPcc(b, fy),
      zero: z,
      zeroShare: z !== null && stockEnd ? (z / stockEnd) * 100 : null,
      zeroShareIndia: zi !== null && si ? (zi / si) * 100 : null,
    };
  }).filter((r) => r.released !== null || r.stockEnd !== null || r.pcc !== null || r.zero !== null);

  const pccRows = years.filter((r) => r.pcc !== null);
  const zeroRows = years.filter((r) => r.zeroShare !== null);

  // ---- Connection history: Lok Sabha (as on dates) + PPAC quarterly reports
  const history = [
    ...Object.entries(stock).map(([d, val]) => ({ x: d, y: val, flag: "Lok Sabha US 3088 (18.12.2025), Annexure-A" })),
    ...(s.metrics.pmuy_connections_q1 != null ? [{ x: "2026-07-01", y: s.metrics.pmuy_connections_q1, flag: "PPAC LPG Profile Q1 FY 2026-27" }] : []),
    ...(s.metrics.pmuy_connections != null ? [{ x: "2026-10-01", y: s.metrics.pmuy_connections, flag: "PPAC LPG Profile H1 FY 2026-27" }] : []),
  ].sort((a, b2) => a.x.localeCompare(b2.x));

  // ---- KPI ranks
  const kpis = [
    "pmuy_pcc_fy26", "zero_refill_share_fy25_pct", "pmuy_share_of_active_pct", "kg_per_active_customer_h1",
    "customers_per_distributor", "rural_distributor_share_pct", "waiting_list_per_lakh_customers", "pmuy_cagr_2021_2025_pct",
  ].filter((id) => metrics.has(id));
  const ranks = Object.fromEntries(kpis.map((id) => [id, rankOf(b, M(id), s.code)]));
  const pmuyShare = v("pmuy_national_share_pct");
  const pmuyRank = rankOf(b, M("pmuy_connections"), s.code);

  // ---- All indicators table
  const indicatorRows: IndicatorRow[] = [...metrics.values()]
    .filter((m) => m.id !== "pmuy_connections_q1")
    .map((m) => {
      const r = rankOf(b, m, s.code);
      return {
        id: m.id, label: m.label, unit: m.unit, kind: m.kind, direction: m.direction, period: m.period,
        value: v(m.id), india: india(m.id), rank: r.rank, of: r.of, formula: m.formula,
      };
    })
    .filter((r) => r.value !== null || r.india !== null);

  // ---- Districts (breaks across all districts in India)
  const allRates = b.districts.districts.map((d) => d.hose_replacement_rate_pct).filter((x): x is number => x !== null);
  const breaks = quantileBreaks(allRates, 5);
  const districts = b.districts.districts.filter((d) => d.state_code === s.code);
  const unmatched = b.districts.crosswalk.filter((c) => c.state_code === s.code && (c.match_method === "blocked" || c.match_method === "unmatched"));

  const parts = DISTRIBUTOR_CATEGORIES.map((c) => ({ key: c.key, label: c.label, value: s.metrics[c.key] ?? 0 }));
  const pcc26 = v("pmuy_pcc_fy26");
  const pcc25 = v("pmuy_pcc_fy25");
  const pccDelta = v("pmuy_pcc_change_fy25_fy26");
  const zeroShare = v("zero_refill_share_fy25_pct");

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="-mb-3 text-xs text-ink-2">
        <Link href="/states" className="link inline-flex items-center gap-1">
          <ArrowLeft size={13} aria-hidden="true" /> State performance
        </Link>
      </nav>
      <PageHeader
        eyebrow={`State profile · ${s.kind === "UT" ? "Union Territory" : "State"} · ${s.region} region (PPAC)`}
        title={s.name}
        lede={
          <>
            PMUY connections, how often they are refilled and the LPG network that serves them. Connection counts and refill figures
            come from different official releases, so each figure carries its own date. District rows cover the LPG safety-check
            campaign only: no official district-level PMUY connection or refill data was found.
          </>
        }
      >
        <Link href={`/compare?s=${s.code}`} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line px-3 text-sm hover:bg-surface-2">
          <Columns3 size={15} aria-hidden="true" /> Compare
        </Link>
        <Link href={`/map?state=${s.code}`} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-accent-ink hover:opacity-90">
          <MapIcon size={15} aria-hidden="true" /> On the map
        </Link>
      </PageHeader>

      <section aria-labelledby="state-kpis" className="flex flex-col gap-3">
        <h2 id="state-kpis" className="sr-only">Key indicators for {s.name}</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <KpiTile
            label="PMUY connections (cumulative)"
            value={fmtCompact(v("pmuy_connections"))}
            full={`${fmtNum(v("pmuy_connections"))} connections`}
            kind="observed"
            period="As on 1 Oct 2026"
            source={src.ppac_lpg_profile_h1_fy27}
            delta={{ text: fmtPct(pmuyShare), context: `of all PMUY connections in India · ${rankText(M("pmuy_connections"), pmuyRank)}` }}
            note="Connections released since 2016, net of records no longer reported. Not a count of households using LPG."
          />
          {metrics.has("pmuy_pcc_fy26") && (
            <KpiTile
              label="Refills per PMUY connection in a year"
              value={fmtNum(pcc26, 2)}
              unit="14.2-kg refills"
              kind="observed"
              period="FY 2025-26"
              source={src.ls18_us3110_2026}
              delta={
                pcc26 !== null
                  ? { text: `${rankText(M("pmuy_pcc_fy26"), ranks.pmuy_pcc_fy26) ?? ""}`, context: `higher is better · ${fmtSigned(pccDelta, 2)} vs FY 2024-25 (${fmtNum(pcc25, 2)}) · All-India ${fmtNum(india("pmuy_pcc_fy26"), 2)}` }
                  : null
              }
              note="Per-connection consumption reported in Parliament. Averages over every PMUY connection, including those that took no refill."
            />
          )}
          {metrics.has("zero_refill_share_fy25_pct") && (
            <KpiTile
              label="PMUY connections that took no refill"
              value={fmtPct(zeroShare)}
              kind="calculated"
              period="FY 2024-25"
              formula={M("zero_refill_share_fy25_pct").formula}
              source={src.ls18_us3088_2025}
              delta={
                zeroShare !== null
                  ? { text: rankText(M("zero_refill_share_fy25_pct"), ranks.zero_refill_share_fy25_pct) ?? "", context: `lower is better · ${fmtNum(v("zero_refill_fy25"))} connections · All-India ${fmtPct(india("zero_refill_share_fy25_pct"))}` }
                  : null
              }
              note="Numerator: consumers with no refill in the year (Annexure-C). Denominator: connections as on 1 April 2025 (Annexure-A)."
            />
          )}
          <KpiTile
            label="PMUY share of active LPG customers"
            value={fmtPct(v("pmuy_share_of_active_pct"))}
            kind="calculated"
            period="As on 1 Oct 2026"
            formula={M("pmuy_share_of_active_pct").formula}
            source={src.ppac_lpg_profile_h1_fy27}
            delta={{ text: rankText(M("pmuy_share_of_active_pct"), ranks.pmuy_share_of_active_pct) ?? "", context: `high to low · All-India ${fmtPct(india("pmuy_share_of_active_pct"))}` }}
            note="An upper bound: the denominator counts active accounts, but PPAC does not say how many PMUY connections are active."
          />
          <KpiTile
            label="LPG bought per active customer, all schemes"
            value={fmtValue(v("kg_per_active_customer_h1"), "kg")}
            kind="calculated"
            period="Apr–Sep 2026"
            formula={M("kg_per_active_customer_h1").formula}
            source={src.ppac_lpg_profile_h1_fy27}
            delta={{ text: rankText(M("kg_per_active_customer_h1"), ranks.kg_per_active_customer_h1) ?? "", context: `higher is better · All-India ${fmtValue(india("kg_per_active_customer_h1"), "kg")}` }}
            note="Domestic sales by PSU OMCs over six months, divided by every active domestic customer (PMUY or not)."
          />
          <KpiTile
            label="Active customers per LPG distributor"
            value={fmtNum(v("customers_per_distributor"))}
            kind="calculated"
            period="As on 1 Oct 2026"
            formula={M("customers_per_distributor").formula}
            source={src.ppac_lpg_profile_h1_fy27}
            delta={{ text: rankText(M("customers_per_distributor"), ranks.customers_per_distributor) ?? "", context: `lower is better · All-India ${fmtNum(india("customers_per_distributor"))}` }}
          />
          <KpiTile
            label="Rural and remote distributors"
            value={fmtPct(v("rural_distributor_share_pct"))}
            kind="calculated"
            period="As on 1 Oct 2026"
            formula={M("rural_distributor_share_pct").formula}
            source={src.ppac_lpg_profile_h1_fy27}
            delta={{ text: rankText(M("rural_distributor_share_pct"), ranks.rural_distributor_share_pct) ?? "", context: `higher is better · All-India ${fmtPct(india("rural_distributor_share_pct"))}` }}
            note="Gramin (rural) and Durgam (remote) distributors as a share of all PSU OMC distributors in the State/UT."
          />
          {metrics.has("pmuy_cagr_2021_2025_pct") && (
            <KpiTile
              label="Annual growth in PMUY connections"
              value={fmtPct(v("pmuy_cagr_2021_2025_pct"), 2)}
              kind="calculated"
              period="1 Apr 2021 → 1 Apr 2025 (CAGR)"
              formula={M("pmuy_cagr_2021_2025_pct").formula}
              source={src.ls18_us3088_2025}
              delta={{ text: rankText(M("pmuy_cagr_2021_2025_pct"), ranks.pmuy_cagr_2021_2025_pct) ?? "", context: `high to low · All-India ${fmtPct(india("pmuy_cagr_2021_2025_pct"), 2)}` }}
              note="Growth of the cumulative count over the Ujjwala 2.0 period. Fast growth can reflect a low starting base."
            />
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SeriesChart
          title={`Refills per PMUY connection per year: ${s.name} and All-India`}
          subtitle="14.2-kg refill equivalents per connection, by fiscal year. State figures from Lok Sabha annexures; All-India as stated by the Government."
          badges={<><KindBadge kind="observed" /><Sources ids={["ls18_us3110_2026", "ls18_us1869_2025"]} index={src} /></>}
          filename={`pmuy-${s.code.toLowerCase()}-refills-per-connection`}
          ariaLabel={`Refills per PMUY connection, ${s.name} and All-India, by fiscal year`}
          unitLabel="refills / year"
          decimals={2}
          xMode="category"
          showSymbols
          zeroBased
          series={[
            { id: "state", name: s.name, slot: 0, points: pccRows.map((r) => ({ x: fyLabel(r.fy), y: r.pcc, label: fyLabel(r.fy) })) },
            { id: "india", name: "All-India", slot: 0, reference: true, points: pccRows.map((r) => ({ x: fyLabel(r.fy), y: r.pccIndia, label: fyLabel(r.fy) })) },
          ]}
          footer="For FY 2025-26 the connection-weighted mean of State figures (4.80) is above the All-India figure given in the same answer (4.71); the answer does not explain the difference. Earlier years agree to within 0.01."
          provenance={[`${s.name}: refills per PMUY connection`, "Sources: Lok Sabha US 3110 (06.08.2026) Annexure-A; US 1869 (11.12.2025) Annexure-B"]}
        />
        <SeriesChart
          title={`Share of PMUY connections with no refill in the year: ${s.name} and All-India (%)`}
          subtitle="No-refill consumers in the fiscal year divided by connections as on 1 April after it. All-India is the sum over States/UTs."
          badges={<><KindBadge kind="calculated" /><Sources ids={["ls18_us3088_2025"]} index={src} /></>}
          filename={`pmuy-${s.code.toLowerCase()}-no-refill-share`}
          ariaLabel={`Share of PMUY connections with no refill, ${s.name} and All-India, by fiscal year`}
          unitLabel="%"
          decimals={1}
          suffix="%"
          xMode="category"
          showSymbols
          series={[
            { id: "state", name: s.name, slot: 0, points: zeroRows.map((r) => ({ x: fyLabel(r.fy), y: r.zeroShare !== null ? Math.round(r.zeroShare * 10) / 10 : null, label: fyLabel(r.fy), flag: r.fy === "2020-21" ? "Year of free PMGKY refills (April–September 2020)" : null })) },
            { id: "india", name: "All-India", slot: 0, reference: true, points: zeroRows.map((r) => ({ x: fyLabel(r.fy), y: r.zeroShareIndia !== null ? Math.round(r.zeroShareIndia * 10) / 10 : null, label: fyLabel(r.fy) })) },
          ]}
          footer="FY 2020-21 is low because PMUY households received free refills under PMGKY. A connection with no refill may be dormant, shared, or used with refills bought elsewhere; the data cannot tell which."
          provenance={[`${s.name}: share of PMUY connections with no refill`, "Source: Lok Sabha US 3088 (18.12.2025), Annexures A and C", "Formula: zero_refill_beneficiaries(FY) / pmuy_connections_as_on(1 April after FY) x 100"]}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SeriesChart
          title={`PMUY connections in ${s.name}, cumulative`}
          subtitle="As on 1 April 2021–2025 and 1 Sep 2025 (Lok Sabha), then 1 Jul and 1 Oct 2026 (PPAC). The table names the source of each point."
          badges={<><KindBadge kind="observed" /><Sources ids={["ls18_us3088_2025", "ppac_lpg_profile_h1_fy27"]} index={src} /></>}
          filename={`pmuy-${s.code.toLowerCase()}-connections`}
          ariaLabel={`PMUY connections in ${s.name} over time`}
          unitLabel="connections"
          showSymbols
          series={[{ id: "conn", name: "PMUY connections", slot: 0, points: history.map((h) => ({ x: h.x, y: h.y, label: fmtDate(h.x), flag: h.flag })) }]}
          provenance={[`${s.name}: PMUY connections (cumulative)`, "Sources: Lok Sabha US 3088 (18.12.2025) Annexure-A; PPAC LPG Profile Q1 and H1 FY 2026-27"]}
        />
        <BarsChart
          title={`PMUY connections released in ${s.name}, by fiscal year`}
          subtitle="New connections in the year. Few were released in FY 2024-25: the 75 lakh additional connections approved in September 2023 had all been released by July 2024 (PIB)."
          badges={<><KindBadge kind="observed" /><Sources ids={["ls18_us1869_2025"]} index={src} /></>}
          filename={`pmuy-${s.code.toLowerCase()}-released`}
          ariaLabel={`PMUY connections released in ${s.name} by fiscal year`}
          unitLabel="connections"
          labels
          categories={years.filter((r) => r.released !== null).map((r) => ({ key: r.fy, label: fyLabel(r.fy) }))}
          series={[{ id: "released", name: "Connections released", slot: 0, values: Object.fromEntries(years.map((r) => [r.fy, r.released])) }]}
          provenance={[`${s.name}: PMUY connections released`, "Source: Lok Sabha US 1869 (11.12.2025), Annexure-A"]}
        />
      </div>

      <Card
        title="Year by year"
        subtitle="Every Lok Sabha figure for this State/UT in one table, with the All-India value beside it."
        footer={<Sources ids={LS_SOURCES} index={src} />}
      >
        <YearTable rows={years} stateName={s.name} code={s.code} />
      </Card>

      <Card
        title="LPG distribution network"
        subtitle="PSU OMC distributors by category, as on 1 Oct 2026. Categories run from urban (Sheheri) to remote (Durgam)."
        actions={<Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} />}
      >
        <div className="flex flex-col gap-4">
          <CompositionBar parts={parts} unit="distributors" caption={`Distributors in ${s.name} by category`} />
          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <Stat term="Distributors" value={fmtNum(v("distributors_total"))} />
            <Stat term="Active domestic customers" value={fmtCompact(v("active_domestic_customers"))} />
            <Stat term="PMUY connections per distributor" value={fmtNum(v("pmuy_per_distributor"))} />
            <Stat term="LPG waiting list" value={v("waiting_list") === null ? "Not published" : fmtNum(v("waiting_list"))} />
          </dl>
        </div>
      </Card>

      <Card
        id="districts"
        title={`Districts of ${s.name}`}
        subtitle={`LPG safety-check campaign, ${b.districts.period}: households checked and rubber hoses replaced, for all domestic LPG consumers (published on the PMUY portal). The only official district-level LPG data found; it says nothing about PMUY connections or refills.`}
        actions={<Sources ids={[b.districts.source_id]} index={src} />}
      >
        <StateDistricts
          stateCode={s.code}
          stateName={s.name}
          districts={districts}
          breaks={breaks}
          range={{ min: Math.min(...allRates), max: Math.max(...allRates) }}
          unmatched={unmatched}
          period={b.districts.period}
        />
      </Card>

      <Card
        title="Every State-level indicator"
        subtitle="Value, All-India value and rank among the States/UTs with data. # is a rank where a better direction exists (1 = best); pos. is the position from high to low for indicators with no better direction. Follow a name for its definition."
      >
        <IndicatorTable rows={indicatorRows} stateName={s.name} code={s.code} />
      </Card>

      <Callout title="Not available for this State/UT">
        State-wise targeted subsidy payments, the number of active PMUY accounts and any district-level count of PMUY connections or
        refills have not been published in a form found by this project. They are listed with the other <Link className="link" href="/sources#gaps">known data gaps</Link>.
      </Callout>
    </div>
  );
}

function Stat({ term, value }: { term: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-3 py-2">
      <dt className="text-xs text-ink-2">{term}</dt>
      <dd className="num mt-0.5 font-semibold">{value}</dd>
    </div>
  );
}
