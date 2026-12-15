/**
 * MODULE 6 — ENVIRONMENT: Dryden continuous turbulence (MIL-F-8785C / MIL-HDBK-1797 form).
 *
 * Spectra (Ω spatial frequency), with L the scale lengths and σ the RMS intensities:
 *   longitudinal  Φu(Ω) = σu² (2Lu/π) / (1 + (LuΩ)²)
 *   transverse    Φv,w(Ω) = σ² (L/π) (1 + 3(LΩ)²) / (1 + (LΩ)²)²
 * Time-domain realisation for an aircraft at true airspeed V (Taylor's frozen-field hypothesis):
 *   u: first-order Gauss–Markov process,   exact discrete form  x⁺ = a x + σ√(1−a²) η,  a = e^(−V dt / L)
 *   v, w: second-order shaping filter σ√(L/V)(1+√3 T s)/(1+T s)², T = L/V, written in state
 *   coordinates normalised by their stationary standard deviations and discretised EXACTLY
 *   (transition matrix Φ and process-noise covariance Q = I − ΦΦᵀ), so the output statistics
 *   are independent of the time step.
 * Angular gusts p, q, r follow the Dryden forms (p: Gauss–Markov with the MIL spectrum
 * variance, q ≈ ẇg/V and r ≈ −v̇g/V through first-order lags 4b/πV and 3b/πV).
 *
 * Scale lengths & intensity vs altitude: below 1000 ft the MIL-F-8785C low-altitude model
 * (Lw = h, Lu = Lv = h/(0.177+0.000823h)^1.2, σu = σv = σw/(0.177+0.000823h)^0.4, h in ft);
 * above 2000 ft L = 1750 ft and σu = σv = σw; linear blend in between. σw is the user's
 * turbulence intensity setting.
 */
import { Rng } from '../core/rng';
import type { Vec3 } from '../core/math';

const FT = 0.3048;

export interface DrydenParams {
  Lu: number;
  Lv: number;
  Lw: number;
  su: number;
  sv: number;
  sw: number;
}

export function drydenParams(sigmaW: number, hAGL: number): DrydenParams {
  const hft = Math.max(hAGL / FT, 10);
  const low = (hf: number) => {
    const k = 0.177 + 0.000823 * hf;
    const Luv = (hf / Math.pow(k, 1.2)) * FT;
    const ratio = 1 / Math.pow(k, 0.4);
    return { Lu: Luv, Lv: Luv, Lw: hf * FT, su: sigmaW * ratio, sv: sigmaW * ratio, sw: sigmaW };
  };
  const high = { Lu: 1750 * FT, Lv: 1750 * FT, Lw: 1750 * FT, su: sigmaW, sv: sigmaW, sw: sigmaW };
  if (hft <= 1000) return low(hft);
  if (hft >= 2000) return high;
  const t = (hft - 1000) / 1000;
  const a = low(1000);
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    Lu: mix(a.Lu, high.Lu),
    Lv: mix(a.Lv, high.Lv),
    Lw: mix(a.Lw, high.Lw),
    su: mix(a.su, high.su),
    sv: mix(a.sv, high.sv),
    sw: mix(a.sw, high.sw),
  };
}

/** Exact discrete step of the normalised 2nd-order Dryden transverse filter. Returns output. */
function stepTransverse(z: [number, number], x: number, sigma: number, rng: Rng): number {
  const e = Math.exp(-x);
  const p00 = e * (1 + x), p01 = e * x, p10 = -e * x, p11 = e * (1 - x);
  const e2 = e * e;
  // Q = I − ΦΦᵀ (stationary covariance of normalised states is the identity).
  const q11 = x < 1e-3 ? (4 / 3) * x ** 3 - 2 * x ** 4 + 1.6 * x ** 5 : 1 - e2 * (1 + 2 * x + 2 * x * x);
  const q12 = 2 * x * x * e2;
  const q22 = 1 - e2 * (1 - 2 * x + 2 * x * x);
  const l11 = Math.sqrt(Math.max(q11, 0));
  const l21 = l11 > 0 ? q12 / l11 : 0;
  const l22 = Math.sqrt(Math.max(q22 - l21 * l21, 0));
  const n1 = rng.gauss(), n2 = rng.gauss();
  const z0 = p00 * z[0] + p01 * z[1] + l11 * n1;
  const z1 = p10 * z[0] + p11 * z[1] + l21 * n1 + l22 * n2;
  z[0] = z0;
  z[1] = z1;
  return 0.5 * sigma * (z0 + Math.sqrt(3) * z1);
}

