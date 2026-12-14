/**
 * MODULE 10 — TELEMETRY: channel registry.
 * Every recorded/exported quantity is defined once here with its SI unit and meaning.
 * CSV columns use `key` (+ unit in the header row).
 */
import type { ChannelDef } from './types';
import type { SimSnapshot } from '../fdm/snapshot';

const R2D = 180 / Math.PI;

function ch(
  key: string,
  label: string,
  unit: string,
  group: string,
  description: string,
  get: (s: SimSnapshot) => number,
): ChannelDef {
  return { key, label, unit, group, description, get };
}

export const CHANNELS: ChannelDef[] = [
  ch('t', 'Time', 's', 'Time', 'Simulation time since scenario start', (s) => s.t),

  // Position
  ch('pos_n', 'Position north', 'm', 'Position', 'North position from runway reference (flat earth)', (s) => s.posN),
  ch('pos_e', 'Position east', 'm', 'Position', 'East position from runway reference (flat earth)', (s) => s.posE),
  ch('alt', 'Altitude', 'm', 'Position', 'Altitude above mean sea level', (s) => s.alt),
  ch('alt_agl', 'Height AGL', 'm', 'Position', 'Height of the CG above terrain', (s) => s.altAGL),

  // Velocity
  ch('v_n', 'Velocity north', 'm/s', 'Velocity', 'Inertial velocity, north component', (s) => s.vN),
  ch('v_e', 'Velocity east', 'm/s', 'Velocity', 'Inertial velocity, east component', (s) => s.vE),
  ch('v_d', 'Velocity down', 'm/s', 'Velocity', 'Inertial velocity, down component', (s) => s.vD),
  ch('gs', 'Ground speed', 'm/s', 'Velocity', 'Horizontal inertial speed', (s) => s.groundSpeed),
  ch('vs', 'Vertical speed', 'm/s', 'Velocity', 'Rate of climb (+ up)', (s) => s.verticalSpeed),
  ch('tas', 'True airspeed', 'm/s', 'Velocity', 'Speed relative to the air mass', (s) => s.tas),
  ch('cas', 'Calibrated airspeed', 'm/s', 'Velocity', 'CAS from compressible pitot relation (IAS = CAS)', (s) => s.cas),
  ch('eas', 'Equivalent airspeed', 'm/s', 'Velocity', 'TAS·√(ρ/ρ0)', (s) => s.eas),
  ch('mach', 'Mach number', '', 'Velocity', 'TAS / local speed of sound', (s) => s.mach),
  ch('u', 'Body velocity u', 'm/s', 'Velocity', 'Inertial velocity along body x', (s) => s.u),
  ch('v', 'Body velocity v', 'm/s', 'Velocity', 'Inertial velocity along body y', (s) => s.v),
  ch('w', 'Body velocity w', 'm/s', 'Velocity', 'Inertial velocity along body z', (s) => s.w),

  // Acceleration / load
  ch('ax', 'Acceleration x (body)', 'm/s²', 'Acceleration', 'Inertial acceleration, body x', (s) => s.accelBody.x),
  ch('ay', 'Acceleration y (body)', 'm/s²', 'Acceleration', 'Inertial acceleration, body y', (s) => s.accelBody.y),
  ch('az', 'Acceleration z (body)', 'm/s²', 'Acceleration', 'Inertial acceleration, body z', (s) => s.accelBody.z),
  ch('nx', 'Load factor nx', 'g', 'Acceleration', 'Specific force along body x / g0', (s) => s.nx),
  ch('ny', 'Load factor ny', 'g', 'Acceleration', 'Specific force along body y / g0', (s) => s.ny),
  ch('nz', 'Load factor nz (G)', 'g', 'Acceleration', 'Normal load factor, + in a pull-up', (s) => s.nz),

  // Attitude & rates
  ch('heading', 'Heading', 'deg', 'Attitude', 'True heading ψ', (s) => s.heading * R2D),
  ch('pitch', 'Pitch angle', 'deg', 'Attitude', 'Pitch attitude θ', (s) => s.pitch * R2D),
  ch('roll', 'Roll angle', 'deg', 'Attitude', 'Bank angle φ', (s) => s.roll * R2D),
  ch('track', 'Ground track', 'deg', 'Attitude', 'Direction of horizontal motion', (s) => s.track * R2D),
  ch('gamma', 'Flight-path angle', 'deg', 'Attitude', 'Climb angle γ of the inertial velocity', (s) => s.flightPath * R2D),
  ch('p', 'Roll rate p', 'deg/s', 'Attitude', 'Body roll rate', (s) => s.p * R2D),
  ch('q', 'Pitch rate q', 'deg/s', 'Attitude', 'Body pitch rate', (s) => s.qRate * R2D),
  ch('r', 'Yaw rate r', 'deg/s', 'Attitude', 'Body yaw rate', (s) => s.r * R2D),

  // Aerodynamics
  ch('alpha', 'Angle of attack', 'deg', 'Aerodynamics', 'α = atan2(w_air, u_air)', (s) => s.alpha * R2D),
  ch('beta', 'Sideslip angle', 'deg', 'Aerodynamics', 'β = asin(v_air / V)', (s) => s.beta * R2D),
  ch('qbar', 'Dynamic pressure', 'Pa', 'Aerodynamics', '½ρV²', (s) => s.qbar),
  ch('cl', 'Lift coefficient', '', 'Aerodynamics', 'CL (wind axes, S = 78.8 m²)', (s) => s.CL),
  ch('cd', 'Drag coefficient', '', 'Aerodynamics', 'CD (wind axes)', (s) => s.CD),
  ch('cy', 'Side-force coefficient', '', 'Aerodynamics', 'CY (wind axes)', (s) => s.CY),
  ch('cl_roll', 'Rolling-moment coeff.', '', 'Aerodynamics', 'Cl about CG (span reference)', (s) => s.Cl),
  ch('cm', 'Pitching-moment coeff.', '', 'Aerodynamics', 'Cm about CG (MAC reference)', (s) => s.Cm),
  ch('cn', 'Yawing-moment coeff.', '', 'Aerodynamics', 'Cn about CG (span reference)', (s) => s.Cn),
  ch('lift', 'Lift', 'N', 'Aerodynamics', 'Aerodynamic force normal to the relative wind', (s) => s.lift),
  ch('drag', 'Drag', 'N', 'Aerodynamics', 'Aerodynamic force along the relative wind', (s) => s.drag),
  ch('side_force', 'Side force', 'N', 'Aerodynamics', 'Aerodynamic side force (wind axes)', (s) => s.sideForce),
  ch('l_over_d', 'Lift-to-drag ratio', '', 'Aerodynamics', 'L/D', (s) => s.liftToDrag),
  ch('stall_blend', 'Separation blend', '', 'Aerodynamics', '0 attached … 1 fully separated model', (s) => s.stallBlend),
  ch('reynolds', 'Reynolds number', '', 'Aerodynamics', 'ρVc̄/μ', (s) => s.reynolds),

  // Propulsion
  ch('thrust_total', 'Total thrust', 'N', 'Propulsion', 'Sum of both engines', (s) => s.thrustTotal),
  ch('thrust_l', 'Thrust L', 'N', 'Propulsion', 'Left engine gross thrust', (s) => s.engines[0].thrust),
  ch('thrust_r', 'Thrust R', 'N', 'Propulsion', 'Right engine gross thrust', (s) => s.engines[1].thrust),
  ch('n2_l', 'Spool speed L', '%', 'Propulsion', 'Left engine core speed', (s) => s.engines[0].n2),
  ch('n2_r', 'Spool speed R', '%', 'Propulsion', 'Right engine core speed', (s) => s.engines[1].n2),
  ch('egt_l', 'EGT L', '°C', 'Propulsion', 'Left exhaust gas temperature', (s) => s.engines[0].egtC),
  ch('egt_r', 'EGT R', '°C', 'Propulsion', 'Right exhaust gas temperature', (s) => s.engines[1].egtC),
  ch('ff_l', 'Fuel flow L', 'kg/s', 'Propulsion', 'Left engine fuel flow', (s) => s.engines[0].fuelFlow),
  ch('ff_r', 'Fuel flow R', 'kg/s', 'Propulsion', 'Right engine fuel flow', (s) => s.engines[1].fuelFlow),
  ch('ab_l', 'Afterburner L', '', 'Propulsion', 'Left afterburner level 0..1', (s) => s.engines[0].afterburner),
  ch('ab_r', 'Afterburner R', '', 'Propulsion', 'Right afterburner level 0..1', (s) => s.engines[1].afterburner),
  ch('tvc_pitch', 'TVC pitch', 'deg', 'Propulsion', 'Thrust-vector pitch deflection', (s) => s.engines[0].tvcPitch * R2D),
  ch('tvc_yaw', 'TVC yaw', 'deg', 'Propulsion', 'Thrust-vector yaw deflection', (s) => s.engines[0].tvcYaw * R2D),
  ch('fuel', 'Fuel mass', 'kg', 'Propulsion', 'Remaining internal fuel', (s) => s.fuelMass),
  ch('mass', 'Aircraft mass', 'kg', 'Propulsion', 'Current gross mass', (s) => s.mass),

  // Controls
  ch('in_pitch', 'Stick pitch', '', 'Controls', 'Pilot pitch input (+ aft)', (s) => s.input.stickPitch),
  ch('in_roll', 'Stick roll', '', 'Controls', 'Pilot roll input (+ right)', (s) => s.input.stickRoll),
  ch('in_yaw', 'Pedals', '', 'Controls', 'Pilot yaw input (+ right)', (s) => s.input.pedals),
  ch('in_throttle', 'Throttle', '', 'Controls', 'Throttle lever (0 idle … 1 max AB)', (s) => s.input.throttle),
  ch('stab_l', 'Stabilator L', 'deg', 'Controls', 'Left stabilator (+ TE down)', (s) => s.surfaces.stabL * R2D),
  ch('stab_r', 'Stabilator R', 'deg', 'Controls', 'Right stabilator (+ TE down)', (s) => s.surfaces.stabR * R2D),
  ch('ail_l', 'Aileron L', 'deg', 'Controls', 'Left aileron', (s) => s.surfaces.aileronL * R2D),
  ch('ail_r', 'Aileron R', 'deg', 'Controls', 'Right aileron', (s) => s.surfaces.aileronR * R2D),
  ch('fin_l', 'Fin L', 'deg', 'Controls', 'Left all-moving fin (+ TE left)', (s) => s.surfaces.finL * R2D),
  ch('fin_r', 'Fin R', 'deg', 'Controls', 'Right all-moving fin (+ TE left)', (s) => s.surfaces.finR * R2D),
  ch('levcon', 'LEVCON', 'deg', 'Controls', 'LEVCON deflection (+ LE up)', (s) => s.surfaces.levconR * R2D),
  ch('lef', 'Leading-edge flap', 'deg', 'Controls', 'LEF deflection (+ down)', (s) => s.surfaces.lefR * R2D),
  ch('gear', 'Gear position', '', 'Controls', '0 up … 1 down', (s) => s.surfaces.gear),

  // Environment
  ch('rho', 'Air density', 'kg/m³', 'Environment', 'ISA (+ΔT) density', (s) => s.atmos.rho),
  ch('temp', 'Static temperature', 'K', 'Environment', 'Outside air temperature', (s) => s.atmos.T),
  ch('press', 'Static pressure', 'Pa', 'Environment', 'Ambient pressure', (s) => s.atmos.P),
  ch('wind_n', 'Wind north', 'm/s', 'Environment', 'Mean wind velocity, north', (s) => s.windNED.x),
  ch('wind_e', 'Wind east', 'm/s', 'Environment', 'Mean wind velocity, east', (s) => s.windNED.y),
  ch('gust_u', 'Gust u', 'm/s', 'Environment', 'Dryden turbulence, body x', (s) => s.gustBody.x),
  ch('gust_v', 'Gust v', 'm/s', 'Environment', 'Dryden turbulence, body y', (s) => s.gustBody.y),
  ch('gust_w', 'Gust w', 'm/s', 'Environment', 'Dryden turbulence, body z', (s) => s.gustBody.z),
];

export function channel(key: string): ChannelDef {
  const c = CHANNELS.find((x) => x.key === key);
  if (!c) throw new Error(`Unknown channel ${key}`);
  return c;
}
