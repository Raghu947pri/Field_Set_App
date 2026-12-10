import type { Metadata } from "next";
import { getBundle } from "@/lib/data";
import { buildMetrics, metricValue, COMPOSITE_CANDIDATES } from "@/lib/metrics";
import { nationalValue } from "@/lib/derive";
import { sourceIndex } from "@/lib/sources";
import { PageHeader, Callout } from "@/components/ui/primitives";
import { RankingsExplorer, type StateRow } from "@/components/pages/RankingsExplorer";

export const metadata: Metadata = { title: "State performance" };

const TABLE_METRICS = [
  "pmuy_pcc_fy26",
  "pmuy_pcc_change_fy25_fy26",
  "zero_refill_share_fy25_pct",
  "pmuy_connections",
  "pmuy_national_share_pct",
  "pmuy_share_of_active_pct",
  "kg_per_active_customer_h1",
  "customers_per_distributor",
  "rural_distributor_share_pct",
  "waiting_list_per_lakh_customers",
  "hose_replacement_rate_pct",
  "pmuy_change_q1_h1",
  "pmuy_cagr_2021_2025_pct",
];

export default async function StatesPage() {
  const b = await getBundle();
  const all = buildMetrics(b.indicators);
  const metrics = TABLE_METRICS.map((id) => all.get(id)).filter((m): m is NonNullable<typeof m> => !!m);
  const composite = COMPOSITE_CANDIDATES
    .map((id) => all.get(id))
    .filter((m): m is NonNullable<typeof m> => !!m);
  const rows: StateRow[] = b.states.states.map((s) => ({
    code: s.code,
    name: s.name,
    region: s.region,
    kind: s.kind,
    values: Object.fromEntries([...all.keys()].map((id) => [id, metricValue(s, id)])),
  }));
  const national = Object.fromEntries([...all.keys()].map((id) => [id, nationalValue(b, id)]));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="State & UT performance"
        title="Rankings with their formulas in view"
        lede="Every column is either a published figure or a ratio of published figures. Ranks use competition ranking (ties share a rank). A metric only gets a 'better' direction when one is defensible; the others are ordered high to low and called positions."
      />
      <Callout title="Read rankings as descriptions, not verdicts">
        State totals reflect population and need. PMUY-specific usage (refills per connection and the share of connections that took no
        refill) comes from Lok Sabha answers for FY 2024-25 and FY 2025-26; the consumption and distributor ratios use all domestic
        customers because PPAC does not split them by scheme. Values from different dates sit side by side, each with its own period.
      </Callout>
      <RankingsExplorer rows={rows} metrics={metrics} compositeMetrics={composite} national={national} sources={sourceIndex(b.sources)} />
    </div>
  );
}
