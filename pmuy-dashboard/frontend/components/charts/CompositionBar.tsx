// Tall segmented bar (one whole split into parts) drawn in HTML so it
// renders on the server. Each block shows its share when it fits; every
// block is focusable and named (name, amount, share) so nothing is
// hover-only. Colours: the validated 4-step ordinal ramp, urban -> remote,
// applied with light-dark() so the server needs no scheme.
import { fmtNum } from "@/lib/format";
import { PALETTES } from "@/lib/palette";

export interface Part {
  key: string;
  label: string;
  value: number;
}

export function CompositionBar({ parts, unit, caption }: { parts: Part[]; unit: string; caption: string }) {
  const total = parts.reduce((s, p) => s + (p.value || 0), 0);
  const L = PALETTES.light.ordinal4;
  const D = PALETTES.dark.ordinal4;
  // Label ink inside a fill, chosen by the fill's luminance (WCAG contrast >= 4.5:1).
  const inkL = ["#14181d", "#14181d", "#ffffff", "#ffffff"];
  const inkD = ["#ffffff", "#14181d", "#14181d", "#14181d"];
  return (
    <figure className="flex flex-col gap-2">
      <div role="list" aria-label={caption} className="flex h-7 w-full gap-[2px] overflow-hidden">
        {parts.map((p, i) => {
          const share = total ? (p.value / total) * 100 : 0;
          if (share <= 0) return null;
          const name = `${p.label}: ${fmtNum(p.value)} ${unit} (${share.toFixed(1)}%)`;
          return (
            <div
              key={p.key}
              role="listitem"
              tabIndex={0}
              aria-label={name}
              title={name}
              className="flex min-w-[3px] items-center rounded-[4px] px-1.5 text-[0.6875rem] font-medium outline-offset-1"
              style={{
                width: `${share}%`,
                background: `light-dark(${L[i]}, ${D[i]})`,
                color: `light-dark(${inkL[i]}, ${inkD[i]})`,
              }}
            >
              {share >= 11 ? `${share.toFixed(0)}%` : ""}
            </div>
          );
        })}
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        {parts.map((p, i) => (
          <span key={p.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: `light-dark(${L[i]}, ${D[i]})` }} />
            {p.label} <span className="num text-ink">{fmtNum(p.value)}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Minimal sparkline: de-emphasis line, last point in the accent. */
export function Sparkline({ values, label, width = 120, height = 32 }: { values: number[]; label: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [
    (i / (values.length - 1)) * (width - 6) + 3,
    height - 3 - ((v - min) / span) * (height - 6),
  ]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="overflow-visible">
      <path d={d} fill="none" stroke="var(--ink-3)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={3.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
    </svg>
  );
}
