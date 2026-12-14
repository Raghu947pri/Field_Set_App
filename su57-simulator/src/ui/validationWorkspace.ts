/**
 * Validation workspace: runs the same checks as the Vitest suite (physics + solver checks) in a
 * Web Worker and shows every number with its method, reference and pass/fail verdict.
 */
import { PHYSICS_CHECKS } from '../validation/physicsChecks';
import { SOLVER_CHECKS } from '../validation/solverChecks';
import type { WorkerReply } from '../validation/worker';
import { clear, h } from './dom';

interface Result {
  id: string;
  title: string;
  method: string;
  reference: string;
  rows: Record<string, number | string>[];
  passed: boolean;
  summary: string;
}

const ALL = [
  ...PHYSICS_CHECKS.map((c) => ({ id: c.id, title: c.title, group: 'Flight-dynamics model' })),
  ...SOLVER_CHECKS.map((c) => ({ id: c.id, title: c.title, group: 'Aerodynamic solvers (VLM, panel, boundary layer)' })),
];

export class ValidationWorkspace {
  private root: HTMLElement;
  private cards = new Map<string, HTMLElement>();
  private worker: Worker | null = null;
  private runBtn: HTMLButtonElement;
  private summary = h('p', { class: 'lede' });
  private results = new Map<string, Result>();

  constructor(host: HTMLElement) {
    this.root = h('div', { class: 'ws-inner' });
    host.append(this.root);
    this.runBtn = h('button', { type: 'button', class: 'btn btn--primary', text: 'Run all checks' });
    this.runBtn.addEventListener('click', () => this.run(ALL.map((c) => c.id)));
    this.root.append(
      h('h2', { text: 'Validation and verification' }),
      h('p', { class: 'lede', text: 'Each check below is also executed by the automated unit-test suite (npm test). They verify the implementation against analytic solutions, standard tables, conservation laws and published aerodynamic theory. They do not validate the Su-57-specific parameters, which are open-source figures and engineering estimates.' }),
      h('div', { class: 'row' }, this.runBtn),
      this.summary,
    );
    let group = '';
    for (const c of ALL) {
      if (c.group !== group) {
        group = c.group;
        this.root.append(h('h3', { text: group, style: 'margin: 18px 0 8px; font-size: 14px' }));
      }
      const btn = h('button', { type: 'button', class: 'btn btn--small', text: 'Run' });
      btn.addEventListener('click', () => this.run([c.id]));
      const card = h('div', { class: 'check-card' }, h('div', { class: 'check-head' }, h('h3', { text: c.title }), h('div', { class: 'row' }, h('span', { class: 'pf pf--pending', text: 'not run' }), btn)), h('div', { class: 'check-body' }));
      this.cards.set(c.id, card);
      this.root.append(card);
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../validation/worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<WorkerReply>) => this.onMessage(e.data);
    }
    return this.worker;
  }

  run(ids: string[]): void {
    this.runBtn.disabled = true;
    for (const id of ids) this.setStatus(id, 'pending', 'queued');
    this.ensureWorker().postMessage({ type: 'run', ids });
  }

  private setStatus(id: string, kind: 'pending' | 'pass' | 'fail', text: string): void {
    const card = this.cards.get(id);
    const pf = card?.querySelector('.pf');
    if (pf) {
      pf.className = `pf pf--${kind}`;
      pf.textContent = text;
    }
  }

  private onMessage(m: WorkerReply): void {
    if (m.type === 'start') this.setStatus(m.id, 'pending', 'running…');
    else if (m.type === 'error') this.setStatus(m.id, 'fail', 'error');
    else if (m.type === 'result') {
      const r = m.result as Result;
      this.results.set(m.id, r);
      this.setStatus(m.id, r.passed ? 'pass' : 'fail', `${r.passed ? 'PASS' : 'FAIL'} · ${(m.ms / 1000).toFixed(1)} s`);
      const body = this.cards.get(m.id)?.querySelector('.check-body') as HTMLElement | null;
      if (body) {
        clear(body);
        body.append(h('p', { class: 'check-meta', text: `Method: ${r.method}. Reference: ${r.reference}.` }), h('p', { text: r.summary }));
        if (r.rows.length) {
          const cols = Object.keys(r.rows[0]);
          const t = h('table', { class: 'data-table' });
          t.append(h('tr', {}, ...cols.map((c) => h('th', { text: c }))));
          for (const row of r.rows) t.append(h('tr', {}, ...cols.map((c) => h('td', { class: typeof row[c] === 'number' ? 'n' : '', text: String(row[c] ?? '') }))));
          body.append(h('div', { class: 'scroll' }, t));
        }
      }
    } else if (m.type === 'done') {
      this.runBtn.disabled = false;
      const n = this.results.size;
      const pass = [...this.results.values()].filter((r) => r.passed).length;
      this.summary.textContent = `${pass} of ${n} checks passed (run in a background worker).`;
    }
  }
}
