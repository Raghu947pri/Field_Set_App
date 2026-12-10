// Server-rendered trend line for a stat tile: de-emphasis line, accent end
// point, first and last values printed (nothing gated behind hover).
import { fmtNum } from "@/lib/format";

export interface TrendPoint {
  label: string;
  value: number;
}

export function TrendLine({ points, unit, decimals = 1, ariaLabel }: { points: TrendPoint[]; unit: string; decimals?: number; ariaLabel: string }) {
  if (points.length < 2) return null;
  const vals = points.map((p) => p.value);
  const min = 0;
  const max = Math.max(...vals) * 1.05;
  const W = 100;
  const H = 40;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * W, H - ((p.value - min) / (max - min)) * H] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join("");
  const area = `${line}L${W},${H}L0,${H}Z`;
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <figure className="flex flex-col gap-1">
      <div className="relative h-24 w-full">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label={ariaLabel}>
          <path d={area} fill="var(--accent)" opacity={0.08} />
          <path d={line} fill="none" stroke="var(--ink-3)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <span
          aria-hidden="true"
          className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-accent"
          style={{ left: "100%", top: `${(xy[xy.length - 1][1] / H) * 100}%` }}
        />
      </div>
      <figcaption className="flex justify-between gap-3 text-[0.6875rem] text-ink-3">
        <span><span className="num text-ink-2">{fmtNum(first.value, decimals)} {unit}</span> · {first.label}</span>
        <span className="text-right"><span className="num text-ink-2">{fmtNum(last.value, decimals)} {unit}</span> · {last.label}</span>
      </figcaption>
    </figure>
  );
}
