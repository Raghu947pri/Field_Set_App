"use client";
// Time-series line chart (one axis, 2px lines, crosshair tooltip listing
// every series at the hovered date, legend for >= 2 series, table twin).
import { useMemo, useRef, type ReactNode } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { EChart, encodeHTML, type EChartHandle } from "./EChart";
import { ChartFrame } from "./ChartFrame";
import { baseText, categoryAxis, grid, legend, timeAxis, tipRow, tipTitle, tooltip, valueAxis } from "./theme";
import { PALETTES } from "@/lib/palette";
import { useScheme } from "@/lib/scheme";
import { fmtAxis, fmtDate, fmtNum } from "@/lib/format";
import type { Column } from "@/components/ui/DataTable";

export interface SeriesPointIn {
  x: string; // ISO date
  y: number | null;
  label?: string;
  flag?: string | null;
}

export interface SeriesIn {
  id: string;
  name: string;
  slot: number; // categorical slot (fixed per entity)
  points: SeriesPointIn[];
  /** A benchmark (e.g. All-India): drawn as a neutral dashed line, not a categorical hue. */
  reference?: boolean;
}

export interface EventMark {
  date: string;
  label: string;
}

export interface SeriesChartProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badges?: ReactNode;
  footer?: ReactNode;
  filename: string;
  series: SeriesIn[];
  unitLabel: string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  step?: boolean;
  height?: number;
  zeroBased?: boolean;
  events?: EventMark[];
  xMode?: "time" | "category";
  controls?: ReactNode;
  provenance?: string[];
  ariaLabel: string;
  showSymbols?: boolean;
}

interface Row {
  key: string;
  x: string;
  label: string;
  values: Record<string, number | null>;
  flags: string[];
}

export function SeriesChart({
  title, subtitle, badges, footer, filename, series, unitLabel, decimals = 0, prefix = "", suffix = "", step,
  height = 300, zeroBased = true, events = [], xMode = "time", controls, provenance, ariaLabel, showSymbols,
}: SeriesChartProps) {
  const scheme = useScheme();
  const p = PALETTES[scheme];
  const ref = useRef<EChartHandle>(null);
  const fmt = (v: number | null | undefined) =>
    v === null || v === undefined ? "—" : `${prefix}${fmtNum(v, decimals)}${suffix}`;

  const rows: Row[] = useMemo(() => {
    const m = new Map<string, Row>();
    for (const s of series) {
      for (const pt of s.points) {
        const r = m.get(pt.x) ?? { key: pt.x, x: pt.x, label: pt.label ?? fmtDate(pt.x), values: {}, flags: [] };
        r.values[s.id] = pt.y;
        if (pt.flag) r.flags.push(`${s.name}: ${pt.flag}`);
        m.set(pt.x, r);
      }
    }
    return [...m.values()].sort((a, b) => a.x.localeCompare(b.x));
  }, [series]);

  const option = useMemo<EChartsCoreOption>(() => {
    const multi = series.length > 1;
    const colorOf = (s: SeriesIn) => (s.reference ? p.ink2 : p.categorical[s.slot]);
    const byX = new Map(rows.map((r) => [r.x, r]));
    return {
      animationDuration: 300,
      textStyle: baseText(p),
      grid: grid({ top: multi ? 34 : 14, right: 18 }),
      legend: multi ? legend(p, { data: series.map((s) => s.name) }) : undefined,
      tooltip: tooltip(p, {
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: p.axis, width: 1 } },
        formatter: (params: Array<{ axisValue: string | number; seriesId: string; seriesName: string; color: string; value: [string, number | null] | number | null }>) => {
          if (!params.length) return "";
          const x = xMode === "time" ? new Date(params[0].axisValue as number).toISOString().slice(0, 10) : String(params[0].axisValue);
          const row = byX.get(x);
          const head = tipTitle(row?.label ?? (xMode === "time" ? fmtDate(x) : x), p, encodeHTML);
          const lines = series.map((s) => {
            const v = row?.values[s.id];
            return tipRow(colorOf(s), fmt(v ?? null), s.name, p, encodeHTML);
          });
          const flags = row?.flags.length ? `<div style="margin-top:4px;font-size:11px;color:${p.ink2}">${row.flags.map(encodeHTML).join("<br/>")}</div>` : "";
          return head + lines.join("") + flags;
        },
      }),
      xAxis: xMode === "time" ? timeAxis(p) : categoryAxis(p, { data: rows.map((r) => r.label), boundaryGap: false }),
      yAxis: valueAxis(p, (v: number) => `${prefix}${fmtAxis(v)}${suffix && suffix.trim() === "%" ? "%" : ""}`, {
        scale: !zeroBased,
      }),
      series: series.map((s, i) => ({
        id: s.id,
        name: s.name,
        type: "line",
        step: step ? "end" : undefined,
        showSymbol: showSymbols ?? s.points.length <= 24,
        symbol: "circle",
        symbolSize: 7,
        connectNulls: false,
        lineStyle: { width: s.reference ? 1.5 : 2, type: s.reference ? [5, 4] : "solid", cap: "round", join: "round", color: colorOf(s) },
        itemStyle: { color: colorOf(s), borderColor: p.surface, borderWidth: 2 },
        z: s.reference ? 1 : 2,
        emphasis: { focus: "none", scale: 1.4 },
        data:
          xMode === "time"
            ? s.points.map((pt) => [pt.x, pt.y])
            : rows.map((r) => r.values[s.id] ?? null),
        markLine:
          i === 0 && events.length
            ? {
                silent: true,
                symbol: "none",
                lineStyle: { color: p.axis, width: 1, type: "solid" },
                label: { ...baseText(p), formatter: (d: { name: string }) => d.name, position: "insideEndTop", fontSize: 10 },
                data: events.map((e) => ({ name: e.label, xAxis: xMode === "time" ? e.date : e.label })),
              }
            : undefined,
      })),
    };
  }, [series, rows, p, step, zeroBased, events, xMode, prefix, suffix, decimals]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns: Column<Row>[] = [
    { key: "x", header: "Date / period", value: (r) => r.x, render: (r) => <span className="mono text-xs">{r.label}</span>, rowHeader: true },
    ...series.map<Column<Row>>((s) => ({
      key: s.id,
      header: `${s.name} (${unitLabel})`,
      value: (r) => r.values[s.id] ?? null,
      render: (r) => fmt(r.values[s.id] ?? null),
      align: "end",
    })),
    { key: "flags", header: "Notes", value: (r) => r.flags.join("; "), sortable: false },
  ];

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      badges={badges}
      footer={footer}
      filename={filename}
      chartRef={ref}
      controls={controls}
      csvProvenance={provenance}
      table={{ caption: `${ariaLabel} — values`, columns, rows, rowKey: (r) => r.key }}
    >
      <EChart ref={ref} option={option} height={height} ariaLabel={ariaLabel} />
    </ChartFrame>
  );
}
