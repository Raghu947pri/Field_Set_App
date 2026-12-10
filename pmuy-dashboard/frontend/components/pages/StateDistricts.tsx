"use client";
// District drill-down inside a State profile: the State's districts on the
// map (class breaks computed across every district in India, so colours mean
// the same thing on every profile) and a sortable table carrying each value.
import { useMemo, useState } from "react";
import Link from "next/link";
import type { CrosswalkRow, DistrictRecord } from "@/lib/types";
import { classOf } from "@/lib/ranking";
import { fmtNum, fmtValue } from "@/lib/format";
import { PALETTES } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { IndiaMap } from "@/components/map/IndiaMap";
import { DataTable, type Column } from "@/components/ui/DataTable";

export interface StateDistrictsProps {
  stateCode: string;
  stateName: string;
  districts: DistrictRecord[];
  /** Quantile breaks of the hose replacement rate across all districts in India. */
  breaks: number[];
  range: { min: number; max: number };
  unmatched: CrosswalkRow[];
  period: string;
}

export function StateDistricts({ stateCode, stateName, districts, breaks, range, unmatched, period }: StateDistrictsProps) {
  const scheme = useScheme();
  const p = PALETTES[scheme];
  const [selected, setSelected] = useState<string | null>(null);

  const classes = useMemo(
    () =>
      Object.fromEntries(
        districts.map((d) => [d.district_id, d.hose_replacement_rate_pct === null ? null : classOf(d.hose_replacement_rate_pct, breaks)]),
      ),
    [districts, breaks],
  );
  const n = breaks.length + 1;
  const ramp = Array.from({ length: n }, (_, i) => p.sequential[Math.round((i * (p.sequential.length - 1)) / Math.max(n - 1, 1))]);
  const edges = [range.min, ...breaks, range.max];
  const byId = useMemo(() => new Map(districts.map((d) => [d.district_id, d])), [districts]);

  const columns: Column<DistrictRecord>[] = [
    { key: "name", header: "District", value: (d) => d.district_name, rowHeader: true },
    { key: "bsc", header: "Safety checks done", value: (d) => d.bsc_done, render: (d) => fmtNum(d.bsc_done), align: "end" },
    { key: "hoses", header: "Hoses replaced", value: (d) => d.hoses_replaced, render: (d) => fmtNum(d.hoses_replaced), align: "end" },
    {
      key: "rate",
      header: "Hose replacement rate",
      title: "hoses_replaced / bsc_done x 100",
      value: (d) => d.hose_replacement_rate_pct,
      render: (d) => fmtValue(d.hose_replacement_rate_pct, "%"),
      align: "end",
    },
  ];

  if (!districts.length) {
    return <p className="text-sm text-ink-2">No district rows were published for {stateName} in the campaign data.</p>;
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
      <div className="flex flex-col gap-2 xl:col-span-2">
        <IndiaMap
          mode="districts"
          focusState={stateCode}
          classes={classes}
          nClasses={n}
          selected={null}
          onSelect={(id) => {
            if (!byId.has(id)) return;
            setSelected(id);
            document.getElementById(`d-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          }}
          tooltip={(id) => {
            const d = byId.get(id);
            if (!d) return null;
            return {
              title: d.district_name,
              lines: [
                { label: "hose replacement rate", value: fmtValue(d.hose_replacement_rate_pct, "%") },
                { label: "safety checks done", value: fmtNum(d.bsc_done) },
                { label: "hoses replaced", value: fmtNum(d.hoses_replaced) },
              ],
              foot: period,
            };
          }}
          height={380}
          ariaLabel={`Map of districts in ${stateName}, coloured by hose replacement rate. Every value is in the table.`}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-ink-2" aria-label="Legend: hose replacement rate classes">
          {ramp.map((c, i) => (
            <span key={c + i} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm" style={{ background: c }} />
              <span className="num">{fmtValue(edges[i], "%")} – {fmtValue(edges[i + 1], "%")}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm border border-line" style={{ background: p.noData }} />
            no data
          </span>
        </div>
        <p className="text-[0.6875rem] text-ink-3">Classes are quintiles across every district in India, so a colour means the same range on every State profile.</p>
      </div>
      <div className="flex flex-col gap-2 xl:col-span-3">
        <DataTable
          caption={`Districts of ${stateName}: LPG safety-check campaign (${period})`}
          columns={columns}
          rows={districts}
          rowKey={(d) => d.district_id}
          rowId={(d) => `d-${d.district_id}`}
          highlight={(d) => d.district_id === selected}
          onRowClick={(d) => setSelected(d.district_id)}
          initialSort={{ key: "rate", dir: "descending" }}
          csvName={`pmuy-districts-${stateCode.toLowerCase()}`}
          csvProvenance={[`District rows for ${stateName}, ${period}`, "Source: MoPNG / PMUY portal, Basic Safety Check campaign (district-wise)"]}
          maxHeight="26rem"
          dense
        />
        {unmatched.length > 0 && (
          <details className="text-xs text-ink-2">
            <summary className="cursor-pointer text-ink-3 hover:text-ink-2">
              {unmatched.length} published district name{unmatched.length === 1 ? "" : "s"} not placed on the map
            </summary>
            <ul className="mt-1.5 list-disc space-y-0.5 ps-5">
              {unmatched.map((u) => (
                <li key={u.district_label}>
                  <span className="text-ink">{u.district_label}</span> — {u.match_method === "blocked" ? "blocked: " : "no boundary match"}
                  {u.match_note ? ` ${u.match_note}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="text-xs text-ink-2">
          Open the <Link className="link" href={`/map?view=districts&state=${stateCode}`}>full-size district map</Link> to compare with
          neighbouring States.
        </p>
      </div>
    </div>
  );
}
