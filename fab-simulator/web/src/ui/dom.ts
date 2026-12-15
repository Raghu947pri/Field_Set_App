// Tiny DOM helpers and formatters (no UI framework, to keep the client dependency-light).
import type { ParamDict, Provenance } from '../types';

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string | number | boolean | EventListener> = {}, ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (typeof v === 'boolean') { if (v) el.setAttribute(k, ''); }
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c);
  return el;
}

export function esc(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function fmt(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return Math.round(v).toLocaleString('en-US');
  return v.toFixed(digits);
}

export function pct(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined ? '–' : (v * 100).toFixed(digits) + '%';
}

export function simDays(t: number): string {
  const d = Math.floor(t / 86400);
  const hh = Math.floor((t % 86400) / 3600);
  const mm = Math.floor((t % 3600) / 60);
  return `day ${d} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const PROV_SHORT: Record<Provenance, string> = { REAL: 'R', ESTIMATED: 'E', SIMPLIFIED: 'S', FICTIONAL: 'F' };

export function provBadge(p: Provenance, title = ''): string {
  return `<span class="prov prov-${p}" title="${esc(p + (title ? ': ' + title : ''))}">${PROV_SHORT[p]}</span>`;
}

export function paramRow(name: string, p: ParamDict): string {
  const val = typeof p.value === 'number' ? (Math.abs(p.value) < 1e-3 || Math.abs(p.value) >= 1e6 ? p.value.toExponential(2) : String(+p.value.toFixed(4))) : esc(p.value);
  const src = p.source ? ` · ${esc(p.source)}` : '';
  return `<tr><td>${esc(name.replace(/_/g, ' '))}</td><td class="num">${val} <span class="unit">${esc(p.unit)}</span></td>` +
    `<td>${provBadge(p.provenance, (p.note ?? '') + src)}</td></tr>`;
}
