"use client";
// Scatter of two State indicators. Region = hue in fixed order plus a symbol
// shape as the secondary channel (5 hues on a scatter cannot all be told
// apart under colour-vision deficiency). Dots carry a 2px surface ring; the
// tooltip is item-triggered with a generous hit area.
import { useMemo, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { EChartsCoreOption } from "echarts/core";
import { EChart, encodeHTML, type EChartHandle } from "./EChart";
import { ChartFrame } from "./ChartFrame";
import { baseText, grid, legend, tipRow, tipTitle, tooltip, valueAxis } from "./theme";
import { PALETTES, REGION_ORDER, regionColor } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { fmtAxis, fmtValue } from "@/lib/format";
import type { Column } from "@/components/ui/DataTable";

export interface ScatterRow {
  code: string;
  name: string;
  region: string;
  x: number | null;
  y: number | null;
}

const SHAPES: Record<string, string> = {
  North: "circle",
  "North-East": "triangle",
  East: "rect",
  West: "diamond",
  South: "roundRect",
};

export function ScatterStates({
  title, subtitle, badges, footer, filename, rows, xLabel, yLabel, xUnit, yUnit, labelCodes = [], provenance,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  badges?: ReactNode;
  footer?: ReactNode;
  filename: string;
  rows: ScatterRow[];
  xLabel: string;
  yLabel: string;
  xUnit: string;
  yUnit: string;
  labelCodes?: string[];
  provenance?: string[];
}) {
  const scheme = useScheme();
  const p = PALETTES[scheme];
  const ref = useRef<EChartHandle>(null);
  const router = useRouter();
  const valid = rows.filter((r) => r.x !== null && r.y !== null);

  const option = useMemo<EChartsCoreOption>(() => {
    const lbl = new Set(labelCodes);
    return {
      animationDuration: 250,
      textStyle: baseText(p),
      legend: legend(p, { data: REGION_ORDER.map((r) => ({ name: r, icon: SHAPES[r] })), itemWidth: 10, itemHeight: 10 }),
      grid: grid({ top: 34, right: 24, bottom: 28, left: 8 }),
      tooltip: tooltip(p, {
        trigger: "item",
        formatter: (d: { data: { row: ScatterRow } }) => {
          const r = d.data.row;
          return (
            tipTitle(`${r.name} · ${r.region}`, p, encodeHTML) +
            tipRow(regionColor(r.region, p), fmtValue(r.x, xUnit), xLabel, p, encodeHTML) +
            tipRow(regionColor(r.region, p), fmtValue(r.y, yUnit), yLabel, p, encodeHTML)
          );
        },
      }),
      xAxis: valueAxis(p, (v: number) => fmtAxis(v), {
        name: xLabel,
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { ...baseText(p) },
        scale: true,
      }),
      yAxis: valueAxis(p, (v: number) => fmtAxis(v), { scale: true }),
      series: REGION_ORDER.map((region) => ({
        name: region,
        type: "scatter",
        symbol: SHAPES[region],
        symbolSize: 11,
        cursor: "pointer",
        itemStyle: { color: regionColor(region, p), borderColor: p.surface, borderWidth: 2 },
        emphasis: { scale: 1.5 },
        labelLayout: { hideOverlap: true },
        label: {
          show: true,
          position: "right",
          ...baseText(p),
          fontSize: 10,
          formatter: (d: { data: { row: ScatterRow } }) => (lbl.has(d.data.row.code) ? d.data.row.code : ""),
        },
        data: valid.filter((r) => r.region === region).map((r) => ({ value: [r.x, r.y], row: r })),
      })),
    };
  }, [valid, p, xLabel, yLabel, xUnit, yUnit, labelCodes]);

  const columns: Column<ScatterRow>[] = [
    { key: "name", header: "State/UT", value: (r) => r.name, rowHeader: true },
    { key: "region", header: "Region", value: (r) => r.region },
    { key: "x", header: `${xLabel} (${xUnit})`, value: (r) => r.x, render: (r) => fmtValue(r.x, xUnit), align: "end" },
    { key: "y", header: `${yLabel} (${yUnit})`, value: (r) => r.y, render: (r) => fmtValue(r.y, yUnit), align: "end" },
  ];

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={badges}
      footer={footer}
      filename={filename}
      chartRef={ref}
      csvProvenance={provenance}
      table={{ caption: `${yLabel} against ${xLabel}`, columns, rows, rowKey: (r) => r.code }}
    >
      <p className="mb-1 text-[0.6875rem] text-ink-3">↑ {yLabel}</p>
      <EChart
        ref={ref}
        option={option}
        height={340}
        ariaLabel={`Scatter of ${yLabel} against ${xLabel} for States and UTs`}
        onClick={(e) => {
          const row = (e.data as { row?: ScatterRow } | undefined)?.row;
          if (row) router.push(`/states/${row.code}`);
        }}
      />
    </ChartFrame>
  );
}
