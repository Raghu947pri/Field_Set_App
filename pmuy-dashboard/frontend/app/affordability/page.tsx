import type { Metadata } from "next";
import Link from "next/link";
import { getBundle } from "@/lib/data";
import { sourceIndex } from "@/lib/sources";
import { kpiMap, fyLabel } from "@/lib/derive";
import { fmtDate, fmtNum, fmtPct, fmtRs } from "@/lib/format";
import { METRO_ORDER } from "@/lib/palette";
import type { RefillRow } from "@/lib/types";
import { PageHeader, Card, Callout, KindBadge, Sources } from "@/components/ui/primitives";
import { KpiTile } from "@/components/ui/KpiTile";
import { SeriesChart } from "@/components/charts/SeriesChart";
import { BarsChart } from "@/components/charts/BarsChart";
import { PriceExplorer } from "@/components/pages/PriceExplorer";
import { RegimeTable, RevisionTable, FactTable, type FactRow, type StatementRow } from "@/components/pages/AffordabilityTables";
import { FY_RANGE } from "@/lib/history";

export const metadata: Metadata = { title: "Affordability & usage" };

const MARKET_METRICS: Record<string, string> = {
  lpg_cost_to_supply_rs: "Cost of supplying a 14.2-kg cylinder",
  lpg_market_determined_price_rs: "Market-determined (cost-based) price of a 14.2-kg cylinder",
  lpg_implicit_subsidy_rs: "Under-recovery per cylinder borne by the PSU OMCs",
  lpg_under_recovery_cumulative_rs_crore: "Cumulative under-recovery on domestic LPG",
  omc_compensation_rs_crore: "Compensation approved for PSU OMCs",
};
const USAGE_METRICS: Record<string, string> = {
  pmuy_refill_uptake_pct: "PMUY households that took at least one refill",
  pmuy_never_refilled_pct: "PMUY consumers with no refill since installation",
  pmuy_consumption_growth_pct: "Growth in PMUY LPG consumption",
  pmuy_refills_per_day_lakh: "Refills delivered to PMUY households per day",
  pmuy_refills_cumulative_crore: "Refills delivered to PMUY households since launch",
  pmuy_connections_terminated_lakh: "PMUY connections terminated (de-duplication and other reasons)",
  pmuy_inactive_connections_terminated: "Inactive PMUY connections terminated under the January 2025 SOP",
};

function facts(rows: RefillRow[], labels: Record<string, string>): FactRow[] {
  return rows
    .filter((r) => labels[r.metric] && r.value !== null)
    .map((r, i) => ({
      id: `${r.metric}-${i}`,
      label: labels[r.metric],
      period: r.period ?? (r.as_on ? fmtDate(r.as_on) : ""),
      value: r.value!,
      unit: r.unit ?? "",
      sourceId: r.source_id,
      quote: r.quote ?? null,
      note: r.notes ?? null,
    }));
}

