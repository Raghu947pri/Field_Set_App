/**
 * Model documentation workspace: equations, assumptions, limitations and every aircraft-specific
 * parameter with its provenance tag.
 */
import { PARAMETER_TABLES } from '../aircraft/su57Data';
import { REFERENCE, PLANFORMS, planformArea } from '../aircraft/geometry';
import { h } from './dom';

const SECTIONS: { title: string; body: (string | { eq: string })[] }[] = [
  {
    title: 'Scope and honesty statement',
    body: [
      'This is an engineering simulation environment built from openly published figures and clearly labelled engineering estimates. It does not reproduce the Su-57’s classified flight-control laws, wind-tunnel database or engine performance, and its outputs must not be read as Su-57 performance data. Every aircraft-specific number is tagged: PUBLIC (open sources, rounded), EST (estimated by a documented method), ASSUMED (modelling assumption), GENERIC (typical class value) or STD (standard constant).',
    ],
  },
  {
    title: 'Flight-dynamics engine (6-DOF)',
    body: [
      'Rigid aircraft, flat non-rotating Earth (NED axes), body axes at the CG. States: NED position, body velocity (u, v, w), attitude quaternion and body rates (p, q, r). Forces and moments from aerodynamics, propulsion and landing gear; gravity varies with altitude (inverse-square).',
      { eq: 'ṗ = C_nb(q)·V_b\nV̇_b = F_b/m − ω×V_b + C_bn·g\nq̇ = ½ q ⊗ (0, ω)\nω̇ = I⁻¹ (M_b − ω × Iω)' },
      'Integration: classical fourth-order Runge–Kutta with a fixed step (default 1/240 s); aerodynamic, gear and gravity forces are re-evaluated at every stage, thrust and control positions are held over the step, the quaternion is re-normalised after each step. Mass and inertia follow the fuel load (inertia ∝ mass). A Newton–Raphson trim solver finds α, stabilator and throttle for steady straight flight using the same nonlinear model.',
    ],
  },
  {
    title: 'Aerodynamic model',
    body: [
      'Coefficient build-up valid for −180° … +180° angle of attack and sideslip. Attached flow uses the Polhamus leading-edge-suction analogy (potential lift with the DATCOM/Helmbold lift slope plus vortex lift representing the LEVCON/LERX vortices). Separated flow uses a flat-plate normal-force model. The two are blended smoothly through σ(α), centred on an assumed vortex-breakdown angle that falls with Mach and rises with leading-edge-flap deflection.',
      { eq: 'L = ½ ρ V² S CL        D = ½ ρ V² S CD\nCL_att = CL0·cos²α + Kp(M)·sinα·cos²α + Kv·cosα·sinα·|sinα|\nCD_att = CD0(M) + (1 − s)·K(M)·CL² + s·CL·tanα\nCN_fp = CD90·sinα ,  C = (1 − σ)·C_att + σ·C_fp' },
      'Pitching moment: normal force acting at a centre of pressure that moves from the (Mach-dependent) aerodynamic centre — 3 % c̄ ahead of the CG subsonic (relaxed static stability, ASSUMED) — forward with the vortex-lift share (pitch-up) and to an aft position at 90° (nose-down recovery moment). Sideslip uses the crossflow principle. Rotary and control derivatives are linear in non-dimensional rates and deflections, with effectiveness losses at high α and Mach. Ground effect follows McCormick’s induced-drag factor. Compressibility: Prandtl–Glauert/Helmbold subsonic, linear supersonic theory, transonic wave-drag rise (EST).',
      'The reported lift and drag are always recomputed from the body-axis force actually applied, so the instruments and telemetry are consistent with the equations of motion.',
    ],
  },
  {
    title: 'Propulsion model',
    body: [
      'Two independent afterburning turbofans. Installed thrust lapse with altitude and Mach from Mattingly’s low-bypass mixed-flow turbofan relations, scaled to open-source sea-level static figures. Spool dynamics are first-order lags with speed-dependent time constants; the afterburner needs ≥ 95 % core speed, has a light-off delay and builds up with a lag. Fuel flow uses Mattingly’s TSFC models with a part-power penalty; fuel burn reduces mass. EGT is a lagged function of core speed and inlet total temperature with a generic temperature limiter (this reproduces thrust loss at high Mach). Thrust acts at each nozzle along the vectored nozzle axis (±15°, ASSUMED); engines can be failed individually (windmill drag, asymmetric thrust) and relit inside a generic envelope.',
    ],
  },
  {
    title: 'Environment',
    body: [
      'International Standard Atmosphere (U.S. Standard Atmosphere 1976 layers, geopotential altitude) with a temperature offset and sea-level pressure setting; Sutherland viscosity. Mean wind with a logarithmic boundary-layer profile up to 300 m. Dryden continuous turbulence (MIL-F-8785C / MIL-HDBK-1797 scale lengths and intensities) realised with exact discrete-time filters so that the statistics do not depend on the time step; seeded and repeatable. Visibility, clouds and rain are visual effects only.',
    ],
  },
  {
    title: 'Flight-control system (generic, not the Su-57 FCS)',
    body: [
      'DIRECT: stick to surfaces (with manual trim) — the airframe is unstable in pitch in this mode by design of the assumption. SAS: pitch-rate and α feedback, roll and yaw dampers. CAS: rate-command/attitude-hold law built on nonlinear dynamic inversion with g and AoA limiters, turn compensation, stability-axis roll coordination and sideslip suppression; control moments are allocated to the aerodynamic surfaces first and to thrust vectoring for the remainder. A ground law with rotation-rate damping and tail-strike protection is used on the runway. Autopilot: altitude, heading and auto-throttle speed hold. Actuators have position and rate limits and servo lags.',
    ],
  },
  {
    title: 'Aerodynamic analysis solvers and visualisation',
    body: [
      'Vortex-lattice method (horseshoe vortices on wing, LEVCONs, stabilators, canted fins and a body carry-through) with Prandtl–Glauert compressibility; 2-D panel method with the Kármán–Tsien correction; Thwaites/Michel/Head integral boundary layer. They are inviscid / uncoupled analysis tools, not Navier–Stokes CFD; mesh-convergence (GCI) and benchmark checks are on the Validation tab. Overlay badges distinguish COMPUTED results, FLIGHT MODEL outputs, SEMI-EMPIRICAL estimates and ILLUSTRATIVE depictions.',
    ],
  },
  {
    title: 'Main limitations',
    body: [
      'No Su-57 aerodynamic, engine or control-law data; static margin, high-α behaviour, control power and inertia are estimates. Flat Earth, rigid airframe, no structural flexibility, no engine gyroscopic coupling, no inlet distortion or engine surge, CG fixed as fuel burns, no weapons-bay or store effects, no sensor errors. The VLM does not include the fuselage and is linear (unreliable above ≈15° α). Transonic flow is represented by tabulated coefficients only.',
    ],
  },
];

