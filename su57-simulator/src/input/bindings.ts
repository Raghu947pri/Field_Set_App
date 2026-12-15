/**
 * MODULE 7 — FLIGHT CONTROL SYSTEM / INPUT: action and axis bindings (user-configurable,
 * persisted in localStorage when available).
 */

export type ActionId =
  | 'pitchUp'
  | 'pitchDown'
  | 'rollLeft'
  | 'rollRight'
  | 'yawLeft'
  | 'yawRight'
  | 'throttleUp'
  | 'throttleDown'
  | 'throttleIdle'
  | 'throttleMil'
  | 'throttleMax'
  | 'brakes'
  | 'airbrake'
  | 'gear'
  | 'trimNoseUp'
  | 'trimNoseDown'
  | 'camInspect'
  | 'camCockpit'
  | 'camChase'
  | 'camTower'
  | 'camFree'
  | 'camNext'
  | 'pause'
  | 'reset'
  | 'record'
  | 'fcsMode'
  | 'tvc'
  | 'highAlpha'
  | 'apAlt'
  | 'apHdg'
  | 'apSpd'
  | 'vizNormal'
  | 'vizAirflow'
  | 'vizPressure'
  | 'vizVelocity'
  | 'vizForces'
  | 'wireframe'
  | 'hud';

export interface ActionDef {
  id: ActionId;
  label: string;
  group: 'Flight controls' | 'Engines & systems' | 'Cameras & views' | 'Simulation' | 'Flight-control system';
  /** Held actions act continuously; others trigger once per press. */
  held: boolean;
}

export const ACTIONS: ActionDef[] = [
  { id: 'pitchUp', label: 'Pitch up (pull)', group: 'Flight controls', held: true },
  { id: 'pitchDown', label: 'Pitch down (push)', group: 'Flight controls', held: true },
  { id: 'rollLeft', label: 'Roll left', group: 'Flight controls', held: true },
  { id: 'rollRight', label: 'Roll right', group: 'Flight controls', held: true },
  { id: 'yawLeft', label: 'Yaw left (left pedal)', group: 'Flight controls', held: true },
  { id: 'yawRight', label: 'Yaw right (right pedal)', group: 'Flight controls', held: true },
  { id: 'trimNoseUp', label: 'Pitch trim nose up (DIRECT/SAS)', group: 'Flight controls', held: true },
  { id: 'trimNoseDown', label: 'Pitch trim nose down (DIRECT/SAS)', group: 'Flight controls', held: true },
  { id: 'throttleUp', label: 'Throttle up', group: 'Engines & systems', held: true },
  { id: 'throttleDown', label: 'Throttle down', group: 'Engines & systems', held: true },
  { id: 'throttleIdle', label: 'Throttle idle', group: 'Engines & systems', held: false },
  { id: 'throttleMil', label: 'Throttle MIL (max dry)', group: 'Engines & systems', held: false },
  { id: 'throttleMax', label: 'Throttle max afterburner', group: 'Engines & systems', held: false },
  { id: 'brakes', label: 'Wheel brakes (hold)', group: 'Engines & systems', held: true },
  { id: 'airbrake', label: 'Air brake (toggle)', group: 'Engines & systems', held: false },
  { id: 'gear', label: 'Landing gear (toggle)', group: 'Engines & systems', held: false },
  { id: 'fcsMode', label: 'Cycle FCS mode (DIRECT/SAS/CAS)', group: 'Flight-control system', held: false },
  { id: 'tvc', label: 'Thrust vectoring on/off', group: 'Flight-control system', held: false },
  { id: 'highAlpha', label: 'High-α research mode on/off', group: 'Flight-control system', held: false },
  { id: 'apAlt', label: 'Autopilot altitude hold', group: 'Flight-control system', held: false },
  { id: 'apHdg', label: 'Autopilot heading hold', group: 'Flight-control system', held: false },
  { id: 'apSpd', label: 'Auto-throttle speed hold', group: 'Flight-control system', held: false },
  { id: 'camInspect', label: 'Camera: 360° inspection', group: 'Cameras & views', held: false },
  { id: 'camCockpit', label: 'Camera: cockpit', group: 'Cameras & views', held: false },
  { id: 'camChase', label: 'Camera: chase', group: 'Cameras & views', held: false },
  { id: 'camTower', label: 'Camera: fixed observation', group: 'Cameras & views', held: false },
  { id: 'camFree', label: 'Camera: free', group: 'Cameras & views', held: false },
  { id: 'camNext', label: 'Camera: next', group: 'Cameras & views', held: false },
  { id: 'vizNormal', label: 'View: normal flight', group: 'Cameras & views', held: false },
  { id: 'vizAirflow', label: 'View: airflow', group: 'Cameras & views', held: false },
  { id: 'vizPressure', label: 'View: pressure analysis', group: 'Cameras & views', held: false },
  { id: 'vizVelocity', label: 'View: velocity analysis', group: 'Cameras & views', held: false },
  { id: 'vizForces', label: 'View: aerodynamic forces', group: 'Cameras & views', held: false },
  { id: 'wireframe', label: 'Wireframe / solid', group: 'Cameras & views', held: false },
  { id: 'hud', label: 'HUD on/off', group: 'Cameras & views', held: false },
  { id: 'pause', label: 'Pause / resume', group: 'Simulation', held: false },
  { id: 'reset', label: 'Reset scenario', group: 'Simulation', held: false },
  { id: 'record', label: 'Start / stop recording', group: 'Simulation', held: false },
];

