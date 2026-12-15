/**
 * Control configuration screen: keyboard bindings (re-bindable), mouse flight, game controller /
 * joystick axis & button mapping with live readouts, and sensitivity settings.
 */
import type { App } from './app';
import { ACTIONS, DEFAULT_INPUT_CONFIG, keyLabel, type ActionId, type AxisName, type InputConfig } from '../input/bindings';
import { checkbox, clear, h, slider } from './dom';
import { fmt } from '../core/units';

export class ControlsDialog {
  private dlg: HTMLDialogElement;
  private app: App;
  private body!: HTMLElement;
  private tab = 'keyboard';
  private live: number | null = null;
  private cancelCapture: (() => void) | null = null;

  constructor(dlg: HTMLDialogElement, app: App) {
    this.dlg = dlg;
    this.app = app;
    dlg.addEventListener('close', () => {
      if (this.live !== null) cancelAnimationFrame(this.live);
      this.live = null;
      this.cancelCapture?.();
      app.input.enabled = true;
    });
  }

  open(): void {
    this.render();
    this.app.input.enabled = false;
    this.dlg.showModal();
  }

  private cfg(): InputConfig {
    return this.app.input.config;
  }

  private save(c: InputConfig): void {
    this.app.input.setConfig(c);
  }

  private render(): void {
    clear(this.dlg);
    const tabs = h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Device' });
    const defs: [string, string][] = [['keyboard', 'Keyboard'], ['mouse', 'Mouse'], ['gamepad', 'Game controller / joystick'], ['sensitivity', 'Sensitivity']];
    for (const [id, label] of defs) {
      const b = h('button', { type: 'button', role: 'tab', 'aria-pressed': String(this.tab === id), text: label });
      b.addEventListener('click', () => {
        this.tab = id;
        this.render();
      });
      tabs.append(b);
    }
    const close = h('button', { type: 'button', class: 'btn', text: 'Close' });
    close.addEventListener('click', () => this.dlg.close());
    this.body = h('div', { class: 'dlg-body' });
    const resetBtn = h('button', { type: 'button', class: 'btn', text: 'Restore defaults' });
    resetBtn.addEventListener('click', () => {
      this.save(structuredClone(DEFAULT_INPUT_CONFIG));
      this.render();
    });
    this.dlg.append(
      h('div', { class: 'dlg-head' }, h('h2', { id: 'controls-title', text: 'Control configuration' }), tabs),
      this.body,
      h('div', { class: 'dlg-foot' }, h('span', { class: 'note', text: 'Settings are saved in this browser when storage is available.' }), h('div', { class: 'row' }, resetBtn, close)),
    );
    if (this.live !== null) cancelAnimationFrame(this.live);
    this.live = null;
    if (this.tab === 'keyboard') this.keyboard();
    else if (this.tab === 'mouse') this.mouse();
    else if (this.tab === 'gamepad') this.gamepad();
    else this.sensitivity();
  }

  private keyboard(): void {
    const table = h('table', { class: 'bind-table' });
    let group = '';
    for (const a of ACTIONS) {
      if (a.group !== group) {
        group = a.group;
        table.append(h('tr', {}, h('th', { colspan: 3, text: group })));
      }
      const keys = h('td');
      const paint = () => {
        clear(keys);
        const list = this.cfg().keys[a.id] ?? [];
        if (list.length === 0) keys.append(h('span', { class: 'note', text: 'unbound' }));
        for (const k of list) keys.append(h('span', { class: 'keycap', text: keyLabel(k) }));
      };
      paint();
      const rebind = h('button', { type: 'button', class: 'btn btn--small', text: 'Rebind' });
      rebind.addEventListener('click', () => {
        rebind.textContent = 'Press a key…';
        this.cancelCapture?.();
        this.cancelCapture = this.app.input.captureNextKey((code) => {
          const c = this.cfg();
          if (code !== 'Escape') {
            // A key can only drive one action: remove it elsewhere.
            for (const id of Object.keys(c.keys) as ActionId[]) c.keys[id] = c.keys[id].filter((k) => k !== code);
            c.keys[a.id] = [code];
            this.save(c);
          }
          this.render();
        });
      });
      table.append(h('tr', {}, h('td', { text: a.label }), keys, h('td', {}, rebind)));
    }
    this.body.append(h('p', { class: 'note', text: 'Click Rebind, then press the new key (Esc cancels). Flight keys move a virtual stick at the rate set under Sensitivity and re-centre when released.' }), table);
  }

