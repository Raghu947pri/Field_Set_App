/**
 * Right-hand live telemetry readouts (every value straight from the SimSnapshot).
 */
import type { App } from './app';
import type { SimSnapshot } from '../fdm/snapshot';
import { h } from './dom';
import { fmt, speedIn, speedLabel, altIn, altLabel } from '../core/units';

const R2D = 180 / Math.PI;

interface Row {
  label: string;
  unit: (a: App) => string;
  get: (s: SimSnapshot, a: App) => number;
  dec: number;
  level?: (s: SimSnapshot) => '' | 'warn' | 'alert';
}

const G: { title: string; rows: Row[] }[] = [
  {
    title: 'Air data',
    rows: [
      { label: 'True airspeed', unit: (a) => speedLabel(a.units.speed), get: (s, a) => speedIn(s.tas, a.units.speed), dec: 1 },
      { label: 'Calibrated airspeed', unit: (a) => speedLabel(a.units.speed), get: (s, a) => speedIn(s.cas, a.units.speed), dec: 1 },
      { label: 'Mach number', unit: () => '', get: (s) => s.mach, dec: 3 },
      { label: 'Dynamic pressure', unit: () => 'kPa', get: (s) => s.qbar / 1000, dec: 2 },
      { label: 'Reynolds (c̄)', unit: () => '×10⁶', get: (s) => s.reynolds / 1e6, dec: 1 },
    ],
  },
  {
    title: 'Position and attitude',
    rows: [
      { label: 'Altitude', unit: (a) => altLabel(a.units.alt), get: (s, a) => altIn(s.alt, a.units.alt), dec: 0 },
      { label: 'Height AGL', unit: (a) => altLabel(a.units.alt), get: (s, a) => altIn(s.altAGL, a.units.alt), dec: 1 },
      { label: 'Vertical speed', unit: () => 'm/s', get: (s) => s.verticalSpeed, dec: 1 },
      { label: 'Heading', unit: () => '°', get: (s) => s.heading * R2D, dec: 1 },
      { label: 'Pitch θ', unit: () => '°', get: (s) => s.pitch * R2D, dec: 1 },
      { label: 'Roll φ', unit: () => '°', get: (s) => s.roll * R2D, dec: 1 },
      { label: 'Flight-path γ', unit: () => '°', get: (s) => s.flightPath * R2D, dec: 1 },
      { label: 'Position N / E', unit: () => 'km', get: (s) => s.posN / 1000, dec: 2 },
      { label: '', unit: () => 'km', get: (s) => s.posE / 1000, dec: 2 },
    ],
  },
  {
    title: 'Aerodynamics',
    rows: [
      { label: 'Angle of attack α', unit: () => '°', get: (s) => s.alpha * R2D, dec: 2, level: (s) => (s.flags.stall ? 'alert' : s.limiter.aoa ? 'warn' : '') },
      { label: 'Sideslip β', unit: () => '°', get: (s) => s.beta * R2D, dec: 2 },
      { label: 'Lift coefficient CL', unit: () => '', get: (s) => s.CL, dec: 4 },
      { label: 'Drag coefficient CD', unit: () => '', get: (s) => s.CD, dec: 4 },
      { label: 'Side-force coeff. CY', unit: () => '', get: (s) => s.CY, dec: 4 },
      { label: 'Lift-to-drag L/D', unit: () => '', get: (s) => s.liftToDrag, dec: 2 },
      { label: 'Lift', unit: () => 'kN', get: (s) => s.lift / 1000, dec: 1 },
      { label: 'Drag', unit: () => 'kN', get: (s) => s.drag / 1000, dec: 1 },
      { label: 'Side force', unit: () => 'kN', get: (s) => s.sideForce / 1000, dec: 2 },
      { label: 'Rolling moment Cl', unit: () => '', get: (s) => s.Cl, dec: 5 },
      { label: 'Pitching moment Cm', unit: () => '', get: (s) => s.Cm, dec: 5 },
      { label: 'Yawing moment Cn', unit: () => '', get: (s) => s.Cn, dec: 5 },
      { label: 'Separation blend σ', unit: () => '', get: (s) => s.stallBlend, dec: 3, level: (s) => (s.stallBlend > 0.3 ? 'warn' : '') },
    ],
  },
  {
    title: 'Loads and rates',
    rows: [
      { label: 'Load factor nz', unit: () => 'g', get: (s) => s.nz, dec: 2, level: (s) => (s.flags.overG ? 'alert' : s.limiter.g ? 'warn' : '') },
      { label: 'Load factor ny', unit: () => 'g', get: (s) => s.ny, dec: 2 },
      { label: 'Load factor nx', unit: () => 'g', get: (s) => s.nx, dec: 2 },
      { label: 'Roll rate p', unit: () => '°/s', get: (s) => s.p * R2D, dec: 1 },
      { label: 'Pitch rate q', unit: () => '°/s', get: (s) => s.qRate * R2D, dec: 1 },
      { label: 'Yaw rate r', unit: () => '°/s', get: (s) => s.r * R2D, dec: 1 },
    ],
  },
  {
    title: 'Propulsion and mass',
    rows: [
      { label: 'Thrust L / R', unit: () => 'kN', get: (s) => s.engines[0].thrust / 1000, dec: 1 },
      { label: '', unit: () => 'kN', get: (s) => s.engines[1].thrust / 1000, dec: 1 },
      { label: 'Spool N2 L / R', unit: () => '%', get: (s) => s.engines[0].n2, dec: 1 },
      { label: '', unit: () => '%', get: (s) => s.engines[1].n2, dec: 1 },
      { label: 'EGT L / R', unit: () => '°C', get: (s) => s.engines[0].egtC, dec: 0, level: (s) => (s.engines[0].limiting ? 'warn' : '') },
      { label: '', unit: () => '°C', get: (s) => s.engines[1].egtC, dec: 0, level: (s) => (s.engines[1].limiting ? 'warn' : '') },
      { label: 'Fuel flow total', unit: () => 'kg/h', get: (s) => s.fuelFlowTotal * 3600, dec: 0 },
      { label: 'Fuel remaining', unit: () => 'kg', get: (s) => s.fuelMass, dec: 0, level: (s) => (s.flags.lowFuel ? 'warn' : '') },
      { label: 'Gross mass', unit: () => 'kg', get: (s) => s.mass, dec: 0 },
      { label: 'TVC pitch / yaw', unit: () => '°', get: (s) => s.engines[0].tvcPitch * R2D, dec: 1 },
      { label: '', unit: () => '°', get: (s) => s.engines[0].tvcYaw * R2D, dec: 1 },
    ],
  },
  {
    title: 'Controls (actual surfaces)',
    rows: [
      { label: 'Stick pitch / roll', unit: () => '', get: (s) => s.input.stickPitch, dec: 2 },
      { label: '', unit: () => '', get: (s) => s.input.stickRoll, dec: 2 },
      { label: 'Pedals', unit: () => '', get: (s) => s.input.pedals, dec: 2 },
      { label: 'Throttle lever', unit: () => '%', get: (s) => s.input.throttle * 100, dec: 0 },
      { label: 'Stabilator (sym.)', unit: () => '°', get: (s) => ((s.surfaces.stabL + s.surfaces.stabR) / 2) * R2D, dec: 2 },
      { label: 'Aileron (diff.)', unit: () => '°', get: (s) => ((s.surfaces.aileronL - s.surfaces.aileronR) / 2) * R2D, dec: 2 },
      { label: 'Fins (sym.)', unit: () => '°', get: (s) => ((s.surfaces.finL + s.surfaces.finR) / 2) * R2D, dec: 2 },
      { label: 'LEVCON', unit: () => '°', get: (s) => s.surfaces.levconR * R2D, dec: 1 },
      { label: 'Leading-edge flaps', unit: () => '°', get: (s) => s.surfaces.lefR * R2D, dec: 1 },
      { label: 'Flaperons (sym.)', unit: () => '°', get: (s) => ((s.surfaces.flaperonL + s.surfaces.flaperonR) / 2) * R2D, dec: 1 },
      { label: 'Air brake', unit: () => '%', get: (s) => s.surfaces.airbrake * 100, dec: 0 },
      { label: 'Gear', unit: () => '%', get: (s) => s.surfaces.gear * 100, dec: 0 },
    ],
  },
];

export class TelemetryPanel {
  private cells: { row: Row; v: HTMLElement; u: HTMLElement; el: HTMLElement }[] = [];
  private app: App;

  constructor(host: HTMLElement, app: App) {
    this.app = app;
    for (const g of G) {
      const grp = h('div', { class: 'tm-group' }, h('h4', { text: g.title }));
      for (const r of g.rows) {
        const v = h('span', { class: 'v' });
        const u = h('span', { class: 'u' });
        const el = h('div', { class: 'tm-row' }, h('span', { text: r.label }), v, u);
        grp.append(el);
        this.cells.push({ row: r, v, u, el });
      }
      host.append(grp);
    }
    app.onFrame((s) => this.update(s));
  }

  update(s: SimSnapshot): void {
    for (const c of this.cells) {
      c.v.textContent = fmt(c.row.get(s, this.app), c.row.dec);
      c.u.textContent = c.row.unit(this.app);
      const lv = c.row.level?.(s) ?? '';
      c.el.className = `tm-row${lv ? ' ' + lv : ''}`;
    }
  }
}
