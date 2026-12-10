// Shared ECharts option fragments: hairline solid grid, recessive axes,
// text in text tokens, tooltip with values first and line keys.
import type { ChartPalette } from "@/lib/palette";

export const FONT = '"IBM Plex Sans Variable", ui-sans-serif, system-ui, sans-serif';

export function baseText(p: ChartPalette) {
  return { color: p.ink2, fontFamily: FONT, fontSize: 11 };
}

export function grid(extra: Record<string, unknown> = {}) {
  return {
    left: 8,
    right: 16,
    top: 16,
    bottom: 8,
    outerBoundsMode: "same",
    outerBoundsContain: "axisLabel",
    ...extra,
  };
}

export function valueAxis(p: ChartPalette, formatter: (v: number) => string, extra: Record<string, unknown> = {}) {
  return {
    type: "value",
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: p.grid, width: 1, type: "solid" } },
    axisLabel: { ...baseText(p), formatter },
    ...extra,
  };
}

export function categoryAxis(p: ChartPalette, extra: Record<string, unknown> = {}) {
  return {
    type: "category",
    axisLine: { lineStyle: { color: p.axis, width: 1 } },
    axisTick: { show: false },
    splitLine: { show: false },
    axisLabel: { ...baseText(p) },
    ...extra,
  };
}

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/** Time axis with plain year ticks (no emphasised year boundaries, no month ticks). */
export function timeAxis(p: ChartPalette, extra: Record<string, unknown> = {}) {
  return {
    type: "time",
    minInterval: YEAR_MS,
    axisLine: { lineStyle: { color: p.axis, width: 1 } },
    axisTick: { show: false },
    splitLine: { show: false },
    axisLabel: { ...baseText(p), hideOverlap: true, formatter: (v: number) => String(new Date(v).getUTCFullYear()) },
    ...extra,
  };
}

export function tooltip(p: ChartPalette, extra: Record<string, unknown> = {}) {
  return {
    backgroundColor: p.surface,
    borderColor: p.axis,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: p.ink, fontFamily: FONT, fontSize: 12 },
    extraCssText: "box-shadow:0 4px 16px rgba(0,0,0,.18);border-radius:8px;",
    confine: true,
    ...extra,
  };
}

/** One tooltip row: line key in the series colour, value first, label second. */
export function tipRow(color: string, value: string, label: string, p: ChartPalette, enc: (s: string) => string) {
  return (
    `<div style="display:flex;align-items:center;gap:8px;line-height:1.5">` +
    `<span style="display:inline-block;width:12px;height:2px;border-radius:1px;background:${color}"></span>` +
    `<span style="font-weight:600;color:${p.ink};font-variant-numeric:tabular-nums">${enc(value)}</span>` +
    `<span style="color:${p.ink2}">${enc(label)}</span></div>`
  );
}

export function tipTitle(title: string, p: ChartPalette, enc: (s: string) => string) {
  return `<div style="font-size:11px;color:${p.ink2};margin-bottom:4px">${enc(title)}</div>`;
}

export function legend(p: ChartPalette, extra: Record<string, unknown> = {}) {
  return {
    top: 0,
    left: 0,
    itemWidth: 14,
    itemHeight: 3,
    itemGap: 14,
    icon: "roundRect",
    textStyle: { color: p.ink2, fontFamily: FONT, fontSize: 11 },
    inactiveColor: p.axis,
    ...extra,
  };
}
