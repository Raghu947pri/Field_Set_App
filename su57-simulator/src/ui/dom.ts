/** Tiny DOM helpers (no framework). Text content is always set with textContent. */

type Attrs = Record<string, string | number | boolean | undefined | null | EventListener>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Segmented button group; returns a setter for the selected value. */
export function segmented<T extends string>(host: HTMLElement, items: { id: T; label: string; title?: string }[], onPick: (id: T) => void): (id: T) => void {
  clear(host);
  const btns = items.map((it) => {
    const b = h('button', { type: 'button', 'aria-pressed': 'false', title: it.title ?? it.label, text: it.label });
    b.addEventListener('click', () => onPick(it.id));
    host.append(b);
    return { id: it.id, b };
  });
  return (id: T) => {
    for (const x of btns) x.b.setAttribute('aria-pressed', String(x.id === id));
  };
}

/** Labelled range slider with live value. */
export function slider(opts: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format?: (v: number) => string;
  onInput: (v: number) => void;
}): { el: HTMLElement; set: (v: number) => void } {
  const id = `sl-${Math.random().toString(36).slice(2, 9)}`;
  const out = h('output', { for: id });
  const input = h('input', { type: 'range', id, min: opts.min, max: opts.max, step: opts.step, value: opts.value });
  const fmt = opts.format ?? ((v: number) => String(v));
  out.textContent = fmt(opts.value);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    opts.onInput(v);
  });
  const el = h('div', { class: 'field' }, h('label', { for: id, text: opts.label }), out, input);
  return {
    el,
    set: (v: number) => {
      input.value = String(v);
      out.textContent = fmt(v);
    },
  };
}

export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): { el: HTMLElement; set: (v: boolean) => void } {
  const input = h('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('label', { class: 'check' }, input, label);
  return { el, set: (v: boolean) => (input.checked = v) };
}

export function select<T extends string>(label: string, options: { value: T; label: string }[], value: T, onChange: (v: T) => void): { el: HTMLElement; set: (v: T) => void } {
  const id = `se-${Math.random().toString(36).slice(2, 9)}`;
  const s = h('select', { id });
  for (const o of options) {
    const opt = h('option', { value: o.value, text: o.label });
    if (o.value === value) opt.selected = true;
    s.append(opt);
  }
  s.addEventListener('change', () => onChange(s.value as T));
  return { el: h('div', { class: 'field' }, h('label', { for: id, text: label }), s), set: (v: T) => (s.value = v) };
}

/** Cooperative yield to keep the UI responsive during long work. */
export function yieldToMain(): Promise<void> {
  const sch = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (sch?.yield) return sch.yield();
  return new Promise((r) => setTimeout(r, 0));
}
