// Transparent ranking and composite-index arithmetic. Everything shown in the
// UI as a rank or score is computed by these functions, and the methodology
// page prints the same formulas.
import type { Direction } from "./types";

export interface RankInput {
  code: string;
  value: number | null;
}

export interface RankResult {
  code: string;
  value: number | null;
  rank: number | null;
  of: number;
}

/**
 * Competition ranking ("1224"): rank 1 = best. For direction "up" a higher
 * value is better, for "down" a lower value is better; "neutral" metrics are
 * ranked high-to-low and the UI calls that order "position", not performance.
 * States without a value are left unranked.
 */
export function rank(rows: RankInput[], direction: Direction): RankResult[] {
  const valid = rows.filter((r) => r.value !== null && Number.isFinite(r.value));
  const sorted = [...valid].sort((a, b) => (direction === "down" ? a.value! - b.value! : b.value! - a.value!));
  const ranks = new Map<string, number>();
  sorted.forEach((r, i) => {
    const prev = sorted[i - 1];
    ranks.set(r.code, prev && prev.value === r.value ? ranks.get(prev.code)! : i + 1);
  });
  return rows.map((r) => ({ code: r.code, value: r.value, rank: ranks.get(r.code) ?? null, of: valid.length }));
}

export interface CompositeComponent {
  id: string;
  weight: number;
  direction: Direction;
}

export interface CompositeRow {
  code: string;
  score: number | null;
  parts: Record<string, number | null>;
  missing: string[];
}

/**
 * Composite score = sum(w_i * n_i) / sum(w_i) * 100, where n_i is the min-max
 * normalised value of component i across all States with data:
 *   n_i = (x - min) / (max - min)            for direction "up"
 *   n_i = (max - x) / (max - min)            for direction "down"
 * A State missing any selected component gets no score (no imputation).
 */
export function composite(
  values: Record<string, Record<string, number | null>>,
  components: CompositeComponent[],
): CompositeRow[] {
  const active = components.filter((c) => c.weight > 0);
  const ranges = new Map<string, { min: number; max: number }>();
  for (const c of active) {
    const xs = Object.values(values).map((v) => v[c.id]).filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
    ranges.set(c.id, { min: Math.min(...xs), max: Math.max(...xs) });
  }
  const wsum = active.reduce((s, c) => s + c.weight, 0);
  return Object.entries(values).map(([code, v]) => {
    const parts: Record<string, number | null> = {};
    const missing: string[] = [];
    let acc = 0;
    for (const c of active) {
      const x = v[c.id];
      const r = ranges.get(c.id)!;
      if (x === null || x === undefined || !Number.isFinite(x)) {
        parts[c.id] = null;
        missing.push(c.id);
        continue;
      }
      const span = r.max - r.min;
      const n = span === 0 ? 1 : c.direction === "down" ? (r.max - x) / span : (x - r.min) / span;
      parts[c.id] = n;
      acc += c.weight * n;
    }
    const score = active.length && !missing.length && wsum > 0 ? (acc / wsum) * 100 : null;
    return { code, score, parts, missing };
  });
}

/** Quantile class breaks for a choropleth (k classes, k-1 inner breaks). */
export function quantileBreaks(values: number[], k = 5): number[] {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length < 2) return [];
  const breaks: number[] = [];
  for (let i = 1; i < k; i++) {
    const p = (i / k) * (xs.length - 1);
    const lo = Math.floor(p);
    const hi = Math.ceil(p);
    breaks.push(xs[lo] + (xs[hi] - xs[lo]) * (p - lo));
  }
  return breaks.filter((b, i) => i === 0 || b > breaks[i - 1]);
}

export function classOf(value: number, breaks: number[]): number {
  let c = 0;
  while (c < breaks.length && value > breaks[c]) c++;
  return c;
}
