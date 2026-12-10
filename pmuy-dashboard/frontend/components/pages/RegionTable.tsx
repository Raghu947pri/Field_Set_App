import type { ReactNode } from "react";
import type { RegionRow } from "@/lib/derive";
import { PALETTES, REGION_ORDER } from "@/lib/palette";
import { fmtCompact, fmtNum, fmtPct } from "@/lib/format";
import { KindBadge } from "@/components/ui/primitives";

function swatch(region: string) {
  const i = REGION_ORDER.indexOf(region as (typeof REGION_ORDER)[number]);
  return `light-dark(${PALETTES.light.categorical[i]}, ${PALETTES.dark.categorical[i]})`;
}

/** Regional split with an in-cell bar for the share of national PMUY connections. */
export function RegionTable({ rows, sources }: { rows: RegionRow[]; sources: ReactNode }) {
  const max = Math.max(...rows.map((r) => r.pmuyShareOfNational));
  return (
    <section className="card flex h-full min-w-0 flex-col" aria-labelledby="region-table-title">
      <div className="border-b border-line px-4 py-3">
        <h2 id="region-table-title" className="text-sm font-semibold">PMUY connections by PPAC region</h2>
        <p className="mt-0.5 text-xs text-ink-2">As on 01.10.2026. Regions are PPAC&apos;s marketing regions; sums of State values.</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <KindBadge kind="observed" />
          <KindBadge kind="calculated" />
          {sources}
        </div>
      </div>
      <div className="table-wrap flex-1" role="region" aria-labelledby="region-table-title" tabIndex={0}>
        <table className="data-table [&_thead_th]:whitespace-normal">
          <caption className="sr-only">PMUY connections, share and distributor network by region</caption>
          <thead>
            <tr>
              <th scope="col">Region</th>
              <th scope="col" data-align="end">PMUY connections</th>
              <th scope="col">Share of India</th>
              <th scope="col" data-align="end" title="PMUY connections / active domestic customers × 100">PMUY ÷ active customers</th>
              <th scope="col" data-align="end" title="(Gramin + Durgam) / all distributors × 100">Rural + remote distributors</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.region}>
                <th scope="row">
                  <span className="inline-flex items-center gap-2">
                    <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: swatch(r.region) }} />
                    {r.region}
                  </span>
                </th>
                <td data-align="end" title={fmtNum(r.pmuy_connections)}>{fmtCompact(r.pmuy_connections)}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <span className="h-2 flex-1 rounded-full bg-surface-3" aria-hidden="true">
                      <span className="block h-2 rounded-full" style={{ width: `${(r.pmuyShareOfNational / max) * 100}%`, background: swatch(r.region) }} />
                    </span>
                    <span className="num w-12 text-right">{fmtPct(r.pmuyShareOfNational)}</span>
                  </span>
                </td>
                <td data-align="end">{fmtPct(r.pmuyShareOfActive)}</td>
                <td data-align="end">{fmtPct(r.ruralRemoteShare)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