  private mouse(): void {
    const c = this.cfg();
    const flight = checkbox('Mouse flight (virtual joystick with pointer lock)', c.mouseFlight, (v) => { c.mouseFlight = v; this.save(c); });
    const gain = slider({ label: 'Mouse gain', min: 0.5, max: 8, step: 0.1, value: c.mouseGain, format: (v) => fmt(v, 1), onInput: (v) => { c.mouseGain = v; this.save(c); } });
    const inv = checkbox('Invert pitch (mouse forward = nose up)', c.mouseInvertY, (v) => { c.mouseInvertY = v; this.save(c); });
    const ac = checkbox('Auto-centre the virtual stick', c.mouseAutoCenter, (v) => { c.mouseAutoCenter = v; this.save(c); });
    const engage = h('button', { type: 'button', class: 'btn btn--primary', text: 'Engage mouse flight now' });
    engage.addEventListener('click', async () => {
      c.mouseFlight = true;
      this.save(c);
      this.dlg.close();
      await this.app.input.requestMouseFlight();
    });
    this.body.append(
      h('div', { class: 'grid2' },
        h('div', { class: 'card' }, h('h3', { text: 'Mouse as control stick' }), flight.el, gain.el, inv.el, ac.el, engage),
        h('div', { class: 'card' }, h('h3', { text: 'Mouse in the 3-D view (camera)' }),
          h('p', { class: 'note', text: 'Drag: orbit / look around. Right-drag: pan (inspection, free camera). Wheel: zoom or camera distance; throttle while mouse flight is engaged. Click a part in the 360° inspection view to identify it. Double-click: reset the view.' }))),
    );
  }

  private gamepad(): void {
    const c = this.cfg();
    const devHost = h('div');
    const axes: AxisName[] = ['pitch', 'roll', 'yaw', 'throttle'];
    const bars: { name: AxisName; bar: HTMLElement; val: HTMLElement }[] = [];
    const rawHost = h('div', { class: 'kv' });
    const btnHost = h('div', { class: 'row' });
    const axisCards = axes.map((name) => {
      const b = c.axes[name];
      const sel = h('select');
      sel.append(h('option', { value: '-1', text: 'unassigned' }));
      for (let i = 0; i < 8; i++) sel.append(h('option', { value: String(i), text: `Axis ${i}` }));
      sel.value = String(b.index);
      sel.addEventListener('change', () => { b.index = Number(sel.value); this.save(c); });
      const detect = h('button', { type: 'button', class: 'btn btn--small', text: 'Detect' });
      detect.addEventListener('click', () => this.detectAxis((i) => { b.index = i; sel.value = String(i); this.save(c); detect.textContent = `Axis ${i}`; }, detect));
      const inv = checkbox('Invert', b.invert, (v) => { b.invert = v; this.save(c); });
      const dz = slider({ label: 'Dead zone', min: 0, max: 0.4, step: 0.01, value: b.deadzone, format: (v) => fmt(v, 2), onInput: (v) => { b.deadzone = v; this.save(c); } });
      const ex = slider({ label: 'Expo (curve)', min: 0, max: 1, step: 0.05, value: b.expo, format: (v) => fmt(v, 2), onInput: (v) => { b.expo = v; this.save(c); } });
      const extra = name === 'throttle' ? checkbox('Absolute lever (slider/throttle axis)', !!b.absolute, (v) => { b.absolute = v; this.save(c); }).el : null;
      const bar = h('div', { class: 'axis-bar' }, h('span'));
      const val = h('span', { class: 'mono', text: '0.00' });
      bars.push({ name, bar, val });
      return h('div', { class: 'card' }, h('h3', { text: name[0].toUpperCase() + name.slice(1) }), h('div', { class: 'row' }, sel, detect), inv.el, dz.el, ex.el, extra, h('div', { class: 'row' }, val), bar);
    });
    const tick = () => {
      this.live = requestAnimationFrame(tick);
      const pads = this.app.input.listGamepads();
      clear(devHost);
      if (pads.length === 0) devHost.append(h('p', { class: 'note', text: 'No game controller or joystick detected. Connect one and press any button (browsers only expose devices after an input).' }));
      for (const p of pads) devHost.append(h('p', { class: 'note', text: `#${p.index}: ${p.id} (${p.mapping || 'non-standard mapping'}) — ${p.axes.length} axes, ${p.buttons.length} buttons` }));
      const pad = pads.find((p) => c.gamepadIndex < 0 || p.index === c.gamepadIndex);
      clear(rawHost);
      clear(btnHost);
      if (pad) {
        pad.axes.forEach((v, i) => rawHost.append(h('span', { text: `Axis ${i}` }), h('span', { text: fmt(v, 3) })));
        pad.buttons.forEach((v, i) => {
          const act = c.buttons[i];
          btnHost.append(h('span', { class: 'keycap', style: v > 0.5 ? 'border-color: var(--accent); color: var(--accent)' : '', text: `${i}${act ? ': ' + (ACTIONS.find((a) => a.id === act)?.label ?? act) : ''}` }));
        });
      }
      for (const b of bars) {
        const bind = c.axes[b.name];
        const raw = pad && bind.index >= 0 ? pad.axes[bind.index] ?? 0 : 0;
        const v = bind.invert ? -raw : raw;
        b.val.textContent = `raw ${fmt(v, 2)}`;
        const span = b.bar.firstElementChild as HTMLElement;
        span.style.left = `${50 + Math.min(0, v) * 50}%`;
        span.style.width = `${Math.abs(v) * 50}%`;
      }
    };
    tick();
    // Button → action assignment.
    const assign = h('div', { class: 'row' });
    const btnSel = h('select');
    for (let i = 0; i < 17; i++) btnSel.append(h('option', { value: String(i), text: `Button ${i}` }));
    const actSel = h('select');
    actSel.append(h('option', { value: '', text: '— none —' }));
    for (const a of ACTIONS) actSel.append(h('option', { value: a.id, text: a.label }));
    const setBtn = h('button', { type: 'button', class: 'btn btn--small', text: 'Assign' });
    setBtn.addEventListener('click', () => {
      const i = Number(btnSel.value);
      if (actSel.value) c.buttons[i] = actSel.value as ActionId;
      else delete c.buttons[i];
      this.save(c);
    });
    assign.append(btnSel, actSel, setBtn);
    this.body.append(
      h('div', { class: 'card' }, h('h3', { text: 'Detected devices' }), devHost),
      h('div', { class: 'grid2', style: 'margin-top: 12px' }, ...axisCards),
      h('div', { class: 'grid2', style: 'margin-top: 12px' },
        h('div', { class: 'card' }, h('h3', { text: 'Raw axes' }), rawHost),
        h('div', { class: 'card' }, h('h3', { text: 'Buttons (live, with assigned action)' }), btnHost, h('h3', { text: 'Assign a button', style: 'margin-top: 10px' }), assign,
          h('p', { class: 'note', text: 'Standard game controllers: left stick = pitch/roll, right stick = yaw, triggers = throttle.' }))),
    );
  }

