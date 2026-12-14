// Small SVG line charts: one y-axis, recessive grid, 2px lines, direct labels at
// line ends, current-state marker, crosshair + tooltip, and a table view.

const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function niceTicks(lo, hi, n = 5) {
  if (!(hi > lo)) {
    hi = lo + 1;
  }
  const span = hi - lo;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const t0 = Math.ceil(lo / step - 1e-9) * step;
  const out = [];
  for (let t = t0; t <= hi + 1e-9 * span; t += step) out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
  return { ticks: out, step };
}

const fmt = (v, step) => {
  if (!Number.isFinite(v)) return '–';
  const d = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
  return v.toFixed(d).replace('-', '−');
};

export class LineChart {
  constructor(host, spec) {
    this.host = host;
    this.spec = spec;
    host.classList.add('chart');
    host.innerHTML = `<div class="chart-head"><div class="chart-title"></div><button type="button" class="ghost small tbl-btn" aria-pressed="false">Table</button></div><div class="chart-legend"></div><div class="chart-body"><svg role="img"></svg><div class="tip" hidden></div></div><div class="chart-table" hidden></div><p class="chart-note"></p>`;
    this.svg = host.querySelector('svg');
    this.tip = host.querySelector('.tip');
    this.tableEl = host.querySelector('.chart-table');
    this.btn = host.querySelector('.tbl-btn');
    this.btn.addEventListener('click', () => {
      const on = this.tableEl.hidden;
      this.tableEl.hidden = !on;
      host.querySelector('.chart-body').hidden = on;
      this.btn.setAttribute('aria-pressed', String(on));
      this.btn.textContent = on ? 'Chart' : 'Table';
      if (on) this.renderTable();
    });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(host);
    this.svg.addEventListener('pointermove', (e) => this.hover(e));
    this.svg.addEventListener('pointerleave', () => this.unhover());
    this.update(spec);
  }

  update(spec) {
    this.spec = { ...this.spec, ...spec };
    const s = this.spec;
    this.host.querySelector('.chart-title').textContent = s.title || '';
    this.host.querySelector('.chart-note').textContent = s.note || '';
    const lg = this.host.querySelector('.chart-legend');
    const ser = (s.series || []).filter((x) => x.points && x.points.length);
    lg.innerHTML = ser.length > 1 ? ser.map((x) => `<span><i style="background:${x.color}${x.dash ? ';opacity:.6' : ''}"></i>${esc(x.name)}</span>`).join('') : '';
    this.svg.setAttribute('aria-label', `${s.title || 'chart'}: ${ser.map((x) => x.name).join(', ')}`);
    this.draw();
    if (!this.tableEl.hidden) this.renderTable();
  }