/** Keyboard bindings use KeyboardEvent.code values (layout-independent physical keys). */
export const DEFAULT_KEYS: Record<ActionId, string[]> = {
  pitchUp: ['ArrowDown', 'KeyS'],
  pitchDown: ['ArrowUp', 'KeyW'],
  rollLeft: ['ArrowLeft', 'KeyA'],
  rollRight: ['ArrowRight', 'KeyD'],
  yawLeft: ['KeyQ'],
  yawRight: ['KeyE'],
  trimNoseUp: ['BracketLeft'],
  trimNoseDown: ['BracketRight'],
  throttleUp: ['KeyR', 'Equal'],
  throttleDown: ['KeyF', 'Minus'],
  throttleIdle: ['Digit0'],
  throttleMil: ['KeyT'],
  throttleMax: ['KeyY'],
  brakes: ['KeyB'],
  airbrake: ['KeyV'],
  gear: ['KeyG'],
  fcsMode: ['KeyM'],
  tvc: ['KeyU'],
  highAlpha: ['KeyK'],
  apAlt: ['KeyZ'],
  apHdg: ['KeyJ'],
  apSpd: ['KeyI'],
  camInspect: ['Digit1'],
  camCockpit: ['Digit2'],
  camChase: ['Digit3'],
  camTower: ['Digit4'],
  camFree: ['Digit5'],
  camNext: ['KeyC'],
  vizNormal: ['Digit6'],
  vizAirflow: ['Digit7'],
  vizPressure: ['Digit8'],
  vizVelocity: ['Digit9'],
  vizForces: ['KeyO'],
  wireframe: ['KeyX'],
  hud: ['KeyH'],
  pause: ['KeyP'],
  reset: ['Backquote'],
  record: ['KeyL'],
};

export type AxisName = 'pitch' | 'roll' | 'yaw' | 'throttle';

export interface AxisBinding {
  axis: AxisName;
  /** Gamepad axis index (−1 = unassigned). */
  index: number;
  invert: boolean;
  deadzone: number; // 0..0.5
  expo: number; // 0..1 (cubic blend)
  /** Throttle only: map −1..1 to 0..1 (absolute lever), otherwise rate input. */
  absolute?: boolean;
}

export interface InputConfig {
  keys: Record<ActionId, string[]>;
  /** Gamepad button index → action. */
  buttons: Record<number, ActionId>;
  axes: Record<AxisName, AxisBinding>;
  /** Keyboard: how fast a held key deflects the virtual stick (full deflection per second). */
  keyRate: { pitch: number; roll: number; yaw: number };
  /** Keyboard: return-to-centre rate when released (per second). */
  keyCentering: number;
  /** Overall sensitivity multipliers applied to every device (0.2..2). */
  sensitivity: { pitch: number; roll: number; yaw: number };
  throttleRate: number; // lever units per second
  mouseFlight: boolean;
  mouseGain: number; // stick units per 1000 px
  mouseInvertY: boolean;
  mouseAutoCenter: boolean;
  gamepadIndex: number; // −1 = first connected
}

export const DEFAULT_INPUT_CONFIG: InputConfig = {
  keys: DEFAULT_KEYS,
  buttons: { 0: 'brakes', 1: 'airbrake', 2: 'gear', 3: 'camNext', 8: 'fcsMode', 9: 'pause', 4: 'trimNoseDown', 5: 'trimNoseUp' },
  axes: {
    roll: { axis: 'roll', index: 0, invert: false, deadzone: 0.06, expo: 0.3 },
    pitch: { axis: 'pitch', index: 1, invert: false, deadzone: 0.06, expo: 0.3 },
    yaw: { axis: 'yaw', index: 2, invert: false, deadzone: 0.1, expo: 0.2 },
    throttle: { axis: 'throttle', index: 3, invert: true, deadzone: 0.05, expo: 0, absolute: false },
  },
  keyRate: { pitch: 2.2, roll: 3.0, yaw: 2.5 },
  keyCentering: 4,
  sensitivity: { pitch: 1, roll: 1, yaw: 1 },
  throttleRate: 0.35,
  mouseFlight: false,
  mouseGain: 2.5,
  mouseInvertY: false,
  mouseAutoCenter: true,
  gamepadIndex: -1,
};

const STORAGE_KEY = 'su57sim.input.v1';

export function loadInputConfig(): InputConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_INPUT_CONFIG);
    const parsed = JSON.parse(raw) as Partial<InputConfig>;
    return {
      ...structuredClone(DEFAULT_INPUT_CONFIG),
      ...parsed,
      keys: { ...DEFAULT_KEYS, ...(parsed.keys ?? {}) },
      axes: { ...structuredClone(DEFAULT_INPUT_CONFIG.axes), ...(parsed.axes ?? {}) },
      keyRate: { ...DEFAULT_INPUT_CONFIG.keyRate, ...(parsed.keyRate ?? {}) },
      sensitivity: { ...DEFAULT_INPUT_CONFIG.sensitivity, ...(parsed.sensitivity ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULT_INPUT_CONFIG);
  }
}

export function saveInputConfig(c: InputConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch {
    /* storage unavailable (e.g. sandboxed frame) — settings last for this session only */
  }
}

/** Human-readable key name for a KeyboardEvent.code. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = {
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    BracketLeft: '[',
    BracketRight: ']',
    Equal: '=',
    Minus: '−',
    Backquote: '`',
    Space: 'Space',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
  };
  return map[code] ?? code;
}
