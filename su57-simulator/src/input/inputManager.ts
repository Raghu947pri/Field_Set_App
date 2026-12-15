/**
 * MODULE 7 — FLIGHT CONTROL SYSTEM / INPUT: keyboard, mouse and game-controller / joystick input.
 *
 * Produces normalised PilotInput every frame. Keyboard flight keys move a virtual stick at a
 * configurable rate with spring return; the mouse (with pointer lock) acts as a virtual
 * joystick; any device exposed by the Gamepad API (game controllers and USB joysticks) can be
 * mapped axis-by-axis with dead zone, expo and inversion. Discrete actions are emitted as events.
 */
import { clamp } from '../core/math';
import type { PilotInput } from '../fcs/types';
import { ACTIONS, type ActionId, type AxisBinding, type InputConfig, loadInputConfig, saveInputConfig } from './bindings';

export type ActionListener = (a: ActionId) => void;

export interface GamepadInfo {
  index: number;
  id: string;
  mapping: string;
  axes: number[];
  buttons: number[];
}

const HELD = new Set(ACTIONS.filter((a) => a.held).map((a) => a.id));

function shapeAxis(raw: number, b: AxisBinding): number {
  let v = b.invert ? -raw : raw;
  const dz = clamp(b.deadzone, 0, 0.5);
  const a = Math.abs(v);
  v = a <= dz ? 0 : (Math.sign(v) * (a - dz)) / (1 - dz);
  return (1 - b.expo) * v + b.expo * v * v * v;
}

export class InputManager {
  config: InputConfig;
  /** Virtual stick state, −1..1. */
  stick = { pitch: 0, roll: 0, yaw: 0 };
  throttle = 0;
  wheelBrake = 0;
  airbrake = false;
  gearDown = true;
  pitchTrim = 0;
  masterL = true;
  masterR = true;
  /** When false (e.g. typing in a form field) flight keys are ignored. */
  enabled = true;
  private held = new Set<string>();
  private listeners: ActionListener[] = [];
  private mouse = { x: 0, y: 0, active: false };
  private prevButtons: boolean[] = [];
  private capture: ((code: string) => void) | null = null;
  private gamepadSeen = false;
  private throttleAxisActive = false;
  private readonly target: HTMLElement;

