// Number and date formatting. Deterministic (no locale/time-zone dependence)
// so server and client render identical text. Indian digit grouping
// (10,57,17,531) and lakh/crore units are the default, as in the sources.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Groups an integer string the Indian way: 1,23,45,678. */
function groupIndian(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** Full number with Indian grouping and fixed decimals. */
export function fmtNum(n: number | null | undefined, decimals = 0): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const neg = n < 0;
  const fixed = Math.abs(n).toFixed(decimals);
  const [i, d] = fixed.split(".");
  return `${neg ? "−" : ""}${groupIndian(i)}${d ? `.${d}` : ""}`;
}

/** Compact Indian units: 10.57 crore, 24.43 lakh, 25,630. */
export function fmtCompact(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(digits)} crore`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(digits)} lakh`;
  return `${sign}${fmtNum(a, a < 100 && a % 1 !== 0 ? 1 : 0)}`;
}

/** Short axis ticks in Indian units: 10 Cr, 25 L, and grouped digits below a lakh (15,000). */
export function fmtAxis(n: number): string {
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  if (a >= 1e7) return `${s}${trim(a / 1e7)} Cr`;
  if (a >= 1e5) return `${s}${trim(a / 1e5)} L`;
  return `${s}${fmtNum(a, a % 1 === 0 ? 0 : 1)}`;
}

function trim(v: number): string {
  return v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1).replace(/\.0$/, "") : v.toFixed(2).replace(/\.?0+$/, "");
}

export function fmtPct(n: number | null | undefined, decimals = 1, signed = false): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const s = signed && n > 0 ? "+" : n < 0 ? "−" : "";
  return `${s}${Math.abs(n).toFixed(decimals)}%`;
}

export function fmtSigned(n: number | null | undefined, decimals = 0): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `${n > 0 ? "+" : ""}${fmtNum(n, decimals)}`;
}

export function fmtRs(n: number | null | undefined, decimals = 0): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `₹${fmtNum(n, decimals)}`;
}

/** "2026-10-01" -> "1 Oct 2026". */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  return d ? `${Number(d)} ${MONTHS[Number(mo) - 1]} ${y}` : `${MONTHS[Number(mo) - 1]} ${y}`;
}

/** "2026-10-01" -> "01.10.2026" (the convention PPAC uses). */
export function fmtDateDots(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** Fiscal year ending in March of `year`: 2026 -> "FY 2025-26". */
export function fyEnding(year: number): string {
  return `FY ${year - 1}-${String(year).slice(-2)}`;
}

/** Formats a value according to the unit used in the indicator catalogue. */
export function fmtValue(value: number | null | undefined, unit: string, opts: { compact?: boolean } = {}): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const u = unit.toLowerCase();
  if (u === "%" || u.startsWith("% ")) return fmtPct(value, value !== 0 && Math.abs(value) < 1 ? 2 : 1);
  if (u.startsWith("rs") || u === "₹") return fmtRs(value, value % 1 === 0 ? 0 : 1);
  if (u === "kg" || u.startsWith("kg")) return `${fmtNum(value, 1)} kg`;
  if (u === "tmt") return `${fmtNum(value, 1)} TMT`;
  if (opts.compact && Math.abs(value) >= 1e5) return fmtCompact(value);
  const a = Math.abs(value);
  const decimals = value % 1 === 0 ? 0 : a < 10 ? 2 : a < 1000 ? 1 : 0;
  return fmtNum(value, decimals);
}

export function unitSuffix(unit: string): string {
  const u = unit.toLowerCase();
  if (u === "%" || u.startsWith("rs") || u === "kg" || u === "tmt") return "";
  return unit;
}
