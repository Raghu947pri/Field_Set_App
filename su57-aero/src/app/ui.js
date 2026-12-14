// Small DOM helpers for the control panels.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// number formatting with a real minus sign
export function num(v, d = 3) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const s = v.toFixed(d);
  return (s.startsWith('-') && /[1-9]/.test(s) ? '−' + s.slice(1) : s.replace(/^-/, ''));
}
export function sig(v, n = 3) {
  if (!Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const d = Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(v))));
  return num(v, Math.min(d, 6));
}
const decimals = (step) => (step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)));

export function h(tag, attrs = {}, html = '') {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  if (html) e.innerHTML = html;
  return e;
}

// Slider + numeric input bound together. onInput(v, final) fires while dragging
// (final=false) and on commit (final=true).
export function slider(host, o) {
  const d = o.decimals ?? decimals(o.step);
  const row = h('div', { class: 'ctl' });
  row.innerHTML = `<label for="${o.id}">${esc(o.label)}${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</label>
<input type="range" id="${o.id}" min="${o.min}" max="${o.max}" step="${o.step}" value="${o.value}">
<input type="number" id="${o.id}-n" aria-label="${esc(o.label)}${o.unit ? ' (' + esc(o.unit) + ')' : ''}" min="${o.numMin ?? o.min}" max="${o.numMax ?? o.max}" step="${o.step}" value="${(+o.value).toFixed(d)}">`;
  host.appendChild(row);
  const r = row.querySelector('input[type=range]');
  const n = row.querySelector('input[type=number]');
  const api = {
    row,
    get value() {
      return +n.value;
    },
    set(v) {
      r.value = v;
      n.value = (+v).toFixed(d);
    },
    setRange(min, max) {
      r.min = min;
      r.max = max;
    },
    disable(on) {
      r.disabled = n.disabled = !!on;
    },
  };
  r.addEventListener('input', () => {
    n.value = (+r.value).toFixed(d);
    o.onInput(+r.value, false);
  });
  r.addEventListener('change', () => o.onInput(+r.value, true));
  n.addEventListener('change', () => {
    let v = +n.value;
    if (!Number.isFinite(v)) v = +r.value;
    v = clamp(v, o.numMin ?? o.min, o.numMax ?? o.max);
    api.set(v);
    o.onInput(v, true);
  });
  return api;
}

export function check(host, o) {
  const lab = h('label', { class: 'check' });
  lab.innerHTML = `<input type="checkbox" id="${o.id}"${o.value ? ' checked' : ''}><span>${esc(o.label)}</span>${o.badge ? `<span class="badge ${o.badgeClass || ''} b">${esc(o.badge)}</span>` : ''}`;
  host.appendChild(lab);
  const c = lab.querySelector('input');
  c.addEventListener('change', () => o.onChange(c.checked));
  return {
    el: lab,
    input: c,
    get value() {
      return c.checked;
    },
    set(v) {
      c.checked = !!v;
    },
  };
}

export function select(host, o) {
  const row = h('div', { class: 'ctl two' });
  row.innerHTML = `<label for="${o.id}">${esc(o.label)}</label><select id="${o.id}">${o.options.map(([v, t]) => `<option value="${esc(v)}"${v === o.value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  host.appendChild(row);
  const s = row.querySelector('select');
  s.addEventListener('change', () => o.onChange(s.value));
  return {
    row,
    el: s,
    get value() {
      return s.value;
    },
    set(v) {
      s.value = v;
    },
    setOptions(opts, v) {
      s.innerHTML = opts.map(([a, t]) => `<option value="${esc(a)}">${esc(t)}</option>`).join('');
      if (v !== undefined) s.value = v;
    },
  };
}

// Segmented buttons. items: [[value, text, title?]]
export function segmented(host, o) {
  const g = h('div', { class: 'seg', role: 'group', 'aria-label': o.label });
  g.innerHTML = o.items.map(([v, t, title]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${v === o.value}"${title ? ` title="${esc(title)}"` : ''}>${esc(t)}</button>`).join('');
  host.appendChild(g);
  const set = (v) => {
    for (const b of g.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === v));
  };
  g.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    set(b.dataset.v);
    o.onChange(b.dataset.v);
  });
  return { el: g, set };
}

export function button(host, text, onClick, cls = 'ghost', attrs = {}) {
  const b = h('button', { type: 'button', class: cls, ...attrs }, '');
  b.textContent = text;
  b.addEventListener('click', onClick);
  host.appendChild(b);
  return b;
}

export function heading(host, text, tag = 'h2', badge = null) {
  const e = h(tag);
  e.textContent = text;
  if (badge) {
    const b = h('span', { class: `badge ${badge[1] || ''}` });
    b.textContent = badge[0];
    b.style.marginLeft = '8px';
    b.style.verticalAlign = 'middle';
    e.appendChild(b);
  }
  host.appendChild(e);
  return e;
}

export function note(host, text, cls = 'note') {
  const p = h('p', { class: cls });
  p.textContent = text;
  host.appendChild(p);
  return p;
}

// Key-value grid: items [[label, valueText]]
export function kvGrid(host, cls = '') {
  const g = h('div', { class: `kv ${cls}` });
  host.appendChild(g);
  return {
    el: g,
    set(items) {
      g.innerHTML = items.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
    },
  };
}

// Simple table from rows of text cells; first column left-aligned.
export function table(host, head, rows, caption) {
  const w = h('div', { class: 'scroll' });
  w.innerHTML = `<table>${caption ? `<caption class="note" style="text-align:left">${esc(caption)}</caption>` : ''}<thead><tr>${head.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row" style="font-weight:500;color:inherit;text-align:left">${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>`;
  host.replaceChildren(w);
  return w;
}

export function debounce(fn, ms) {
  let t = 0;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
