import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getBundle } from "@/lib/data";
import { sourceIndex } from "@/lib/sources";
import { kpiMap, regionRows, seriesPoints, nationalValue, fyLabel } from "@/lib/derive";
import { fmtCompact, fmtDate, fmtDateDots, fmtNum, fmtPct, fmtRs, fmtSigned } from "@/lib/format";
import { PageHeader, Card, Callout, Quote, Sources, KindBadge, EmptyState } from "@/components/ui/primitives";
import { KpiTile } from "@/components/ui/KpiTile";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { ScatterStates } from "@/components/charts/ScatterStates";
import { RegionTable } from "@/components/pages/RegionTable";
import { TrendLine } from "@/components/charts/TrendLine";

export default async function OverviewPage() {
  const b = await getBundle();
  const src = sourceIndex(b.sources);
  const k = kpiMap(b);
  const h1 = b.national.headlines.h1 ?? {};
  const q1 = b.national.headlines.q1 ?? {};
  const pmuy = k.pmuy_connections;
  const pmuyQ1 = b.states.states.reduce((s, x) => s + (x.metrics.pmuy_connections_q1 ?? 0), 0);
  const pcc = k.pmuy_pcc;
  const refills = k.pmuy_refills_total;
  const subsidy = k.pmuy_targeted_subsidy;
  const effPrice = k.pmuy_effective_price_delhi;

  const pmuySeries = seriesPoints(b.national.series.pmuy_beneficiaries, "stock");
  const nationalKg = nationalValue(b, "kg_per_active_customer_h1");
  const pccSeries = b.refills.series.pmuy_pcc ?? [];
  const pccSources = [...new Set(pccSeries.map((r) => r.source_id))];
  const zeroShare = nationalValue(b, "zero_refill_share_fy25_pct");
  const regimes = b.prices.subsidy_regimes;
  const regimeNow = subsidy ? regimes.find((r) => r.effective_from === subsidy.as_on) : undefined;
  const regimePrev = regimeNow ? regimes[regimes.indexOf(regimeNow) - 1] : undefined;
  const delhiNow = k.delhi_price_14kg;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={`National overview · latest State data as on ${fmtDateDots(pmuy?.as_on)}`}
        title="Pradhan Mantri Ujjwala Yojana: the national picture"
        lede={
          <>
            PMUY gives deposit-free LPG connections to adult women in poor households. This page keeps three things apart that are
            often merged: <strong className="text-ink">connections issued</strong> (a cumulative count),{" "}
            <strong className="text-ink">active customers</strong> (accounts in use), and <strong className="text-ink">consumption</strong>{" "}
            (LPG actually bought). A connection is not evidence of regular LPG use.
          </>
        }
      >
        <Link href="/map" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-accent-ink hover:opacity-90">
          Open the map <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </PageHeader>

      {h1.new_connections_on_hold_note && (
        <Callout tone="warning" title="New PMUY connections are on hold">
          <Quote>{h1.new_connections_on_hold_note.quote}</Quote>
          <p className="mt-2 flex flex-wrap items-center gap-2">
            {h1.sales_degrowth_note && <span>{h1.sales_degrowth_note.quote}</span>}
            <Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} asOn="2026-10-01" />
          </p>
        </Callout>
      )}

      <section aria-labelledby="kpi-heading" className="flex flex-col gap-3">
        <h2 id="kpi-heading" className="sr-only">Key indicators</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {pmuy && (
            <KpiTile
              hero
              className="md:col-span-2 xl:row-span-2"
              label="PMUY connections issued (cumulative)"
              value={fmtCompact(pmuy.value)}
              full={`${fmtNum(pmuy.value)} connections`}
              kind={pmuy.kind}
              period={`As on ${fmtDate(pmuy.as_on)} · since 1 May 2016`}
              source={src[pmuy.source_id]}
              sourceAsOn={pmuy.as_on}
              delta={{
                text: fmtSigned(pmuy.value - pmuyQ1),
                context: `vs 1 Jul 2026 (${fmtNum(pmuyQ1)}, PPAC Q1 report). New issues are on hold; PPAC does not explain the net reduction.`,
              }}
              extra={
                <div className="mt-2">
                  <p className="mb-1 text-xs text-ink-2">PMUY beneficiaries as on 1 April each year (lakh), PPAC Table 1</p>
                  <TrendLine
                    unit="lakh"
                    ariaLabel={pmuySeries.length ? `PMUY beneficiaries: ${fmtNum(pmuySeries[0].y, 1)} lakh on ${pmuySeries[0].label}, ${fmtNum(pmuySeries[pmuySeries.length - 1].y, 1)} lakh on ${pmuySeries[pmuySeries.length - 1].label}` : "PMUY beneficiaries"}
                    points={pmuySeries.map((p) => ({ label: p.label, value: p.y as number }))}
                  />
                </div>
              }
              note={<>Covers Ujjwala 1.0, Ujjwala 2.0 and later extensions. It counts connections ever released (net of records PPAC no longer reports), <strong>not households using LPG today</strong>.</>}
            />
          )}
          {k.pmuy_connections_portal && (
            <KpiTile
              label="Connections released (PMUY portal counter)"
              value={fmtCompact(k.pmuy_connections_portal.value)}
              full={fmtNum(k.pmuy_connections_portal.value)}
              kind="observed"
              period={`As on ${fmtDate(k.pmuy_connections_portal.as_on)}`}
              source={src.pmuy_portal_home}
              sourceAsOn={k.pmuy_connections_portal.as_on}
              note="The portal counter and PPAC differ by about 0.03% because of cut-off dates and record clean-up; both are shown rather than reconciled."
            />
          )}
          {k.active_domestic_customers && (
            <KpiTile
              label="Active domestic LPG customers (all schemes)"
              value={fmtCompact(k.active_domestic_customers.value)}
              full={`${fmtNum(k.active_domestic_customers.value)} customers`}
              kind="observed"
              period={`As on ${fmtDate(k.active_domestic_customers.as_on)} · PSU OMCs`}
              source={src[k.active_domestic_customers.source_id]}
              sourceAsOn={k.active_domestic_customers.as_on}
              note={k.active_domestic_customers.note}
            />
          )}
          {k.pmuy_share_of_active_pct && (
            <KpiTile
              label="PMUY share of active domestic customers"
              value={fmtPct(k.pmuy_share_of_active_pct.value)}
              kind="calculated"
              period={`As on ${fmtDate(k.pmuy_share_of_active_pct.as_on)}`}
              formula={k.pmuy_share_of_active_pct.formula}
              source={src[k.pmuy_share_of_active_pct.source_id]}
              note="An upper bound on the PMUY share of active accounts: PPAC does not say how many PMUY connections are themselves still active."
            />
          )}
          {k.lpg_access_saturation_pct && (
            <KpiTile
              label="LPG access saturation (PPAC estimate)"
              value={`~${fmtPct(k.lpg_access_saturation_pct.value)}`}
              kind="official-estimate"
              period={`As on ${fmtDate(k.lpg_access_saturation_pct.as_on)}${q1.lpg_access_saturation_pct ? ` · ${fmtPct(q1.lpg_access_saturation_pct.value)} on 1 Jul 2026` : ""}`}
              source={src[k.lpg_access_saturation_pct.source_id]}
              note={h1.lpg_access_saturation_pct?.quote}
            />
          )}
          {k.distributors_total && (
            <KpiTile
              label="LPG distributors (PSU OMCs)"
              value={fmtNum(k.distributors_total.value)}
              kind="observed"
              period={`As on ${fmtDate(k.distributors_total.as_on)}`}
              source={src[k.distributors_total.source_id]}
              note="Distribution points of IOCL, BPCL and HPCL, split into Sheheri (urban), Rurban, Gramin (rural) and Durgam (remote) categories."
            />
          )}
          {k.pmuy_yoy_growth_pct && (
            <KpiTile
              label="Growth in PMUY base, 1 Apr 2025 → 1 Apr 2026"
              value={fmtPct(k.pmuy_yoy_growth_pct.value, 2, true)}
              kind="calculated"
              period="Year to 1 Apr 2026"
              formula={k.pmuy_yoy_growth_pct.formula}
              source={src[k.pmuy_yoy_growth_pct.source_id]}
            />
          )}
          {k.delhi_price_14kg && (
            <KpiTile
              label="14.2-kg domestic cylinder, Delhi (retail)"
              value={fmtRs(k.delhi_price_14kg.value)}
              kind="observed"
              period={`Effective price shown on ${fmtDate(k.delhi_price_14kg.as_on)}`}
              source={src[k.delhi_price_14kg.source_id]}
              note="Market (non-subsidised) price including GST. What a PMUY household pays depends on the targeted subsidy in force — see Affordability."
            />
          )}
          {k.pmuy_extension_2025 && (
            <KpiTile
              label="Released under the Sept 2025 extension (25 lakh)"
              value={fmtCompact(k.pmuy_extension_2025.value)}
              full={fmtNum(k.pmuy_extension_2025.value)}
              kind="observed"
              period={`As on ${fmtDate(k.pmuy_extension_2025.as_on)}`}
              source={src[k.pmuy_extension_2025.source_id]}
              note={k.pmuy_extension_2025.note}
            />
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {pcc ? (
            <KpiTile
              label="Refills per PMUY connection in a year"
              value={fmtNum(pcc.value, 2)}
              unit="14.2-kg refills"
              kind="observed"
              period={`${pcc.period} · stated ${fmtDate(pcc.published_on)}`}
              source={src[pcc.source_id]}
              delta={pcc.previous ? { text: fmtSigned(pcc.value - pcc.previous.value, 2), context: `vs ${pcc.previous.period} (${fmtNum(pcc.previous.value, 2)})` } : null}
              note={<>{pcc.note} An average over all PMUY connections, including those that took no refill{zeroShare !== null ? ` (${fmtPct(zeroShare)} in FY 2024-25)` : ""}.</>}
            />
          ) : (
            <MissingTile label="Average refills per PMUY beneficiary" why="Refill frequency (per-capita consumption) is published only in Parliament answers and press releases; none has been ingested and verified yet." />
          )}
          {refills ? (
            <KpiTile
              label="Refills taken by PMUY households in a year"
              value={fmtNum(refills.value, 2)}
              unit="crore refills"
              kind="observed"
              period={`${refills.period} · latest full-year total published`}
              source={src[refills.source_id]}
              note={<>{refills.note ? `${refills.note} ` : ""}No later full-year total has been published; refills per connection (left) is the series the Government reports each year.</>}
            />
          ) : (
            <MissingTile label="Total refills by PMUY beneficiaries" why="No verified official total of PMUY refills is loaded." />
          )}
          {subsidy ? (
            <KpiTile
              label="Targeted subsidy per refill for PMUY households"
              value={fmtRs(subsidy.value)}
              unit="per 14.2-kg cylinder"
              kind="observed"
              period={`From ${fmtDate(subsidy.as_on)} · up to ${regimeNow?.refill_cap_per_year ?? "?"} refills a year`}
              source={src[subsidy.source_id]}
              delta={
                regimeNow && regimePrev && regimePrev.refill_cap_per_year !== regimeNow.refill_cap_per_year
                  ? { text: `Cap ${regimePrev.refill_cap_per_year} → ${regimeNow.refill_cap_per_year} refills`, context: `a year, from ${fmtDate(regimeNow.effective_from)}` }
                  : null
              }
              note={<>Credited to the beneficiary&rsquo;s bank account after a refill at market price; pro-rated for 5-kg cylinders. {regimeNow?.notes}</>}
            />
          ) : (
            <MissingTile label="Targeted subsidy per refill" why="The subsidy regime table is empty until a Cabinet decision or press release is transcribed and verified." />
          )}
          {effPrice ? (
            <KpiTile
              label="Net price of a refill for a PMUY household, Delhi"
              value={fmtRs(effPrice.value)}
              unit="per 14.2-kg cylinder"
              kind="calculated"
              period={`Prices effective ${fmtDate(effPrice.as_on)}`}
              formula={`${effPrice.formula}: ${fmtRs(delhiNow?.value)} − ${fmtRs(subsidy?.value)} = ${fmtRs(effPrice.value)}`}
              source={src[effPrice.source_id]}
              note={<>{effPrice.note} Matches the prices the Government states for PMUY households on the same dates (validation check <span className="mono">cross.pmuy_effective_price</span>).</>}
            />
          ) : (
            <MissingTile label="Effective price for a PMUY household" why="Needs a documented subsidy amount in force on the price date; not computed without one." />
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SeriesChart
          title="PMUY beneficiaries, cumulative, as on 1 April (lakh)"
          subtitle="PPAC Table 1, plus the latest mid-year reading. A flat or falling line means few new connections and record clean-up, not that households stopped using LPG."
          badges={<><KindBadge kind="observed" /><Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} /></>}
          filename="pmuy-beneficiaries-national"
          ariaLabel="PMUY beneficiaries in lakh, 2017 to 2026"
          unitLabel="lakh"
          decimals={1}
          series={[{ id: "pmuy", name: "PMUY beneficiaries", slot: 0, points: pmuySeries.map((p) => ({ x: p.x, y: p.y, label: p.label, flag: p.flag })) }]}
          provenance={["Source: PPAC, LPG Profile H1 FY 2026-27, Table 1 (LPG marketing at a glance)", "Unit: lakh connections, as on 1 April; last point as on 01.10.2026"]}
        />
        <SeriesChart
          title="Refills per PMUY connection per year (14.2-kg equivalents), FY 2019-20 to FY 2025-26"
          subtitle="All-India per-connection consumption as stated by the Government. Usage, not ownership: the line can rise while the number of connections stays flat."
          badges={<><KindBadge kind="observed" /><Sources ids={pccSources.slice(-2)} index={src} /></>}
          filename="pmuy-refills-per-connection-national"
          ariaLabel={pccSeries.length ? `Refills per PMUY connection per year: ${fmtNum(pccSeries[0].value, 2)} in ${fyLabel(pccSeries[0].fiscal_year ?? "")}, ${fmtNum(pccSeries[pccSeries.length - 1].value, 2)} in ${fyLabel(pccSeries[pccSeries.length - 1].fiscal_year ?? "")}` : "Refills per PMUY connection"}
          unitLabel="refills / year"
          decimals={2}
          xMode="category"
          showSymbols
          series={[{
            id: "pcc",
            name: "Refills per PMUY connection",
            slot: 0,
            points: pccSeries.map((r) => ({ x: fyLabel(r.fiscal_year ?? ""), y: r.value, label: fyLabel(r.fiscal_year ?? ""), flag: r.notes ?? null })),
          }]}
          footer={<>One value per year: the latest full-year figure published. Earlier part-year and pro-rated statements are kept as revisions on <Link className="link" href="/affordability#usage">Affordability &amp; usage</Link>.</>}
          provenance={["Source: PIB releases, MoPNG and Lok Sabha answers (one source per year, listed in the table)", "Unit: 14.2-kg refill equivalents per PMUY connection per fiscal year"]}
        />
      </div>

      <Card
        title="Connections, accounts and consumption are different measurements"
        subtitle="What each official figure can and cannot tell you about PMUY households."
      >
        <dl className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Concept
            n="1"
            term="Connection ownership"
            value={pmuy ? `${fmtCompact(pmuy.value)} connections` : "—"}
            what="Connections released under PMUY since 2016 (cumulative)."
            not="Whether the household still uses LPG, or how often it refills."
          />
          <Concept
            n="2"
            term="Active accounts"
            value={k.active_domestic_customers ? `${fmtCompact(k.active_domestic_customers.value)} customers` : "—"}
            what="Domestic LPG accounts the OMCs count as active (all customers)."
            not="A PMUY-only count; PPAC does not publish active PMUY accounts."
          />
          <Concept
            n="3"
            term="Consumption"
            value={nationalKg ? `${fmtNum(nationalKg, 1)} kg per active customer, Apr–Sep 2026` : "—"}
            what="Domestic LPG sold by PSU OMCs per active customer (calculated)."
            not="PMUY households specifically: sales are not split by scheme."
          />
          <Concept
            n="4"
            term="Refill frequency"
            value={pcc ? `${fmtNum(pcc.value, 2)} refills per connection, ${pcc.period}` : "Not yet verified"}
            what={`Average 14.2-kg refills a year per PMUY connection; ${zeroShare !== null ? `${fmtPct(zeroShare)} of connections took none in FY 2024-25` : "some take none"}.`}
            not="Subsidy paid: the subsidy reaches the bank account only after a refill is bought at market price, and refills beyond the annual cap earn none."
          />
        </dl>
        <p className="mt-4 text-xs text-ink-2">
          Details and the price/subsidy series are on <Link className="link" href="/affordability">Affordability &amp; usage</Link>.
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <ScatterStates
            title="PMUY share of customers vs LPG bought per active customer, by State/UT"
            subtitle="x: PMUY connections as % of active domestic customers (01.10.2026). y: domestic LPG sold per active customer, Apr–Sep 2026 (kg). Both calculated from PPAC tables."
            badges={<><KindBadge kind="calculated" /><Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} /></>}
            footer="Consumption covers every domestic customer, so this shows association across States, not PMUY households' own usage. Click a point to open the State profile."
            filename="pmuy-share-vs-consumption"
            xLabel="PMUY share of active customers"
            yLabel="Kg per active customer, Apr–Sep 2026"
            xUnit="%"
            yUnit="kg"
            labelCodes={["UP", "BR", "WB", "MH", "KA", "TN", "DL", "AS", "JH", "OD", "KL"]}
            rows={b.states.states.map((s) => ({
              code: s.code,
              name: s.name,
              region: s.region,
              x: s.calculated.pmuy_share_of_active_pct ?? null,
              y: s.calculated.kg_per_active_customer_h1 ?? null,
            }))}
            provenance={["Source: PPAC LPG Profile H1 FY 2026-27, Tables 4, 6 and 12", "x = pmuy_connections / active_domestic_customers x 100; y = domestic_sales_tmt_h1 x 1e6 / active_domestic_customers"]}
          />
        </div>
        <div className="xl:col-span-2">
          <RegionTable rows={regionRows(b)} sources={<Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} asOn="2026-10-01" />} />
        </div>
      </div>
    </div>
  );
}

