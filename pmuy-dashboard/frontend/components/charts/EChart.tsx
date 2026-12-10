"use client";
// Thin ECharts wrapper: tree-shaken modules, canvas renderer, resize
// observer, full option replacement on change (so a theme switch or a filter
// never leaves stale series behind) and an imperative handle for PNG export.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, ScatterChart, CustomChart } from "echarts/charts";
import {
  AriaComponent, DataZoomComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent,
  MarkPointComponent, TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption, ECElementEvent } from "echarts/core";

echarts.use([
  BarChart, LineChart, ScatterChart, CustomChart, AriaComponent, DataZoomComponent, GridComponent, LegendComponent,
  MarkAreaComponent, MarkLineComponent, MarkPointComponent, TooltipComponent, CanvasRenderer,
]);

export interface EChartHandle {
  toPng: (background: string) => string | null;
}

export interface EChartProps {
  option: EChartsCoreOption;
  height: number;
  ariaLabel: string;
  onClick?: (e: ECElementEvent) => void;
  className?: string;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** ECharts wraps a long legend onto extra rows but never moves the plot down,
 *  so the second row lands on the axis labels. Measure the legend items as
 *  ECharts lays them out (icon, 5px gap, label, itemGap) against the chart
 *  width and push the grid down by one legend row for each extra row. */
function fitLegend(option: EChartsCoreOption, width: number): EChartsCoreOption {
  type Legend = { data?: Array<string | { name: string }>; show?: boolean; itemWidth?: number; itemGap?: number; textStyle?: { fontSize?: number; fontFamily?: string } };
  const lg = option.legend as Legend | undefined;
  const gr = option.grid as { top?: unknown } | undefined;
  if (!lg || Array.isArray(lg) || lg.show === false || !Array.isArray(lg.data) || !gr || Array.isArray(gr) || typeof gr.top !== "number" || width <= 0) return option;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return option;
  const size = lg.textStyle?.fontSize ?? 12;
  measureCtx.font = `${size}px ${lg.textStyle?.fontFamily ?? "sans-serif"}`;
  const gap = lg.itemGap ?? 10;
  const avail = width - 10; // legend padding, 5px each side
  let rows = 1;
  let x = 0;
  for (const d of lg.data) {
    const w = (lg.itemWidth ?? 25) + 5 + measureCtx.measureText(typeof d === "string" ? d : d.name).width;
    if (x > 0 && x + w > avail) {
      rows++;
      x = 0;
    }
    x += w + gap;
  }
  if (rows === 1) return option;
  return { ...option, grid: { ...gr, top: gr.top + (rows - 1) * (size + gap) } };
}

export const EChart = forwardRef<EChartHandle, EChartProps>(function EChart(
  { option, height, ariaLabel, onClick, className },
  ref,
) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;
  const optionRef = useRef(option);
  optionRef.current = option;
  const rowsKey = useRef("");

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, undefined, { renderer: "canvas" });
    chart.current = c;
    c.on("click", (e) => clickRef.current?.(e as ECElementEvent));
    const ro = new ResizeObserver(() => {
      c.resize();
      // Re-fit the legend only when the width changes its number of rows.
      const fitted = fitLegend(optionRef.current, el.current?.clientWidth ?? 0);
      const key = JSON.stringify((fitted.grid as { top?: number } | undefined)?.top ?? null);
      if (key !== rowsKey.current) {
        rowsKey.current = key;
        c.setOption(fitted, { notMerge: true, lazyUpdate: false });
      }
    });
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const fitted = fitLegend(option, el.current?.clientWidth ?? 0);
    rowsKey.current = JSON.stringify((fitted.grid as { top?: number } | undefined)?.top ?? null);
    chart.current?.setOption(fitted, { notMerge: true, lazyUpdate: false });
  }, [option]);

  useImperativeHandle(ref, () => ({
    toPng: (background: string) =>
      chart.current ? chart.current.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: background }) : null,
  }));

  return <div ref={el} role="img" aria-label={ariaLabel} className={className} style={{ height, width: "100%" }} />;
});

export const encodeHTML = (s: string) => echarts.format.encodeHTML(s);
