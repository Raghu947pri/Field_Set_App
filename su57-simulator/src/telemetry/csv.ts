/**
 * MODULE 10 — TELEMETRY: CSV export (RFC 4180).
 *
 * Layout:
 *   # key: value            ← metadata comment lines (read with pandas: comment='#')
 *   t [s],alt [m],...       ← header row: channel key + SI unit
 *   0,1234.5,...            ← one row per recorded sample; '.' decimal; NaN → empty field
 * Lines end with CRLF as RFC 4180 specifies. Fields containing a comma, double quote, CR or
 * LF are quoted and inner quotes doubled.
 */
import type { RecorderView } from './types';

export interface CsvOptions {
  /** Channel keys to export (default: all). The time channel 't' is always included first. */
  channels?: string[];
  /** Keep every Nth sample (default 1 = full rate). */
  decimate?: number;
}

const EOL = '\r\n';

export const CSV_DISCLAIMER =
  'Values are outputs of a flight simulator built on open-source data and labelled engineering estimates; ' +
  'they are not flight-test data of the real aircraft.';

/** Quote a field per RFC 4180 when needed. */
export function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Number → CSV text: '.' decimal, no thousands separators, ≤ 10 significant digits, NaN → ''. */
export function csvNumber(v: number): string {
  if (!Number.isFinite(v)) return '';
  if (Number.isInteger(v)) return String(v);
  return String(parseFloat(v.toPrecision(10)));
}

/** Metadata values go on comment lines: keep them on one line. */
function oneLine(s: string): string {
  return String(s).replace(/[\r\n]+/g, ' ').trim();
}

/** Ordered list of channel keys to export (validated; 't' first). */
export function exportKeys(rec: RecorderView, channels?: string[]): string[] {
  const all = rec.channels.map((c) => c.key);
  const wanted = channels && channels.length ? channels : all;
  const known = new Set(all);
  const out: string[] = [];
  if (known.has('t')) out.push('t');
  for (const k of wanted) {
    if (k === 't' || !known.has(k) || out.includes(k)) continue;
    out.push(k);
  }
  return out;
}

export function toCsv(rec: RecorderView, opts: CsvOptions = {}): string {
  const step = Math.max(1, Math.floor(opts.decimate ?? 1));
  const keys = exportKeys(rec, opts.channels);
  const defs = keys.map((k) => rec.channels.find((c) => c.key === k)!);
  const cols = keys.map((k) => rec.series(k));
  const n = rec.length;
  const rows = n > 0 ? Math.floor((n - 1) / step) + 1 : 0;
  const m = rec.meta;

  const lines: string[] = [];
  lines.push('# Su-57 flight dynamics simulator: flight data export');
  lines.push(`# scenario: ${oneLine(m.scenario)}`);
  lines.push(`# scenario_id: ${oneLine(m.scenarioId)}`);
  lines.push(`# started_at_local: ${oneLine(m.startedAtLocal)}`);
  lines.push(`# seed: ${m.seed}`);
  lines.push(`# dt_physics_s: ${csvNumber(m.dtPhysics)}`);
  lines.push(`# sample_rate_hz: ${csvNumber(m.sampleRate)}`);
  lines.push(`# export_decimation: ${step}`);
  lines.push(`# model_version: ${oneLine(m.modelVersion)}`);
  for (const note of m.notes) lines.push(`# note: ${oneLine(note)}`);
  lines.push(`# samples: ${rows}`);
  lines.push(`# channels: ${keys.length}`);
  lines.push(`# units: SI unless stated in the column header (angles in degrees as labelled)`);
  lines.push(`# disclaimer: ${CSV_DISCLAIMER}`);
  lines.push(`# read_with: pandas.read_csv(path, comment='#')`);
  lines.push(defs.map((d) => csvField(d.unit ? `${d.key} [${d.unit}]` : d.key)).join(','));

  const parts = new Array<string>(cols.length);
  for (let i = 0; i < n; i += step) {
    for (let j = 0; j < cols.length; j++) parts[j] = csvNumber(cols[j][i]);
    lines.push(parts.join(','));
  }
  return lines.join(EOL) + EOL;
}

/** Suggested file name using the local wall-clock time (not UTC). */
export function csvFileName(rec: RecorderView, suffix = '', now = new Date()): string {
  const p = (x: number) => String(x).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-` +
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const id = (rec.meta.scenarioId || 'session').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'session';
  return `su57-flight-${id}${suffix ? '-' + suffix : ''}-${stamp}.csv`;
}