export class DrydenTurbulence {
  private rng: Rng;
  private xu = 0;
  private zv: [number, number] = [0, 0];
  private zw: [number, number] = [0, 0];
  private xp = 0;
  private qg = 0;
  private rg = 0;
  private prevV = 0;
  private prevW = 0;
  /** Current gust velocity (body axes), m/s. */
  vel: Vec3 = { x: 0, y: 0, z: 0 };
  /** Current gust angular rates (body axes), rad/s. */
  rates: Vec3 = { x: 0, y: 0, z: 0 };
  params: DrydenParams = drydenParams(0, 1000);

  constructor(seed: number, private span = 14.1) {
    this.rng = new Rng(seed);
  }

  reset(seed: number): void {
    this.rng = new Rng(seed);
    this.xu = 0;
    this.zv = [0, 0];
    this.zw = [0, 0];
    this.xp = 0;
    this.qg = this.rg = 0;
    this.prevV = this.prevW = 0;
    this.vel = { x: 0, y: 0, z: 0 };
    this.rates = { x: 0, y: 0, z: 0 };
  }

  /**
   * Advance by dt at true airspeed V (m/s) and height hAGL (m) with vertical intensity sigmaW (m/s).
   * Statistics are exact for constant V; for V → 0 the field is frozen (no turbulence felt).
   */
  step(dt: number, V: number, hAGL: number, sigmaW: number): void {
    if (sigmaW <= 0) {
      this.vel = { x: 0, y: 0, z: 0 };
      this.rates = { x: 0, y: 0, z: 0 };
      this.prevV = this.prevW = 0;
      this.xu = 0;
      this.zv = [0, 0];
      this.zw = [0, 0];
      this.xp = this.qg = this.rg = 0;
      return;
    }
    const Ve = Math.max(V, 1); // avoid singular scale at standstill
    const P = drydenParams(sigmaW, hAGL);
    this.params = P;
    // Longitudinal (first order, exact).
    const au = Math.exp((-Ve * dt) / P.Lu);
    this.xu = au * this.xu + Math.sqrt(1 - au * au) * this.rng.gauss();
    const ug = P.su * this.xu;
    // Transverse (second order, exact).
    const vg = stepTransverse(this.zv, (Ve * dt) / P.Lv, P.sv, this.rng);
    const wg = stepTransverse(this.zw, (Ve * dt) / P.Lw, P.sw, this.rng);
    // Angular gusts.
    const b = this.span;
    const sp = P.sw * Math.sqrt((0.8 * Math.PI * Math.PI) / (8 * b * P.Lw)) * Math.pow((Math.PI * P.Lw) / (4 * b), 1 / 6);
    const Tp = (4 * b) / (Math.PI * Ve);
    const ap = Math.exp(-dt / Tp);
    this.xp = ap * this.xp + Math.sqrt(1 - ap * ap) * this.rng.gauss();
    const pg = sp * this.xp;
    const dw = (wg - this.prevW) / (Ve * dt);
    const dv = (vg - this.prevV) / (Ve * dt);
    const aq = Math.exp(-dt / ((4 * b) / (Math.PI * Ve)));
    const ar = Math.exp(-dt / ((3 * b) / (Math.PI * Ve)));
    this.qg = aq * this.qg + (1 - aq) * dw;
    this.rg = ar * this.rg + (1 - ar) * -dv;
    this.prevV = vg;
    this.prevW = wg;
    // Taper the field near standstill so taxiing aircraft are not buffeted by a frozen field.
    const fade = Math.min(1, V / 20);
    this.vel = { x: ug * fade, y: vg * fade, z: wg * fade };
    this.rates = { x: pg * fade, y: this.qg * fade, z: this.rg * fade };
  }
}