  constructor(target: HTMLElement, config: InputConfig = loadInputConfig()) {
    this.target = target;
    this.config = config;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.held.clear());
    document.addEventListener('pointerlockchange', () => {
      this.mouse.active = document.pointerLockElement === this.target;
      if (!this.mouse.active) {
        this.mouse.x = 0;
        this.mouse.y = 0;
      }
    });
    this.target.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('gamepadconnected', () => (this.gamepadSeen = true));
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('mousemove', this.onMouseMove);
  }

  onAction(cb: ActionListener): () => void {
    this.listeners.push(cb);
    return () => (this.listeners = this.listeners.filter((l) => l !== cb));
  }

  private emit(a: ActionId): void {
    for (const l of this.listeners) l(a);
  }

  /** Capture the next key press (for re-binding). Returns a cancel function. */
  captureNextKey(cb: (code: string) => void): () => void {
    this.capture = cb;
    return () => {
      if (this.capture === cb) this.capture = null;
    };
  }

  setConfig(c: InputConfig): void {
    this.config = c;
    saveInputConfig(c);
  }

  /** Request pointer lock for mouse flight (must be called from a click handler). */
  async requestMouseFlight(): Promise<boolean> {
    try {
      await this.target.requestPointerLock();
      return true;
    } catch {
      return false;
    }
  }

  get mouseFlightActive(): boolean {
    return this.mouse.active && this.config.mouseFlight;
  }

  /** Set state directly (scenario start). */
  setState(s: Partial<{ throttle: number; gearDown: boolean; airbrake: boolean }>): void {
    if (s.throttle !== undefined) this.throttle = clamp(s.throttle, 0, 1);
    if (s.gearDown !== undefined) this.gearDown = s.gearDown;
    if (s.airbrake !== undefined) this.airbrake = s.airbrake;
    this.stick = { pitch: 0, roll: 0, yaw: 0 };
    this.mouse.x = this.mouse.y = 0;
  }

  private isTyping(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  private actionsFor(code: string): ActionId[] {
    const out: ActionId[] = [];
    for (const [a, codes] of Object.entries(this.config.keys) as [ActionId, string[]][]) if (codes.includes(code)) out.push(a);
    return out;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.capture) {
      e.preventDefault();
      const cb = this.capture;
      this.capture = null;
      cb(e.code);
      return;
    }
    if (!this.enabled || this.isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const acts = this.actionsFor(e.code);
    if (acts.length === 0) return;
    e.preventDefault();
    if (e.repeat) return;
    this.held.add(e.code);
    for (const a of acts) if (!HELD.has(a)) this.trigger(a);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.held.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.mouse.active || !this.config.mouseFlight) return;
    const g = this.config.mouseGain / 1000;
    this.mouse.x = clamp(this.mouse.x + e.movementX * g, -1, 1);
    this.mouse.y = clamp(this.mouse.y + e.movementY * g * (this.config.mouseInvertY ? -1 : 1), -1, 1);
  };

  /** Mouse wheel adjusts the throttle (wired by the viewport). */
  wheel(deltaY: number): void {
    this.throttle = clamp(this.throttle - Math.sign(deltaY) * 0.03, 0, 1);
  }

  private trigger(a: ActionId): void {
    switch (a) {
      case 'throttleIdle':
        this.throttle = 0;
        break;
      case 'throttleMil':
        this.throttle = 0.8;
        break;
      case 'throttleMax':
        this.throttle = 1;
        break;
      case 'airbrake':
        this.airbrake = !this.airbrake;
        break;
      case 'gear':
        this.gearDown = !this.gearDown;
        break;
      default:
        break;
    }
    this.emit(a);
  }

  private isHeld(a: ActionId): boolean {
    for (const code of this.config.keys[a] ?? []) if (this.held.has(code)) return true;
    return false;
  }

  listGamepads(): GamepadInfo[] {
    if (!('getGamepads' in navigator)) return [];
    const out: GamepadInfo[] = [];
    for (const gp of navigator.getGamepads()) {
      if (!gp) continue;
      out.push({ index: gp.index, id: gp.id, mapping: gp.mapping, axes: [...gp.axes], buttons: gp.buttons.map((b) => b.value) });
    }
    return out;
  }

  private activeGamepad(): Gamepad | null {
    if (!('getGamepads' in navigator)) return null;
    const pads = navigator.getGamepads();
    if (this.config.gamepadIndex >= 0) return pads[this.config.gamepadIndex] ?? null;
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  /** Sample all devices and produce this frame's pilot input. */
  poll(dt: number): PilotInput {
    const c = this.config;
    // ── Keyboard virtual stick.
    const axis = (pos: ActionId, neg: ActionId) => (this.isHeld(pos) ? 1 : 0) - (this.isHeld(neg) ? 1 : 0);
    const kP = this.enabled ? axis('pitchUp', 'pitchDown') : 0;
    const kR = this.enabled ? axis('rollRight', 'rollLeft') : 0;
    const kY = this.enabled ? axis('yawRight', 'yawLeft') : 0;
    const move = (v: number, dir: number, rate: number) => {
      if (dir !== 0) return clamp(v + dir * rate * dt, -1, 1);
      const r = c.keyCentering * dt;
      return Math.abs(v) <= r ? 0 : v - Math.sign(v) * r;
    };
    this.stick.pitch = move(this.stick.pitch, kP, c.keyRate.pitch);
    this.stick.roll = move(this.stick.roll, kR, c.keyRate.roll);
    this.stick.yaw = move(this.stick.yaw, kY, c.keyRate.yaw);

    if (this.isHeld('throttleUp')) this.throttle = clamp(this.throttle + c.throttleRate * dt, 0, 1);
    if (this.isHeld('throttleDown')) this.throttle = clamp(this.throttle - c.throttleRate * dt, 0, 1);
    this.wheelBrake = this.isHeld('brakes') ? 1 : 0;
    this.pitchTrim = (this.isHeld('trimNoseUp') ? -1 : 0) + (this.isHeld('trimNoseDown') ? 1 : 0);

    let pitch = this.stick.pitch;
    let roll = this.stick.roll;
    let yaw = this.stick.yaw;

    // ── Mouse virtual joystick.
    if (this.mouseFlightActive) {
      if (c.mouseAutoCenter) {
        const k = Math.exp(-dt / 1.2);
        this.mouse.x *= k;
        this.mouse.y *= k;
      }
      pitch = clamp(pitch + this.mouse.y, -1, 1);
      roll = clamp(roll + this.mouse.x, -1, 1);
    }

    // ── Game controller / joystick.
    const gp = this.activeGamepad();
    if (gp) {
      const ax = (b: AxisBinding) => (b.index >= 0 && b.index < gp.axes.length ? shapeAxis(gp.axes[b.index], b) : 0);
      pitch = clamp(pitch + ax(c.axes.pitch), -1, 1);
      roll = clamp(roll + ax(c.axes.roll), -1, 1);
      yaw = clamp(yaw + ax(c.axes.yaw), -1, 1);
      const tb = c.axes.throttle;
      if (tb.index >= 0 && tb.index < gp.axes.length) {
        const raw = tb.invert ? -gp.axes[tb.index] : gp.axes[tb.index];
        if (tb.absolute) {
          if (Math.abs(raw) > 0.02 || this.throttleAxisActive) {
            this.throttleAxisActive = true;
            this.throttle = clamp((raw + 1) / 2, 0, 1);
          }
        } else {
          const v = shapeAxis(raw, { ...tb, invert: false });
          this.throttle = clamp(this.throttle + v * c.throttleRate * dt, 0, 1);
        }
      }
      // Standard-mapping triggers: RT (7) throttle up, LT (6) throttle down.
      if (gp.mapping === 'standard') {
        const rt = gp.buttons[7]?.value ?? 0;
        const lt = gp.buttons[6]?.value ?? 0;
        this.throttle = clamp(this.throttle + (rt - lt) * c.throttleRate * dt, 0, 1);
      }
      gp.buttons.forEach((b, i) => {
        const pressed = b.pressed;
        const act = c.buttons[i];
        if (act) {
          if (act === 'brakes') {
            if (pressed) this.wheelBrake = 1;
          } else if (act === 'trimNoseUp' || act === 'trimNoseDown') {
            if (pressed) this.pitchTrim = act === 'trimNoseUp' ? -1 : 1;
          } else if (pressed && !this.prevButtons[i]) {
            this.trigger(act);
          }
        }
        this.prevButtons[i] = pressed;
      });
    }

    return {
      stickPitch: clamp(pitch * c.sensitivity.pitch, -1, 1),
      stickRoll: clamp(roll * c.sensitivity.roll, -1, 1),
      pedals: clamp(yaw * c.sensitivity.yaw, -1, 1),
      throttleL: this.throttle,
      throttleR: this.throttle,
      wheelBrake: this.wheelBrake,
      airbrake: this.airbrake,
      gearDown: this.gearDown,
      pitchTrim: this.pitchTrim,
      masterL: this.masterL,
      masterR: this.masterR,
    };
  }

  get hasGamepad(): boolean {
    return this.gamepadSeen || this.listGamepads().length > 0;
  }
}
