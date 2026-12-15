// Minimal canvas time-series chart for the dashboards.

export interface ChartOptions {
  title: string;
  unit?: string;
  color?: string;
  digits?: number;
  min?: number;
  max?: number;
}

export class LineChart {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private valueEl: HTMLSpanElement;

  constructor(private opts: ChartOptions) {
    this.el = document.createElement('div');
    this.el.className = 'chart';
    const head = document.createElement('div');
    head.className = 'chart-head';
    head.innerHTML = `<span>${opts.title}</span>`;
    this.valueEl = document.createElement('span');
    this.valueEl.className = 'chart-value';
    head.append(this.valueEl);
    this.canvas = document.createElement('canvas');
    this.el.append(head, this.canvas);
  }

  draw(points: [number, number][]): void {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 260;
    const hgt = this.canvas.clientHeight || 90;
    this.canvas.width = w * dpr;
    this.canvas.height = hgt * dpr;
    const g = this.canvas.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, hgt);
    const last = points.length ? points[points.length - 1][1] : null;
    this.valueEl.textContent = last === null ? '–' : `${last.toFixed(this.opts.digits ?? 1)} ${this.opts.unit ?? ''}`;
    if (points.length < 2) {
      g.fillStyle = '#6b7a8c';
      g.font = '11px sans-serif';
      g.fillText('collecting data…', 8, hgt / 2);
      return;
    }
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const dataMin = Math.min(...ys);
    let lo = this.opts.min ?? dataMin;
    let hi = this.opts.max ?? Math.max(...ys);
    if (hi - lo < 1e-9) { const d = Math.max(Math.abs(hi) * 0.01, 1e-3); hi += d; lo -= d; }
    const pad = (hi - lo) * 0.08;
    lo -= this.opts.min === undefined ? pad : 0;
    hi += this.opts.max === undefined ? pad : 0;
    if (this.opts.min === undefined && dataMin >= 0) lo = Math.max(lo, 0); // non-negative series never show negative axes
    const decimals = Math.max(0, Math.min(4, Math.ceil(-Math.log10(hi - lo)) + 1));
    const x0 = xs[0];
    const x1 = xs[xs.length - 1] || x0 + 1;
    const L = 34, R = 6, T = 6, B = 16;
    const sx = (x: number) => L + ((x - x0) / Math.max(x1 - x0, 1)) * (w - L - R);
    const sy = (y: number) => T + (1 - (y - lo) / (hi - lo)) * (hgt - T - B);
    g.strokeStyle = '#2a3646';
    g.lineWidth = 1;
    g.font = '10px sans-serif';
    g.fillStyle = '#7f8ea3';
    for (let i = 0; i <= 2; i++) {
      const y = lo + ((hi - lo) * i) / 2;
      g.beginPath(); g.moveTo(L, sy(y)); g.lineTo(w - R, sy(y)); g.stroke();
      g.fillText(Math.abs(y) >= 1000 ? (y / 1000).toFixed(1) + 'k' : y.toFixed(decimals), 2, sy(y) + 3);
    }
    const days = (x1 - x0) / 86400;
    g.fillText(days >= 1 ? `${days.toFixed(1)} d` : `${((x1 - x0) / 3600).toFixed(1)} h`, w - R - 34, hgt - 3);
    g.strokeStyle = this.opts.color ?? '#4fc3f7';
    g.lineWidth = 1.6;
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(sx(x), sy(y)) : g.moveTo(sx(x), sy(y))));
    g.stroke();
  }
}
