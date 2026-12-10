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

export const EChart = forwardRef<EChartHandle, EChartProps>(function EChart(
  { option, height, ariaLabel, onClick, className },
  ref,
) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, undefined, { renderer: "canvas" });
    chart.current = c;
    c.on("click", (e) => clickRef.current?.(e as ECElementEvent));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true, lazyUpdate: false });
  }, [option]);

  useImperativeHandle(ref, () => ({
    toPng: (background: string) =>
      chart.current ? chart.current.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: background }) : null,
  }));

  return <div ref={el} role="img" aria-label={ariaLabel} className={className} style={{ height, width: "100%" }} />;
});

export const encodeHTML = (s: string) => echarts.format.encodeHTML(s);