  draw() {
    const s = this.spec;
    const W = Math.max(240, this.host.clientWidth);
    const H = s.height || 210;
    const m = { l: 52, r: s.rightPad ?? 74, t: 10, b: 38 };
    const svg = this.svg;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    const ser = (s.series || []).filter((x) => x.points && x.points.length);
    let xs = [];
    let ys = [];
    for (const x of ser) for (const [a, b] of x.points) if (Number.isFinite(a) && Number.isFinite(b)) {
      xs.push(a);
      ys.push(b);
    }
    if (s.marker && Number.isFinite(s.marker.y)) {
      xs.push(s.marker.x);
      ys.push(s.marker.y);
    }
    for (const r of s.refY || []) ys.push(r.y);
    if (!xs.length) {
      svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="ax">no data</text>`;
      return;
    }
    let [x0, x1] = s.xDomain || [Math.min(...xs), Math.max(...xs)];
    let y0 = s.yDomain ? s.yDomain[0] : Math.min(...ys);
    let y1 = s.yDomain ? s.yDomain[1] : Math.max(...ys);
    if (s.includeZero) {
      y0 = Math.min(y0, 0);
      y1 = Math.max(y1, 0);
    }
    const pad = (y1 - y0) * 0.08 || 0.5;
    if (!s.yDomain) {
      y0 -= pad;
      y1 += pad;
    }
    const xt = niceTicks(x0, x1, Math.max(3, Math.floor((W - m.l - m.r) / 70)));
    const yt = niceTicks(y0, y1, 4);
    const inv = !!s.invertY;
    const X = (v) => m.l + ((v - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
    const Y = (v) => (inv ? m.t + ((v - y0) / (y1 - y0 || 1)) * (H - m.t - m.b) : H - m.b - ((v - y0) / (y1 - y0 || 1)) * (H - m.t - m.b));
    this.geom = { X, Y, x0, x1, y0, y1, m, W, H, ser };
    let g = '';
    for (const t of yt.ticks) g += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${m.l - 6}" y="${Y(t) + 4}" text-anchor="end">${fmt(t, yt.step)}</text>`;
    for (const t of xt.ticks) g += `<text class="ax" x="${X(t)}" y="${H - m.b + 16}" text-anchor="middle">${fmt(t, xt.step)}</text>`;
    // zero line / baseline
    if (y0 < 0 && y1 > 0) g += `<line class="base" x1="${m.l}" x2="${W - m.r}" y1="${Y(0)}" y2="${Y(0)}"/>`;
    g += `<line class="base" x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}"/>`;
    for (const r of s.refX || []) if (r.x >= x0 && r.x <= x1) g += `<line class="ref" x1="${X(r.x)}" x2="${X(r.x)}" y1="${m.t}" y2="${H - m.b}"/><text class="ax" x="${X(r.x) + 4}" y="${m.t + 10}">${esc(r.label)}</text>`;
    for (const r of s.refY || []) g += `<line class="ref" x1="${m.l}" x2="${W - m.r}" y1="${Y(r.y)}" y2="${Y(r.y)}"/><text class="ax" x="${W - m.r + 4}" y="${Y(r.y) + 4}">${esc(r.label)}</text>`;
    g += `<text class="axt" x="${(m.l + W - m.r) / 2}" y="${H - 6}" text-anchor="middle">${esc(s.xLabel || '')}</text>`;
    g += `<text class="axt" transform="translate(12 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle">${esc(s.yLabel || '')}</text>`;
    // series
    const ends = [];
    for (const x of ser) {
      let d = '';
      let pen = false;
      for (const [a, b] of x.points) {
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
          pen = false;
          continue;
        }
        d += `${pen ? 'L' : 'M'}${X(a).toFixed(1)},${Y(b).toFixed(1)}`;
        pen = true;
      }
      g += `<path d="${d}" fill="none" style="stroke:${x.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${x.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
      const last = [...x.points].reverse().find(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
      if (last && ser.length > 1 && x.label !== false) ends.push({ y: Y(last[1]), x: X(last[0]), name: x.name });
    }
    // direct labels at line ends, de-collided
    ends.sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
    for (const e of ends) g += `<text class="lbl" x="${Math.min(e.x + 6, W - m.r + 6)}" y="${e.y + 4}">${esc(e.name)}</text>`;
    if (s.marker && Number.isFinite(s.marker.y) && s.marker.x >= x0 && s.marker.x <= x1) {
      const cx = X(s.marker.x), cy = Y(s.marker.y);
      g += `<circle cx="${cx}" cy="${cy}" r="5" class="mark"/><text class="lbl" x="${cx + 8}" y="${cy - 8}">${esc(s.marker.label || '')}</text>`;
    }
    g += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" visibility="hidden"/><g class="dots"></g><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
    svg.innerHTML = g;
  }

  hover(e) {
    const G = this.geom;
    if (!G) return;
    const r = this.svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * G.W;
    if (px < G.m.l || px > G.W - G.m.r) return this.unhover();
    const xv = G.x0 + ((px - G.m.l) / (G.W - G.m.l - G.m.r)) * (G.x1 - G.x0);
    const cross = this.svg.querySelector('.cross');
    cross.setAttribute('x1', px);
    cross.setAttribute('x2', px);
    cross.setAttribute('visibility', 'visible');
    const rows = [];
    let dots = '';
    for (const s of G.ser) {
      // interpolate along the series (sorted by x for this lookup)
      const pts = s.points.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
      let best = null;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [a0, b0] = pts[i];
        const [a1, b1] = pts[i + 1];
        if ((xv - a0) * (xv - a1) <= 0 && a1 !== a0) {
          const t = (xv - a0) / (a1 - a0);
          best = b0 + t * (b1 - b0);
          break;
        }
      }
      if (best === null) continue;
      rows.push(`<div><i style="background:${s.color}"></i>${esc(s.name)} <b>${(this.spec.fmtY || ((v) => v.toFixed(4)))(best)}</b></div>`);
      dots += `<circle cx="${G.X(xv)}" cy="${G.Y(best)}" r="4" style="fill:${s.color}" class="dot"/>`;
    }
    this.svg.querySelector('.dots').innerHTML = dots;
    if (!rows.length) return this.unhover();
    this.tip.hidden = false;
    this.tip.innerHTML = `<div class="tip-x">${esc(this.spec.xLabel || 'x')}: <b>${(this.spec.fmtX || ((v) => v.toFixed(2)))(xv)}</b></div>${rows.join('')}`;
    const tw = this.tip.offsetWidth;
    const left = px / G.W * r.width;
    this.tip.style.left = `${left + 12 + tw > r.width ? left - tw - 12 : left + 12}px`;
    this.tip.style.top = '8px';
  }

  unhover() {
    this.tip.hidden = true;
    const c = this.svg.querySelector('.cross');
    if (c) c.setAttribute('visibility', 'hidden');
    const d = this.svg.querySelector('.dots');
    if (d) d.innerHTML = '';
  }

  renderTable() {
    const s = this.spec;
    const ser = (s.series || []).filter((x) => x.points && x.points.length);
    const fx = s.fmtX || ((v) => v.toFixed(2));
    const fy = s.fmtY || ((v) => v.toFixed(4));
    const sameX = ser.every((x) => x.points.length === ser[0].points.length && x.points.every((p, i) => p[0] === ser[0].points[i][0]));
    let h = '<div class="scroll"><table><thead><tr>';
    if (sameX) {
      h += `<th>${esc(s.xLabel || 'x')}</th>${ser.map((x) => `<th>${esc(x.name)}</th>`).join('')}</tr></thead><tbody>`;
      ser[0].points.forEach((p, i) => {
        h += `<tr><td>${fx(p[0])}</td>${ser.map((x) => `<td>${Number.isFinite(x.points[i][1]) ? fy(x.points[i][1]) : '–'}</td>`).join('')}</tr>`;
      });
    } else {
      h += `<th>series</th><th>${esc(s.xLabel || 'x')}</th><th>${esc(s.yLabel || 'y')}</th></tr></thead><tbody>`;
      for (const x of ser) for (const p of x.points) h += `<tr><td>${esc(x.name)}</td><td>${fx(p[0])}</td><td>${fy(p[1])}</td></tr>`;
    }
    h += '</tbody></table></div>';
    this.tableEl.innerHTML = h;
  }
}
