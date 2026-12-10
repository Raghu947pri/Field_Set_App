import type { Metadata } from "next";
import { Suspense } from "react";
import { getBundle } from "@/lib/data";
import { buildMetrics, metricValue } from "@/lib/metrics";
import { nationalValue, officialPcc } from "@/lib/derive";
import { sourceIndex } from "@/lib/sources";
import { PageHeader } from "@/components/ui/primitives";
import { CompareView, type CompareState } from "@/components/pages/CompareView";

export const metadata: Metadata = { title: "Compare States" };

const COMPARE_METRICS = [
  "pmuy_pcc_fy26",
  "pmuy_pcc_change_fy25_fy26",
  "zero_refill_share_fy25_pct",
  "pmuy_connections",
  "pmuy_share_of_active_pct",
  "kg_per_active_customer_h1",
  "customers_per_distributor",
  "rural_distributor_share_pct",
  "waiting_list_per_lakh_customers",
  "pmuy_cagr_2021_2025_pct",
  "hose_replacement_rate_pct",
  "pmuy_change_q1_h1",
];

const yearEnd = (fy: string) => `${Number(fy.slice(0, 4)) + 1}-04-01`;
const FYS = ["2020-21", "2021-22", "2022-23", "2023-24", "2024-25", "2025-26"];

export default async function ComparePage() {
  const b = await getBundle();
  const all = buildMetrics(b.indicators);
  const metrics = COMPARE_METRICS.map((id) => all.get(id)).filter((m): m is NonNullable<typeof m> => !!m);

  const states: CompareState[] = b.states.states.map((s) => {
    const zero = s.refills.zero_refill_beneficiaries ?? {};
    const stock = s.refills.pmuy_connections_as_on ?? {};
    return {
      code: s.code,
      name: s.name,
      region: s.region,
      kind: s.kind,
      values: Object.fromEntries(metrics.map((m) => [m.id, metricValue(s, m.id)])),
      pcc: s.refills.pcc ?? {},
      zeroShare: Object.fromEntries(
        FYS.map((fy) => {
          const z = zero[fy];
          const d = stock[yearEnd(fy)];
          return [fy, z != null && d ? Math.round((z / d) * 1000) / 10 : null];
        }),
      ),
    };
  });

  const nationalZeroShare = Object.fromEntries(
    FYS.map((fy) => {
      let z = 0;
      let d = 0;
      let n = 0;
      for (const s of b.states.states) {
        const zz = s.refills.zero_refill_beneficiaries?.[fy];
        const dd = s.refills.pmuy_connections_as_on?.[yearEnd(fy)];
        if (zz == null || dd == null) continue;
        z += zz;
        d += dd;
        n++;
      }
      return [fy, n && d ? Math.round((z / d) * 1000) / 10 : null];
    }),
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Custom comparison"
        title="Compare States and UTs side by side"
        lede="Choose up to five. Each keeps its colour for as long as it is selected. Bars share one scale per indicator, with All-India as a dashed reference where a national value exists; counts (which scale with population) are compared without it."
      />
      <Suspense fallback={<div className="h-40 rounded-lg border border-line bg-surface" />}>
        <CompareView
          states={states}
          metrics={metrics}
          national={Object.fromEntries(metrics.map((m) => [m.id, nationalValue(b, m.id)]))}
          nationalPcc={Object.fromEntries(FYS.map((fy) => [fy, officialPcc(b, fy)]))}
          nationalZeroShare={nationalZeroShare}
          sources={sourceIndex(b.sources)}
        />
      </Suspense>
    </div>
  );
}