function MissingTile({ label, why }: { label: string; why: string }) {
  return (
    <article className="flex flex-col gap-2 rounded-[10px] border border-dashed border-line-strong bg-surface-2 p-4">
      <h3 className="text-[0.8125rem] font-medium text-ink-2">{label}</h3>
      <p className="text-lg font-semibold text-ink-3">Not available</p>
      <p className="text-xs leading-relaxed text-ink-2">{why} No figure is shown rather than an unverified one.</p>
      <Link href="/sources#gaps" className="link mt-auto text-xs">Known data gaps</Link>
    </article>
  );
}

function Concept({ n, term, value, what, not }: { n: string; term: string; value: string; what: string; not: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface-2 p-3">
      <dt className="flex items-center gap-2 text-sm font-semibold">
        <span className="mono flex size-5 items-center justify-center rounded bg-surface-3 text-[0.6875rem] text-ink-2">{n}</span>
        {term}
      </dt>
      <dd className="flex flex-col gap-1 text-xs leading-relaxed text-ink-2">
        <span className="text-sm font-medium text-ink">{value}</span>
        <span><span className="font-medium text-ink">Measures:</span> {what}</span>
        <span><span className="font-medium text-ink">Does not show:</span> {not}</span>
      </dd>
    </div>
  );
}
