"use client";
// Grouped vertical bars over discrete periods (fiscal years). One value axis,
// 4px rounded data ends anchored to the baseline, a 2px gap between bars in a
// group, legend for >= 2 series, values in the tooltip and the table twin.
// Missing values are left as gaps (never drawn as zero).
import { useMemo, useRef, type ReactNode } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { EChart, encodeHTML, type EChartHandle } from "./EChart";
import { ChartFrame } from "./ChartFrame";
import { baseText, categoryAxis, grid, legend, tipRow, tipTitle, tooltip, valueAxis } from "./theme";
import { PALETTES } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { fmtAxis, fmtNum } from "@/lib/format";
import type { Column } from "@/components/ui/DataTable";

export interface BarSeries {
  id: string;
  name: string;
  slot: number;
  /** Value per category key; missing keys are gaps. */
  values: Record<string, number | null>;
  /** Optional note per category key, shown in the tooltip and the table. */
  notes?: Record<string, string>;
}

export interface BarsChartProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badges?: ReactNode;
  footer?: ReactNode;
  controls?: ReactNode;
  filename: string;
  categories: { key: string; label: string }[];
  series: BarSeries[];
  unitLabel: string;
  decimals?: number;
  prefix?: string;
  height?: number;
  provenance?: string[];
  ariaLabel: string;
  /** Print the value above each bar (only sensible for one short series). */
  labels?: boolean;
  reference?: { value: number; label: string } | null;
}

interface Row {
  key: string;
  label: string;
  values: Record<string, number | null>;
  notes: string[];
}

export function BarsChart({
  title, subtitle, badges, footer, controls, filename, categories, series, unitLabel, decimals = 0, prefix = "",
  height = 280, provenance, ariaLabel, labels, reference,
}: BarsChartProps) {
  const scheme = useScheme();
  const p = PALETTES[scheme];
  const ref = useRef<EChartHandle>(null);
  const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${prefix}${fmtNum(v, decimals)}`);
  // Bar-top labels drop trailing zeros so a figure published as "16 crore" doesn't read as 16.00.
  const fmtLabel = (v: number) => `${prefix}${fmtNum(v, Number.isInteger(Number(v.toFixed(decimals))) ? 0 : decimals)}`;

  const rows: Row[] = useMemo(
    () =>
      categories.map((c) => ({
        key: c.key,
        label: c.label,
        values: Object.fromEntries(series.map((s) => [s.id, s.values[c.key] ?? null])),
        notes: series.flatMap((s) => (s.notes?.[c.key] ? [`${s.name}: ${s.notes[c.key]}`] : [])),
      })),
    [categories, series],
  );

  const option = useMemo<EChartsCoreOption>(() => {
    const multi = series.length > 1;
    return {
      animationDuration: 250,
      textStyle: baseText(p),
      grid: grid({ top: multi ? 34 : labels ? 22 : 14, right: reference ? 56 : 12 }),
      legend: multi ? legend(p, { data: series.map((s) => s.name) }) : undefined,
      tooltip: tooltip(p, {
        trigger: "axis",
        axisPointer: { type: "shadow", shadowStyle: { color: p.grid, opacity: 0.5 } },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const r = rows[params[0]?.dataIndex ?? -1];
          if (!r) return "";
          const lines = series.map((s) => tipRow(p.categorical[s.slot], fmt(r.values[s.id]), s.name, p, encodeHTML));
          const notes = r.notes.length ? `<div style="margin-top:4px;font-size:11px;color:${p.ink2};max-width:260px;white-space:normal">${r.notes.map(encodeHTML).join("<br/>")}</div>` : "";
          return tipTitle(r.label, p, encodeHTML) + lines.join("") + notes;
        },
      }),
      xAxis: categoryAxis(p, { data: rows.map((r) => r.label), axisLabel: { ...baseText(p), hideOverlap: true } }),
      yAxis: valueAxis(p, (v: number) => `${prefix}${fmtAxis(v)}`),
      series: series.map((s, i) => ({
        id: s.id,
        name: s.name,
        type: "bar",
        barMaxWidth: 18,
        barGap: "12%",
        barCategoryGap: multi ? "28%" : "40%",
        itemStyle: { color: p.categorical[s.slot], borderRadius: [4, 4, 0, 0] },
        emphasis: { itemStyle: { opacity: 0.85 } },
        label: labels
          ? { show: true, position: "top", ...baseText(p), fontSize: 10, formatter: (d: { value: number | null }) => (d.value === null ? "" : fmtLabel(d.value)) }
          : undefined,
        data: rows.map((r) => r.values[s.id]),
        markLine:
          i === 0 && reference
            ? {
                silent: true,
                symbol: "none",
                lineStyle: { color: p.ink2, width: 1, type: "solid" },
                label: { ...baseText(p), formatter: reference.label, position: "end", fontSize: 10 },
                data: [{ yAxis: reference.value }],
              }
            : undefined,
      })),
    };
  }, [rows, series, p, labels, reference, prefix, decimals]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns: Column<Row>[] = [
    { key: "period", header: "Period", value: (r) => r.key, render: (r) => <span className="mono text-xs">{r.label}</span>, rowHeader: true },
    ...series.map<Column<Row>>((s) => ({
      key: s.id,
      header: `${s.name} (${unitLabel})`,
      value: (r) => r.values[s.id],
      render: (r) => fmt(r.values[s.id]),
      align: "end",
    })),
    { key: "notes", header: "Notes", value: (r) => r.notes.join("; "), sortable: false },
  ];

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={badges}
      footer={footer}
      controls={controls}
      filename={filename}
      chartRef={ref}
      csvProvenance={provenance}
      table={{ caption: `${ariaLabel} — values`, columns, rows, rowKey: (r) => r.key }}
    >
      <EChart ref={ref} option={option} height={height} ariaLabel={ariaLabel} />
    </ChartFrame>
  );
}
