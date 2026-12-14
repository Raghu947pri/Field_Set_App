// Main-thread client for the analysis engine: Web Worker from a blob URL, or an
// inline fallback (same code, run on the main thread) when workers are refused.
// Channels give "latest wins" semantics for interactive requests.

export function createEngineClient(workerSrc, onStatus) {
  let nextId = 1;
  const pending = new Map();
  let post = null;
  let mode = 'worker';

  const receive = (msg) => {
    const p = pending.get(msg.id);
    if (!p) return;
    if (msg.partial) {
      p.onPartial && p.onPartial(msg.partial);
      return;
    }
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error));
    else p.resolve(msg.result);
  };

  const startInline = () => {
    mode = 'inline';
    if (!globalThis.__aeroHandle) {
      const s = document.createElement('script');
      s.textContent = workerSrc;
      document.head.appendChild(s);
    }
    const h = globalThis.__aeroHandle;
    post = (msg) => setTimeout(() => h(msg, (m) => receive(m)), 0);
    onStatus && onStatus('inline');
  };

  try {
    const url = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = (e) => receive(e.data);
    w.onerror = (e) => {
      // a worker that fails to load: switch to inline and replay pending calls
      if (mode === 'worker') {
        e.preventDefault && e.preventDefault();
        w.terminate();
        const replay = [...pending.entries()];
        startInline();
        for (const [id, p] of replay) post({ id, method: p.method, params: p.params });
      }
    };
    post = (msg, tr) => w.postMessage(msg, tr || []);
    onStatus && onStatus('worker');
  } catch (e) {
    startInline();
  }

  const call = (method, params, opts = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject, onPartial: opts.onPartial, method, params });
      opts.onId && opts.onId(id);
      post({ id, method, params }, opts.transfer);
    });

  // latest-wins channel: at most one in flight, newest request replaces queued one
  const channels = new Map();
  const channel = (name, method, params, opts = {}) =>
    new Promise((resolve, reject) => {
      let ch = channels.get(name);
      if (!ch) channels.set(name, (ch = { busy: false, queued: null, currentId: null }));
      const job = { method, params, opts, resolve, reject };
      if (ch.busy) {
        if (ch.queued) ch.queued.resolve({ superseded: true });
        ch.queued = job;
        if (opts.cancelRunning && ch.currentId) post({ id: 0, method: 'cancel', params: { id: ch.currentId } });
        return;
      }
      run(ch, job);
    });
  const run = (ch, job) => {
    ch.busy = true;
    call(job.method, job.params, { ...job.opts, onId: (id) => (ch.currentId = id) })
      .then(job.resolve, job.reject)
      .finally(() => {
        ch.busy = false;
        ch.currentId = null;
        const q = ch.queued;
        ch.queued = null;
        if (q) run(ch, q);
      });
  };
  return { call, channel, get mode() { return mode; } };
}