export class DocsWorkspace {
  constructor(host: HTMLElement) {
    const root = h('div', { class: 'ws-inner doc' });
    root.append(h('h2', { text: 'Model documentation' }), h('p', { class: 'lede', text: 'Equations, assumptions and data provenance of every module. Full text also in docs/MODEL.md in the repository.' }));
    for (const s of SECTIONS) {
      root.append(h('h3', { text: s.title }));
      for (const b of s.body) root.append(typeof b === 'string' ? h('p', { text: b }) : h('code', { class: 'eq', text: b.eq }));
    }
    root.append(h('h3', { text: 'Reference geometry' }));
    const g = h('table', { class: 'data-table' });
    g.append(h('tr', {}, h('th', { text: 'Quantity' }), h('th', { text: 'Value' }), h('th', { text: 'Tag' }), h('th', { text: 'Source / method' })));
    for (const r of Object.values(REFERENCE)) g.append(h('tr', {}, h('td', { text: r.note.split(' (')[0].split(',')[0] }), h('td', { class: 'n', text: `${Number(r.value.toFixed(3))} ${r.unit}` }), h('td', {}, h('span', { class: `tag tag--${r.tag}`, text: r.tag })), h('td', { text: r.note })));
    for (const p of PLANFORMS.filter((x) => x.side !== 'L')) g.append(h('tr', {}, h('td', { text: `${p.name} area (one side)` }), h('td', { class: 'n', text: `${planformArea(p).toFixed(2)} m²` }), h('td', {}, h('span', { class: 'tag tag--EST', text: 'EST' })), h('td', { text: 'Estimated planform from published three-view drawings' })));
    root.append(h('div', { class: 'scroll' }, g));
    for (const t of PARAMETER_TABLES) {
      root.append(h('h3', { text: t.title }));
      const tbl = h('table', { class: 'data-table' });
      tbl.append(h('tr', {}, h('th', { text: 'Parameter' }), h('th', { text: 'Value' }), h('th', { text: 'Tag' }), h('th', { text: 'Source / method' })));
      for (const [k, p] of Object.entries(t.params)) {
        tbl.append(h('tr', {}, h('td', { class: 'mono', text: k }), h('td', { class: 'n', text: `${p.value} ${p.unit}` }), h('td', {}, h('span', { class: `tag tag--${p.tag}`, text: p.tag })), h('td', { text: p.note })));
      }
      root.append(h('div', { class: 'scroll' }, tbl));
    }
    host.append(root);
  }
}