export default async function AffordabilityPage() {
  const b = await getBundle();
  const src = sourceIndex(b.sources);
  const k = kpiMap(b);
  const today = b.meta.generated_at.slice(0, 10);
  const regimes = b.prices.subsidy_regimes;
  const current = regimes[regimes.length - 1];
  const prev = regimes[regimes.length - 2];
  const pcc = k.pmuy_pcc;

  // Latest metro prices and the PMUY net price in each.
  const latest = METRO_ORDER.map((city) => {
    const r = b.prices.revisions.filter((x) => x.city === city).sort((a, c) => c.effective_date.localeCompare(a.effective_date))[0];
    return { city, price: r?.price_rs ?? null, date: r?.effective_date ?? null, source: r?.source_id ?? null };
  });

  // Effective PMUY price (Delhi): step series from the targeted-subsidy start, extended to today.
  const eff = b.prices.pmuy_effective_delhi;
  const effPoints = (key: "market_price_rs" | "effective_price_rs") => {
    const pts = eff.map((e) => ({ x: e.date, y: e[key], label: fmtDate(e.date), flag: key === "effective_price_rs" ? `subsidy ₹${e.subsidy_rs}, cap ${e.refill_cap_per_year} refills/year` : null }));
    const last = pts[pts.length - 1];
    if (last && last.x < today) pts.push({ ...last, x: today, label: `${fmtDate(today)} (unchanged)`, flag: null });
    return pts;
  };
  const statements = facts(b.refills.national.filter((r) => r.metric === "pmuy_effective_price_delhi_rs"), {
    pmuy_effective_price_delhi_rs: "Price paid by a PMUY household in Delhi, as stated",
  });

  // Maximum annual targeted subsidy per household, by regime (calculated).
  const regimeCats = regimes.map((r) => ({
    key: r.effective_from,
    label: `${fmtDate(r.effective_from).replace(/^\d+ /, "")}${r.effective_to ? `–${fmtDate(r.effective_to).replace(/^\d+ /, "")}` : " →"}`,
  }));
  const maxSubsidy = Object.fromEntries(regimes.map((r) => [r.effective_from, (r.subsidy_rs_per_cylinder ?? 0) * (r.refill_cap_per_year ?? 0)]));

  // Budget lines (Actuals) for LPG subsidy.
  const budgetSeries = [
    { id: "DBT_LPG", name: "DBT for LPG (PAHAL)" },
    { id: "PMUY", name: "PMUY (“LPG Connection to Poor Households”)" },
    { id: "OTHER_LPG_SUBSIDY_INCL_NE", name: "Other LPG subsidy (incl. North-East)" },
    { id: "ONE_TIME_GRANT_OMC_LPG_UNDER_RECOVERY", name: "One-time grant to OMCs" },
  ].map((s, slot) => ({
    ...s,
    slot,
    values: Object.fromEntries(
      b.budget.filter((l) => l.series === s.id && l.estimate_type === "Actual").map((l) => [l.fiscal_year, l.amount_rs_crore]),
    ),
  }));
  const budgetYears = FY_RANGE.filter((fy) => budgetSeries.some((s) => s.values[fy] != null));

  // Usage: every statement of refills per connection, canonical ones marked.
  const canon = new Set((b.refills.series.pmuy_pcc ?? []).map((r) => `${r.fiscal_year}|${r.source_id}|${r.period}`));
  const pccStatements: StatementRow[] = b.refills.national
    .filter((r) => r.metric === "pmuy_pcc")
    .map((r) => ({ ...r, canonical: canon.has(`${r.fiscal_year}|${r.source_id}|${r.period}`) }));

  // No-refill connections, sum of State figures by FY (calculated).
  const zeroByFy: Record<string, number> = {};
  for (const r of b.refills.state) {
    if (r.metric !== "zero_refill_beneficiaries" || !r.fiscal_year || r.value === null) continue;
    zeroByFy[r.fiscal_year] = (zeroByFy[r.fiscal_year] ?? 0) + r.value;
  }
  const zeroYears = Object.keys(zeroByFy).sort();
  const pmuyConn = k.pmuy_connections;
  const latestBudget = b.budget.filter((l) => l.series === "PMUY" && l.estimate_type === "Actual").sort((a, c) => a.fiscal_year.localeCompare(c.fiscal_year)).pop();
  const zeroShare = b.states.states.reduce((a, s) => a + (s.metrics.zero_refill_fy25 ?? 0), 0) / b.states.states.reduce((a, s) => a + (s.metrics.pmuy_connections_2025_04 ?? 0), 0) * 100;
  const uptake = b.refills.national.filter((r) => r.metric === "pmuy_refill_uptake_pct").sort((a, c) => (a.fiscal_year ?? a.period ?? "").localeCompare(c.fiscal_year ?? c.period ?? "")).pop();

  const capNow = current?.refill_cap_per_year ?? null;
  const beyond = pcc && capNow !== null ? pcc.value - capNow : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Affordability, subsidy and usage"
        title="What a refill costs a PMUY household, and how often they buy one"
        lede="Four things are kept apart here: owning a connection, using it (refills), being eligible for the targeted subsidy, and the subsidy actually paid. Prices are the official Indane retail prices; the PMUY price is the market price minus the subsidy in force, checked against the Government's own statements."
      />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {k.delhi_price_14kg && (
          <KpiTile label="Market price, 14.2-kg cylinder, Delhi" value={fmtRs(k.delhi_price_14kg.value)} kind="observed" period={`Effective ${fmtDate(k.delhi_price_14kg.as_on)}`} source={src[k.delhi_price_14kg.source_id]} note="Paid at purchase by every domestic customer, PMUY or not." />
        )}
        {k.pmuy_effective_price_delhi && (
          <KpiTile label="Net price for a PMUY household, Delhi" value={fmtRs(k.pmuy_effective_price_delhi.value)} kind="calculated" period={`Effective ${fmtDate(k.pmuy_effective_price_delhi.as_on)} · within the annual cap`} formula={k.pmuy_effective_price_delhi.formula} source={src[k.pmuy_effective_price_delhi.source_id]} note="The subsidy is credited after purchase, so the household first pays the full market price." />
        )}
        {current && (
          <KpiTile
            label="Targeted subsidy, and refills it covers"
            value={fmtRs(current.subsidy_rs_per_cylinder)}
            unit={`× up to ${current.refill_cap_per_year} refills a year`}
            kind="observed"
            period={`From ${fmtDate(current.effective_from)}`}
            source={src[current.source_id]}
            delta={prev ? { text: `${prev.refill_cap_per_year} → ${current.refill_cap_per_year} refills`, context: `covered a year, compared with ${fyLabel(`${prev.effective_from.slice(0, 4)}-${String((Number(prev.effective_from.slice(0, 4)) + 1) % 100).padStart(2, "0")}`)}` } : null}
            note={current.notes}
          />
        )}
        {current && (
          <KpiTile
            label="Most subsidy a PMUY household can receive in a year"
            value={fmtRs(maxSubsidy[current.effective_from])}
            kind="calculated"
            period={`Regime from ${fmtDate(current.effective_from)}`}
            formula={`subsidy per cylinder × refill cap = ₹${current.subsidy_rs_per_cylinder} × ${current.refill_cap_per_year}`}
            source={src[current.source_id]}
            delta={prev ? { text: fmtRs(maxSubsidy[prev.effective_from]), context: `under the previous regime (₹${prev.subsidy_rs_per_cylinder} × ${prev.refill_cap_per_year})` } : null}
          />
        )}
      </div>

      {beyond !== null && beyond > 0 && current && (
        <Callout tone="warning" title="The FY 2026-27 refill cap is below average use in FY 2025-26">
          <p>
            <KindBadge kind="calculated" /> PMUY connections averaged <strong>{fmtNum(pcc!.value, 2)}</strong> refills in {pcc!.period}; the cap
            from {fmtDate(current.effective_from)} is <strong>{current.refill_cap_per_year}</strong> subsidised refills a year, so a
            household refilling at the average rate would buy about <strong>{fmtNum(beyond, 2)}</strong> refills a year at the full
            market price ({k.delhi_price_14kg ? fmtRs(k.delhi_price_14kg.value) : "market price"} in Delhi).
          </p>
          <p className="mt-1.5">
            <KindBadge kind="interpretation" /> Households above the average are the ones most affected; whether the lower cap reduces
            refills will only show in FY 2026-27 consumption data, which has not been published.
          </p>
        </Callout>
      )}

      <PriceExplorer revisions={b.prices.revisions} sources={src} today={today} />

      <div className="flex flex-col gap-4">
        <div>
          <SeriesChart
            title="Delhi: market price and the net price for a PMUY household (₹ per 14.2-kg cylinder)"
            subtitle="Net price = market price − targeted subsidy in force, at each price or subsidy change since the targeted subsidy began (21 May 2022)."
            badges={<><KindBadge kind="calculated" /><Sources ids={["iocl_indane_14kg_history", "pib_1943288", "pib_2154117", "mopng_page47"]} index={src} /></>}
            filename="pmuy-net-price-delhi"
            ariaLabel="Delhi market price and PMUY net price per cylinder since May 2022"
            unitLabel="₹"
            prefix="₹"
            step
            zeroBased
            height={300}
            series={[
              { id: "market", name: "Market price", slot: 0, points: effPoints("market_price_rs") },
              { id: "pmuy", name: "PMUY net price", slot: 1, points: effPoints("effective_price_rs") },
            ]}
            footer="Validation check cross.pmuy_effective_price confirms that this calculation reproduces every price the Government has stated for PMUY households (table below)."
            provenance={["Delhi market price (IOCL) and PMUY net price (calculated)", "PMUY net price = market price - targeted subsidy in force on the date"]}
          />
        </div>
        <div>
          <Card title="Prices the Government has stated for PMUY households" subtitle="Used to check the calculation, not to draw it.">
            <FactTable rows={statements} sources={src} caption="Official statements of the PMUY price in Delhi" csvName="pmuy-price-statements" />
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="xl:col-span-2">
          <BarsChart
            title="Most targeted subsidy a household can receive in a year, by regime (₹)"
            subtitle="Subsidy per cylinder × refills a year covered, under each regime. The amount received depends on how many refills the household buys."
            badges={<><KindBadge kind="calculated" /><Sources ids={[...new Set(regimes.map((r) => r.source_id))].slice(-2)} index={src} /></>}
            filename="pmuy-max-annual-subsidy"
            ariaLabel="Maximum annual targeted subsidy per PMUY household by regime"
            unitLabel="₹ per year"
            prefix="₹"
            labels
            categories={regimeCats}
            series={[{ id: "max", name: "Maximum per year", slot: 0, values: maxSubsidy }]}
            provenance={["Maximum annual targeted subsidy per PMUY household", "= subsidy per 14.2-kg cylinder x refill cap per year, for each regime"]}
          />
        </div>
        <div className="xl:col-span-3">
          <Card title="Targeted subsidy regimes" subtitle="Each row is quoted from the decision or scheme page that set it." className="h-full">
            <RegimeTable regimes={regimes} sources={src} />
          </Card>
        </div>
      </div>

      <Card title="Net price in each metro" subtitle={`Latest Indane prices with the ₹${current?.subsidy_rs_per_cylinder ?? "—"} targeted subsidy deducted. Prices elsewhere differ with freight and local taxes and are not published centrally.`}>
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Metro prices">
          <table className="w-full min-w-[32rem] text-sm">
            <caption className="sr-only">Market and PMUY net price per 14.2-kg cylinder in the four metros</caption>
            <thead className="text-xs text-ink-2">
              <tr className="border-b border-line">
                <th scope="col" className="px-2 py-2 text-start font-medium">City</th>
                <th scope="col" className="px-2 py-2 text-end font-medium">Market price</th>
                <th scope="col" className="px-2 py-2 text-end font-medium">Targeted subsidy</th>
                <th scope="col" className="px-2 py-2 text-end font-medium">PMUY net price <KindBadge kind="calculated" /></th>
                <th scope="col" className="px-2 py-2 text-start font-medium">Price effective</th>
              </tr>
            </thead>
            <tbody>
              {latest.map((r) => (
                <tr key={r.city} className="border-b border-line last:border-0">
                  <th scope="row" className="px-2 py-2 text-start font-medium">{r.city}</th>
                  <td className="num px-2 py-2 text-end">{fmtRs(r.price, r.price !== null && r.price % 1 ? 1 : 0)}</td>
                  <td className="num px-2 py-2 text-end">−{fmtRs(current?.subsidy_rs_per_cylinder)}</td>
                  <td className="num px-2 py-2 text-end font-semibold">{r.price !== null && current?.subsidy_rs_per_cylinder != null ? fmtRs(r.price - current.subsidy_rs_per_cylinder, r.price % 1 ? 1 : 0) : "—"}</td>
                  <td className="mono px-2 py-2 text-xs text-ink-2">{fmtDate(r.date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <section aria-labelledby="cost-heading" className="flex flex-col gap-3">
        <h2 id="cost-heading" className="text-base font-semibold">Cost of supply and who bears it</h2>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Cost, market price and under-recovery: official statements" subtitle="In 2026 the retail price was held below the cost-based price. The PSU OMCs bear the difference as under-recovery; the Government has approved compensation for some years.">
            <FactTable rows={facts(b.refills.national, MARKET_METRICS)} sources={src} caption="Official statements on the cost of domestic LPG" csvName="lpg-cost-statements" />
          </Card>
          <BarsChart
            title="Union Budget: actual spending on LPG subsidy lines (₹ crore)"
            subtitle="Actuals by line of the MoPNG demand. The one-time grants compensate OMCs for under-recoveries and are printed outside the LPG Subsidy total."
            badges={<><KindBadge kind="observed" /><Sources ids={["ub_2026_27_sbe", "ub_2025_26_sbe"]} index={src} /></>}
            filename="budget-lpg-subsidy-actuals"
            ariaLabel="Actual Union Budget spending on LPG subsidy lines by fiscal year"
            unitLabel="₹ crore"
            prefix="₹"
            decimals={2}
            height={320}
            categories={budgetYears.map((fy) => ({ key: fy, label: fyLabel(fy) }))}
            series={budgetSeries}
            footer="Actuals are published two years later, so FY 2024-25 is the latest year. State-wise or household-level payments of the targeted subsidy are not published."
            provenance={["Union Budget, Expenditure Budget: Notes on Demands for Grants (MoPNG), Actuals", "Unit: Rs crore"]}
          />
        </div>
      </section>

      <section id="usage" aria-labelledby="usage-heading" className="flex scroll-mt-20 flex-col gap-3">
        <h2 id="usage-heading" className="text-base font-semibold">Usage: refills by PMUY households</h2>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <BarsChart
            title="PMUY connections that took no refill in the year (lakh)"
            subtitle="Sum of the State/UT figures given to Parliament. FY 2020-21 was the year of free PMGKY refills."
            badges={<><KindBadge kind="calculated" /><Sources ids={["ls18_us3088_2025"]} index={src} /></>}
            filename="pmuy-no-refill-national"
            ariaLabel="PMUY connections with no refill per fiscal year, lakh"
            unitLabel="lakh"
            decimals={2}
            labels
            categories={zeroYears.map((fy) => ({ key: fy, label: fyLabel(fy) }))}
            series={[{ id: "zero", name: "No-refill connections", slot: 0, values: Object.fromEntries(zeroYears.map((fy) => [fy, Math.round((zeroByFy[fy] / 1e5) * 100) / 100])) }]}
            footer={`In FY 2024-25 this is ${fmtPct(zeroShare)} of the connections on record on 1 April 2025, consistent with the Ministry's statement that around 86% took at least one refill.`}
            provenance={["PMUY connections with no refill per fiscal year (sum over States/UTs)", "Source: Lok Sabha US 3088 (18.12.2025), Annexure-C"]}
          />
          <Card title="Other official statements on usage" subtitle="Single statements that do not form a series; each with its period and wording.">
            <FactTable rows={facts(b.refills.national, USAGE_METRICS)} sources={src} caption="Official statements on PMUY usage" csvName="pmuy-usage-statements" />
          </Card>
        </div>
        <Card
          title="Every published figure for refills per PMUY connection"
          subtitle="Part-year, pro-rated and revised statements are kept. Charts use one value per year: the latest full-year figure."
        >
          <RevisionTable rows={pccStatements} sources={src} caption="Statements of refills per PMUY connection" unit="refills / year" csvName="pmuy-pcc-statements" />
        </Card>
      </section>

      <Card title="Four different questions, four different numbers" subtitle="Why a connection is not evidence of regular LPG use, and eligibility is not payment.">
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Explainer
            term="1 · Ownership"
            figure={pmuyConn ? `${fmtNum(pmuyConn.value / 1e7, 2)} crore connections` : "—"}
            when={pmuyConn ? `as on ${fmtDate(pmuyConn.as_on)}` : ""}
            body="Connections released since 2016, net of records removed. Counts connections, not households using LPG."
          />
          <Explainer
            term="2 · Usage"
            figure={pcc ? `${fmtNum(pcc.value, 2)} refills per connection` : "—"}
            when={pcc?.period ?? ""}
            body={`An average across all connections. ${fmtPct(zeroShare)} took no refill in FY 2024-25${uptake ? `; the Ministry put the share taking at least one at around ${fmtNum(uptake.value)}% (${uptake.period})` : ""}.`}
          />
          <Explainer
            term="3 · Eligibility"
            figure={current ? `₹${current.subsidy_rs_per_cylinder} × ${current.refill_cap_per_year} refills a year` : "—"}
            when={current ? `from ${fmtDate(current.effective_from)}` : ""}
            body="Every PMUY connection may receive the subsidy, up to the cap. From October 2026 a subsidised refill needs biometric Aadhaar authentication."
          />
          <Explainer
            term="4 · Payment"
            figure={latestBudget ? `₹${fmtNum(latestBudget.amount_rs_crore)} crore` : "—"}
            when={latestBudget ? `Budget line “LPG Connection to Poor Households”, Actual ${fyLabel(latestBudget.fiscal_year)}` : ""}
            body="What the Union Government spent on the Budget line for new connections to BPL households, read here as PMUY (the Budget does not use the name Ujjwala). One line covers new connections and the refill subsidy alike, and it is not published by State."
          />
        </dl>
        <p className="mt-3 text-xs text-ink-2">
          See also the <Link className="link" href="/methodology">methodology</Link> for how each indicator is defined.
        </p>
      </Card>
    </div>
  );
}

function Explainer({ term, figure, when, body }: { term: string; figure: string; when: string; body: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface-2 p-3">
      <dt className="text-xs font-semibold uppercase tracking-wide text-ink-2">{term}</dt>
      <dd className="flex flex-col gap-1">
        <span className="text-base font-semibold">{figure}</span>
        <span className="mono text-[0.6875rem] text-ink-3">{when}</span>
        <span className="text-xs leading-relaxed text-ink-2">{body}</span>
      </dd>
    </div>
  );
}
