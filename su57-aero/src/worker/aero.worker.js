// Worker entry: message RPC around Engine. Also usable inline (main thread
// fallback) through globalThis.__aeroHandle when workers are unavailable.
import { Engine } from './engine.js';

const engine = new Engine();
const cancelled = new Set();

function transfers(obj, out = new Set(), depth = 0) {
  if (!obj || depth > 6) return out;
  if (obj instanceof ArrayBuffer) out.add(obj);
  else if (ArrayBuffer.isView(obj)) {
    if (obj.byteOffset === 0 && obj.byteLength === obj.buffer.byteLength) out.add(obj.buffer);
  } else if (Array.isArray(obj)) {
    for (const v of obj) if (v && typeof v === 'object') transfers(v, out, depth + 1);
  } else if (typeof obj === 'object') {
    for (const k in obj) {
      const v = obj[k];
      if (v && typeof v === 'object') transfers(v, out, depth + 1);
    }
  }
  return out;
}

async function handle(msg, post) {
  const { id, method, params } = msg;
  if (method === 'cancel') {
    cancelled.add(params.id);
    return;
  }
  try {
    let result;
    if (method === 'streamlines') {
      result = await engine.streamlines(params, (part) => post({ id, partial: part }, [...transfers(part)]), () => cancelled.has(id));
    } else if (typeof engine[method] === 'function') {
      result = await engine[method](params || {});
    } else throw new Error('unknown method ' + method);
    cancelled.delete(id);
    post({ id, result }, [...transfers(result)]);
  } catch (e) {
    post({ id, error: String((e && e.message) || e), stack: e && e.stack });
  }
}

const inWorker = typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;
if (inWorker) self.onmessage = (e) => handle(e.data, (m, tr) => self.postMessage(m, tr || []));
globalThis.__aeroHandle = handle;
