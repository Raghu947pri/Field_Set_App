/**
 * MODULE 10 — TELEMETRY: getting exported files out of the page.
 *
 * Order of preference:
 *  1. The hosting page's `downloads` capability (claude.ai artifact runtime), when present:
 *     `await claude.use('downloads')` → `dl.save({ filename, data })`. Resolved once, lazily,
 *     and cached; callers never wait more than 1.5 s for it.
 *  2. A Blob + `<a download>` link (works when the app is served normally; a sandboxed viewer
 *     may silently ignore it, so the UI also offers Copy).
 * `copyText` copies to the clipboard with a textarea/execCommand fallback.
 */

export type SaveResult = 'saved' | 'downloaded' | 'failed';

interface DownloadsNs {
  save(opts: { filename: string; data: string | Blob }): Promise<unknown>;
}

interface ClaudeHost {
  use(name: string): Promise<unknown>;
}

let downloadsPromise: Promise<DownloadsNs | null> | null = null;
let downloadsResolved: DownloadsNs | null | undefined; // undefined = not settled yet

function host(): ClaudeHost | null {
  if (typeof window === 'undefined') return null;
  const c = (window as unknown as { claude?: { use?: unknown } }).claude;
  return c && typeof c.use === 'function' ? (c as ClaudeHost) : null;
}

/** Start resolving the host `downloads` capability (idempotent, non-blocking). */
export function primeDownloads(): void {
  if (downloadsPromise) return;
  const h = host();
  if (!h) {
    downloadsPromise = Promise.resolve(null);
    downloadsResolved = null;
    return;
  }
  downloadsPromise = h
    .use('downloads')
    .then((ns) => {
      const ok = ns && typeof (ns as DownloadsNs).save === 'function' ? (ns as DownloadsNs) : null;
      downloadsResolved = ok;
      return ok;
    })
    .catch(() => {
      downloadsResolved = null;
      return null;
    });
}

/** The capability if available within `timeoutMs` (default 1.5 s), else null. */
async function getDownloads(timeoutMs = 1500): Promise<DownloadsNs | null> {
  primeDownloads();
  if (downloadsResolved !== undefined) return downloadsResolved;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((res) => {
    timer = setTimeout(() => res(null), timeoutMs);
  });
  try {
    return await Promise.race([downloadsPromise!, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True when the host page offers a downloads capability (as far as is known right now). */
export function hostDownloadsAvailable(): boolean | undefined {
  return downloadsResolved === undefined ? undefined : downloadsResolved !== null;
}

/**
 * Save text as a file. Call from a click/key handler (user activation).
 * 'saved' → host capability accepted it; 'downloaded' → browser download was started;
 * 'failed' → declined or impossible (offer Copy instead).
 */
export async function saveTextFile(filename: string, text: string, mime = 'text/csv'): Promise<SaveResult> {
  const dl = await getDownloads();
  if (dl) {
    try {
      await dl.save({ filename, data: text });
      return 'saved';
    } catch {
      return 'failed';
    }
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') return 'failed';
  try {
    const blob = new Blob([text], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}

/** Copy text to the clipboard. Call from a click/key handler. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  try {
    ta.select();
    // execCommand is deprecated but remains the only synchronous fallback.
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    ta.remove();
  }
}

/** Human-readable byte size. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