  private detectAxis(cb: (i: number) => void, btn: HTMLButtonElement): void {
    const base = this.app.input.listGamepads()[0]?.axes ?? [];
    btn.textContent = 'Move the axis…';
    const t0 = performance.now();
    const poll = () => {
      const pads = this.app.input.listGamepads();
      if (!pads.length || performance.now() - t0 > 6000) {
        btn.textContent = 'Detect';
        return;
      }
      const ax = pads[0].axes;
      let best = -1, bd = 0.5;
      ax.forEach((v, i) => {
        const d = Math.abs(v - (base[i] ?? 0));
        if (d > bd) { bd = d; best = i; }
      });
      if (best >= 0) cb(best);
      else requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }

  private sensitivity(): void {
    const c = this.cfg();
    const mk = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, f = (v: number) => fmt(v, 2)) =>
      slider({ label, min, max, step, value: get(), format: f, onInput: (v) => { set(v); this.save(c); } }).el;
    this.body.append(
      h('div', { class: 'grid2' },
        h('div', { class: 'card' }, h('h3', { text: 'Overall sensitivity (all devices)' }),
          mk('Pitch', () => c.sensitivity.pitch, (v) => (c.sensitivity.pitch = v), 0.2, 2, 0.05, (v) => `${fmt(v * 100)} %`),
          mk('Roll', () => c.sensitivity.roll, (v) => (c.sensitivity.roll = v), 0.2, 2, 0.05, (v) => `${fmt(v * 100)} %`),
          mk('Yaw', () => c.sensitivity.yaw, (v) => (c.sensitivity.yaw = v), 0.2, 2, 0.05, (v) => `${fmt(v * 100)} %`)),
        h('div', { class: 'card' }, h('h3', { text: 'Keyboard stick' }),
          mk('Pitch rate (full deflection / s)', () => c.keyRate.pitch, (v) => (c.keyRate.pitch = v), 0.5, 6, 0.1),
          mk('Roll rate', () => c.keyRate.roll, (v) => (c.keyRate.roll = v), 0.5, 6, 0.1),
          mk('Yaw rate', () => c.keyRate.yaw, (v) => (c.keyRate.yaw = v), 0.5, 6, 0.1),
          mk('Return-to-centre rate', () => c.keyCentering, (v) => (c.keyCentering = v), 0.5, 10, 0.1),
          mk('Throttle rate (lever / s)', () => c.throttleRate, (v) => (c.throttleRate = v), 0.05, 1, 0.05))),
      h('p', { class: 'note note--fcs', text: 'Stick inputs are commands to the selected flight-control mode: in CAS the stick commands pitch and roll rate (with g and AoA limits); in DIRECT it moves the surfaces directly. These are generic, simulated control laws — not verified Su-57 behaviour.' }),
    );
  }
}
