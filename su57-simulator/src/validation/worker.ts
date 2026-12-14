/**
 * Web Worker that runs the validation checks off the main thread so the UI stays responsive.
 */
import { PHYSICS_CHECKS } from './physicsChecks';
import { SOLVER_CHECKS } from './solverChecks';

export type WorkerRequest = { type: 'run'; ids: string[] };
export type WorkerReply =
  | { type: 'start'; id: string }
  | { type: 'result'; id: string; result: unknown; ms: number }
  | { type: 'error'; id: string; message: string }
  | { type: 'done' };

const all = [
  ...PHYSICS_CHECKS.map((c) => ({ id: c.id, run: c.run })),
  ...SOLVER_CHECKS.map((c) => ({ id: c.id, run: c.run })),
];

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  if (e.data.type !== 'run') return;
  for (const id of e.data.ids) {
    const c = all.find((x) => x.id === id);
    if (!c) continue;
    (self as unknown as Worker).postMessage({ type: 'start', id } satisfies WorkerReply);
    const t0 = performance.now();
    try {
      const result = c.run();
      (self as unknown as Worker).postMessage({ type: 'result', id, result, ms: performance.now() - t0 } satisfies WorkerReply);
    } catch (err) {
      (self as unknown as Worker).postMessage({ type: 'error', id, message: String(err) } satisfies WorkerReply);
    }
  }
  (self as unknown as Worker).postMessage({ type: 'done' } satisfies WorkerReply);
};
