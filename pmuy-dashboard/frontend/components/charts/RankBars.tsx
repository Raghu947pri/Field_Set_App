"use client";
// Ranked horizontal bars for one metric across States/UTs. One series, one
// colour (or the fixed region hue when colouring by region); selected States
// keep their colour while the rest recede. Value label at the bar tip.
import { useMemo, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { EChartsCoreOption } from "echarts/core";
import { EChart, encodeHTML, type EChartHandle } from "./EChart";
import { ChartFrame } from "./ChartFrame";
import { baseText, categoryAxis, grid, tipRow, tipTitle, tooltip, valueAxis } from "./theme";
import { PALETTES, REGION_ORDER, regionColor } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { fmtAxis, fmtValue } from "@/lib/format";
import type { Column } from "@/components/ui/DataTable";

export interface RankRow {
  code: string;
  name: string;
  region: string;
  value: number | null;
  rank: number | null;
}

export interface RankBarsProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badges?: ReactNode;
  footer?: ReactNode;
  filename: string;
  rows: RankRow[];
  unit: string;
  metricLabel: string;
  colorBy?: "single" | "region";
  highlight?: string[];
  reference?: { value: number; label: string } | null;
  ascending?: boolean;
  limit?: number;
  controls?: ReactNode;
  provenance?: string[];
  linkToProfile?: boolean;
}

export function RankBars({
  title, subtitle, badges, footer, filename, rows, unit, metricLabel, colorBy = "single", highlight = [],
  reference, ascending, limit, controls, provenance, linkToProfile = true,
}: RankBarsProps) {
  const scheme = useScheme();
  const p = PALETTES[scheme];
  const ref = useRef<EChartHandle>(null);
  const router = useRouter();

  const data = useMemo(() => {
    const valid = rows.filter((r) => r.value !== null);
    valid.sort((a, b) => (ascending ? a.value! - b.value! : b.value! - a.value!));
    return limit ? valid.slice(0, limit) : valid;
  }, [rows, ascending, limit]);

  const missing = rows.filter((r) => r.value === null);
  const height = Math.max(160, data.length * 22 + 40);

  const option = useMemo<EChartsCoreOption>(() => {
    const hl = new Set(highlight);
    const colorFor = (r: RankRow) => {
      const base = colorBy === "region" ? regionColor(r.region, p) : p.categorical[0];
      return hl.size && !hl.has(r.code) ? p.noData : base;
    };
    const ordered = [...data].reverse(); // ECharts draws category 0 at the bottom
    return {
      animationDuration: 250,
      textStyle: baseText(p),
      grid: grid({ left: 4, right: 64, top: reference ? 24 : 8, bottom: 4 }),
      tooltip: tooltip(p, {
        trigger: "item",
        formatter: (params: { dataIndex: number }) => {
          const r = ordered[params.dataIndex];
          if (!r) return "";
          return (
            tipTitle(`${r.name} · ${r.region}`, p, encodeHTML) +
            tipRow(colorFor(r) === p.noData ? p.axis : colorFor(r), fmtValue(r.value, unit), metricLabel, p, encodeHTML) +
            (r.rank ? `<div style="font-size:11px;color:${p.ink2};margin-top:2px">Position ${r.rank} of ${data.length}</div>` : "")
          );
        },
      }),
      xAxis: valueAxis(p, (v: number) => fmtAxis(v), { splitNumber: 4 }),
      yAxis: categoryAxis(p, {
        data: ordered.map((r) => r.name),
        axisLabel: { ...baseText(p), width: 132, overflow: "truncate", interval: 0 },
        axisLine: { lineStyle: { color: p.axis } },
      }),
      series: [
        {
          type: "bar",
          barMaxWidth: 14,
          barCategoryGap: "30%",
          cursor: linkToProfile ? "pointer" : "default",
          data: ordered.map((r) => ({
            value: r.value,
            itemStyle: { color: colorFor(r), borderRadius: [0, 4, 4, 0] },
          })),
          label: {
            show: true,
            position: "right",
            distance: 4,
            ...baseText(p),
            color: p.ink2,
            formatter: (d: { value: number }) => fmtValue(d.value, unit, { compact: true }),
          },
          emphasis: { itemStyle: { opacity: 0.85 } },
          markLine: reference
            ? {
                silent: true,
                symbol: "none",
                lineStyle: { color: p.ink2, width: 1, type: "solid" },
                label: { ...baseText(p), formatter: reference.label, position: "end", fontSize: 10 },
                data: [{ xAxis: reference.value }],
              }
            : undefined,
        },
      ],
    };
  }, [data, p, colorBy, highlight, reference, unit, metricLabel, linkToProfile]);

  const columns: Column<RankRow>[] = [
    { key: "rank", header: "Position", value: (r) => r.rank, align: "end" },
    { key: "name", header: "State/UT", value: (r) => r.name, rowHeader: true },
    { key: "region", header: "Region", value: (r) => r.region },
    { key: "value", header: `${metricLabel} (${unit})`, value: (r) => r.value, render: (r) => fmtValue(r.value, unit), align: "end" },
  ];

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={badges}
      filename={filename}
      chartRef={ref}
      controls={controls}
      csvProvenance={provenance}
      footer={
        <>
          {colorBy === "region" && (
            <span className="mr-3 inline-flex flex-wrap items-center gap-x-3 gap-y-1 align-middle">
              {REGION_ORDER.map((r) => (
                <span key={r} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: regionColor(r, p) }} />
                  {r}
                </span>
              ))}
            </span>
          )}
          {missing.length > 0 && (
            <span>
              No value published for {missing.map((m) => m.name).join(", ")}.{" "}
            </span>
          )}
          {footer}
        </>
      }
      table={{ caption: `${metricLabel} by State/UT`, columns, rows: data.concat(missing), rowKey: (r) => r.code }}
    >
      <EChart
        ref={ref}
        option={option}
        height={height}
        ariaLabel={`${metricLabel}, States and UTs ranked`}
        onClick={(e) => {
          if (!linkToProfile) return;
          const r = [...data].reverse()[e.dataIndex];
          if (r) router.push(`/states/${r.code}`);
        }}
      />
    </ChartFrame>
  );
}
