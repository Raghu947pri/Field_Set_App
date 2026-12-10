import type { Metadata } from "next";
import { Suspense } from "react";
import { getBundle } from "@/lib/data";
import { buildMetrics, MAP_METRICS } from "@/lib/metrics";
import { nationalValue } from "@/lib/derive";
import { sourceIndex } from "@/lib/sources";
import { PageHeader } from "@/components/ui/primitives";
import { MapExplorer } from "@/components/map/MapExplorer";

export const metadata: Metadata = { title: "Geography" };

export default async function MapPage() {
  const b = await getBundle();
  const metrics = buildMetrics(b.indicators);
  const list = MAP_METRICS.map((id) => metrics.get(id)).filter((m): m is NonNullable<typeof m> => !!m);
  const national = Object.fromEntries(list.map((m) => [m.id, nationalValue(b, m.id)]));
  const districtSource = b.sources.find((s) => s.id === b.districts.source_id);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Geographic intelligence"
        title="Where PMUY connections are, and how the LPG network reaches them"
        lede="Choose an indicator to colour States and UTs. Click a State for its profile, switch to districts for the drill-down, or turn on compare mode to pick up to five States. Counts scale with population, so ratios are usually the fairer comparison."
      />
      <Suspense fallback={<div className="h-[560px] rounded-lg border border-line bg-surface" />}>
        <MapExplorer
          states={b.states.states}
          metrics={list}
          national={national}
          sources={sourceIndex(b.sources)}
          districts={b.districts.districts}
          districtMeta={{
            period: b.districts.period,
            sourceId: b.districts.source_id,
            boundaryVintage: b.districts.boundary_vintage,
            match: b.districts.match_summary,
            limitations: districtSource?.limitations ?? [],
            blocked: b.districts.crosswalk.filter((c) => c.match_method === "blocked"),
          }}
        />
      </Suspense>
    </div>
  );
}
