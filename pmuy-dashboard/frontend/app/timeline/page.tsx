import type { Metadata } from "next";
import Link from "next/link";
import { getBundle } from "@/lib/data";
import { sourceIndex } from "@/lib/sources";
import { seriesPoints, fyLabel } from "@/lib/derive";
import { fyFacts, FY_RANGE } from "@/lib/history";
import { PageHeader, KindBadge, Sources } from "@/components/ui/primitives";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { BarsChart } from "@/components/charts/BarsChart";
import { TimelineExplorer } from "@/components/pages/TimelineExplorer";
import { YearCompare } from "@/components/pages/YearCompare";

export const metadata: Metadata = { title: "Timeline" };

export default async function TimelinePage() {
  const b = await getBundle();
  const src = sourceIndex(b.sources);
  const facts = fyFacts(b);
  const fact = (id: string) => facts.find((f) => f.id === id);

  const pmuy = seriesPoints(b.national.series.pmuy_beneficiaries, "stock");
  const active = seriesPoints(b.national.series.active_domestic_customers, "stock");
  const coverage = seriesPoints(b.national.series.lpg_coverage_estimated, "stock");
  const pcc = b.refills.series.pmuy_pcc ?? [];

  const released = { pib: fact("released_pib"), ls: fact("released_ls") };
  const releasedYears = FY_RANGE.filter((fy) => released.pib?.values[fy] || released.ls?.values[fy] || fy === "2020-21");
  const refillsTotal = fact("refills_total");
  const budgetYears = FY_RANGE;
  const budgetSeries = (["BE", "RE", "Actual"] as const).map((t, i) => {
    const f = fact(`budget_pmuy_${t.toLowerCase()}`);
    return {
      id: t,
      name: t === "BE" ? "Budget Estimate" : t === "RE" ? "Revised Estimate" : "Actual",
      slot: i,
      values: Object.fromEntries(budgetYears.map((fy) => [fy, f?.values[fy]?.value ?? null])),
      notes: f?.gaps,
    };
  });
  const budgetSources = [...new Set(b.budget.filter((l) => l.series === "PMUY").map((l) => l.source_id))];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="History · 2016 to 2026"
        title="How PMUY grew, and what changed along the way"
        lede={
          <>
            Launch in May 2016, the 8 crore target in 2019, Ujjwala 2.0 from August 2021, the targeted subsidy from May 2022 and the
            2026 supply crisis. Events come from official releases; series come from PPAC, Parliament answers and the Union Budget.
            Jump to the <Link className="link" href="#compare-years">two-year comparison</Link>.
          </>
        }
      />

      <TimelineExplorer events={b.timeline} sources={src} />

      <section aria-labelledby="conn-heading" className="flex flex-col gap-3">
        <h2 id="conn-heading" className="text-base font-semibold">Connections</h2>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <SeriesChart
            title="PMUY beneficiaries, cumulative, as on 1 April (lakh)"
            subtitle="PPAC Table 1, with the latest mid-year reading. Vertical rules: 8 crore target met (Sep 2019), Ujjwala 2.0 launched (Aug 2021), 75 lakh more connections approved (Sep 2023)."
            badges={<><KindBadge kind="observed" /><Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} /></>}
            filename="timeline-pmuy-beneficiaries"
            ariaLabel="PMUY beneficiaries in lakh, as on 1 April, 2017 to 2026"
            unitLabel="lakh"
            decimals={1}
            events={[
              { date: "2019-09-07", label: "8 crore met" },
              { date: "2021-08-10", label: "Ujjwala 2.0" },
              { date: "2023-09-13", label: "+75 lakh" },
            ]}
            series={[{ id: "pmuy", name: "PMUY beneficiaries", slot: 0, points: pmuy.map((p) => ({ x: p.x, y: p.y, label: p.label, flag: p.flag })) }]}
            provenance={["Source: PPAC LPG Profile H1 FY 2026-27, Table 1", "Unit: lakh, as on 1 April; last point as on 01.10.2026"]}
          />
          <BarsChart
            title="PMUY connections released in each fiscal year (lakh)"
            subtitle="FY 2016-17 to 2019-20 as stated by PIB; FY 2021-22 to 2024-25 summed from State figures given to Parliament. No figure for FY 2020-21 was found."
            badges={<><KindBadge kind="observed" /><KindBadge kind="calculated" /><Sources ids={["pib_1654934", "ls18_us1869_2025"]} index={src} /></>}
            filename="timeline-connections-released"
            ariaLabel="PMUY connections released per fiscal year, in lakh"
            unitLabel="lakh"
            decimals={1}
            categories={releasedYears.map((fy) => ({ key: fy, label: fyLabel(fy) }))}
            series={[
              { id: "pib", name: "National figure (PIB)", slot: 0, values: Object.fromEntries(releasedYears.map((fy) => [fy, released.pib?.values[fy]?.value ?? null])) },
              { id: "ls", name: "Sum of State figures (Lok Sabha)", slot: 1, values: Object.fromEntries(releasedYears.map((fy) => [fy, released.ls?.values[fy]?.value ?? null])) },
            ]}
            footer="The two sources do not overlap in years. A fall to almost nothing in FY 2024-25 follows the completion of the 75 lakh expansion in July 2024."
            provenance={["PMUY connections released per fiscal year (lakh)", "FY 2016-17..2019-20: PIB release 1654934 (16.09.2020); FY 2021-22..2024-25: sum of Lok Sabha US 1869 (11.12.2025) Annexure-A"]}
          />
        </div>
      </section>

      <section aria-labelledby="use-heading" className="flex flex-col gap-3">
        <h2 id="use-heading" className="text-base font-semibold">Refills</h2>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <SeriesChart
            title="Refills per PMUY connection per year, FY 2019-20 to FY 2025-26"
            subtitle="14.2-kg refill equivalents per connection, as stated by the Government (latest full-year figure for each year)."
            badges={<><KindBadge kind="observed" /><Sources ids={[...new Set(pcc.map((r) => r.source_id))].slice(-2)} index={src} /></>}
            filename="timeline-refills-per-connection"
            ariaLabel="Refills per PMUY connection per year"
            unitLabel="refills / year"
            decimals={2}
            xMode="category"
            showSymbols
            series={[{ id: "pcc", name: "Refills per connection", slot: 0, points: pcc.map((r) => ({ x: fyLabel(r.fiscal_year ?? ""), y: r.value, label: fyLabel(r.fiscal_year ?? ""), flag: r.notes ?? null })) }]}
            footer={<>Revisions and part-year statements are on <Link className="link" href="/affordability#usage">Affordability &amp; usage</Link>.</>}
            provenance={["Refills per PMUY connection per year (national)", "One value per fiscal year: the latest full-year figure published (PIB, MoPNG, Lok Sabha)"]}
          />
          <BarsChart
            title="Refills taken by PMUY households in the year (crore)"
            subtitle="Total refills, where a full-year total was published. Years without a published total are left out rather than estimated."
            badges={<><KindBadge kind="observed" /><Sources ids={[...new Set(Object.values(refillsTotal?.values ?? {}).map((v) => v.sourceId))]} index={src} /></>}
            filename="timeline-refills-total"
            ariaLabel="Refills taken by PMUY households per fiscal year, crore"
            unitLabel="crore refills"
            decimals={2}
            labels
            categories={Object.keys(refillsTotal?.values ?? {}).sort().map((fy) => ({ key: fy, label: fyLabel(fy) }))}
            series={[{ id: "total", name: "Refills", slot: 0, values: Object.fromEntries(Object.entries(refillsTotal?.values ?? {}).map(([fy, v]) => [fy, v.value])) }]}
            provenance={["Refills taken by PMUY households per fiscal year (crore)", "Sources: PIB releases (see table)"]}
          />
        </div>
      </section>

      <section aria-labelledby="budget-heading" className="flex flex-col gap-3">
        <h2 id="budget-heading" className="text-base font-semibold">Budget</h2>
        <BarsChart
          title="Union Budget, “LPG Connection to Poor Households”, FY 2016-17 to FY 2026-27 (₹ crore)"
          subtitle="Budget Estimate, Revised Estimate and Actual for this item under the LPG Subsidy heading of the MoPNG demand. The Budget describes it as support for new LPG connections to BPL households but never uses the name Ujjwala; reading it as the PMUY line is this dashboard's identification. Each amount was checked against the cited page."
          badges={<><KindBadge kind="observed" /><Sources ids={budgetSources.slice(-2)} index={src} /></>}
          filename="timeline-budget-pmuy"
          ariaLabel="Union Budget line LPG Connection to Poor Households by fiscal year: Budget Estimate, Revised Estimate and Actual, Rs crore"
          unitLabel="₹ crore"
          prefix="₹"
          decimals={2}
          height={320}
          categories={budgetYears.map((fy) => ({ key: fy, label: fyLabel(fy) }))}
          series={budgetSeries}
          footer="The large amounts in FY 2020-21 (free PMGKY refills) and from FY 2022-23 (first year of the targeted subsidy, put at ₹6,100 crore in PIB 1910518) coincide with those programmes, but the Budget prints a single line with no split. The FY 2021-22 Budget Estimate is printed as nil and the FY 2023-24 one as ₹0.01 crore, a token amount too small to show. Actuals for FY 2025-26 onward are not yet published."
          provenance={["Union Budget, Expenditure Budget: Notes on Demands for Grants (MoPNG), item 'LPG Connection to Poor Households'", "Unit: Rs crore; BE = Budget Estimate, RE = Revised Estimate; values as printed in the latest document that shows each"]}
        />
      </section>

      <section aria-labelledby="mkt-heading" className="flex flex-col gap-3">
        <h2 id="mkt-heading" className="text-base font-semibold">The wider LPG market</h2>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <SeriesChart
            title="Active domestic LPG customers, all schemes, as on 1 April (lakh)"
            subtitle="Every PSU OMC domestic customer, PMUY or not. The mid-2026 dip is in the official table."
            badges={<><KindBadge kind="observed" /><Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} /></>}
            filename="timeline-active-customers"
            ariaLabel="Active domestic LPG customers in lakh, 2015 to 2026"
            unitLabel="lakh"
            series={[{ id: "active", name: "Active domestic customers", slot: 0, points: active.map((p) => ({ x: p.x, y: p.y, label: p.label, flag: p.flag })) }]}
            provenance={["Source: PPAC LPG Profile H1 FY 2026-27, Table 1", "Unit: lakh customers, as on 1 April; last point as on 01.10.2026"]}
          />
          <SeriesChart
            title="LPG coverage of households, PPAC estimate, as on 1 April (%)"
            subtitle="An official estimate that relates active connections to an estimated number of households; not a survey count."
            badges={<><KindBadge kind="official-estimate" /><Sources ids={["ppac_lpg_profile_h1_fy27"]} index={src} /></>}
            filename="timeline-lpg-coverage"
            ariaLabel="Estimated LPG coverage of households, percent"
            unitLabel="%"
            decimals={1}
            suffix="%"
            series={[{ id: "cov", name: "Estimated LPG coverage", slot: 0, points: coverage.map((p) => ({ x: p.x, y: p.y, label: p.label, flag: p.flag })) }]}
            provenance={["Source: PPAC LPG Profile H1 FY 2026-27, Table 1", "Unit: % of households (PPAC estimate)"]}
          />
        </div>
      </section>

      <YearCompare facts={facts} years={FY_RANGE} sources={src} />
    </div>
  );
}
