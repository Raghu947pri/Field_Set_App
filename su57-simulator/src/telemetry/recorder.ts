/**
 * MODULE 10 — TELEMETRY: flight-data recorder.
 * Column-oriented storage in growable Float64Arrays. Sampling is driven by simulation time
 * (not wall-clock), so a recording of a deterministic scenario is itself deterministic.
 */
import type { SimSnapshot } from '../fdm/snapshot';
import type { ChannelDef, RecorderView, RecordingMeta } from './types';
import { CHANNELS } from './channels';

export class FlightRecorder implements RecorderView {
  readonly channels: readonly ChannelDef[];
  meta: RecordingMeta;
  private cols: Float64Array[];
  private n = 0;
  private cap: number;
  private nextSampleT = -Infinity;
  private _revision = 0;
  recording = false;
  sampleRate: number;
  /** Hard cap on samples (≈ 2 h at 20 Hz); recording stops when reached. */
  readonly maxSamples: number;

  constructor(sampleRate = 20, channels: readonly ChannelDef[] = CHANNELS, maxSamples = 144000) {
    this.channels = channels;
    this.sampleRate = sampleRate;
    this.maxSamples = maxSamples;
    this.cap = 4096;
    this.cols = channels.map(() => new Float64Array(this.cap));
    this.meta = {
      scenario: '—',
      scenarioId: '',
      startedAtLocal: '',
      seed: 0,
      dtPhysics: 0,
      sampleRate,
      modelVersion: '',
      notes: [],
    };
  }

  get length(): number {
    return this.n;
  }

  get revision(): number {
    return this._revision;
  }

  start(meta: Omit<RecordingMeta, 'sampleRate'>): void {
    this.clear();
    this.meta = { ...meta, sampleRate: this.sampleRate };
    this.recording = true;
  }

  stop(): void {
    this.recording = false;
  }

  clear(): void {
    this.n = 0;
    this.nextSampleT = -Infinity;
    this._revision++;
  }

  /** True when a sample is due at simulation time t (cheap pre-check before building a snapshot). */
  isDue(t: number): boolean {
    return this.recording && t + 1e-9 >= this.nextSampleT && this.n < this.maxSamples;
  }

  /** Offer a snapshot; stored if a sample is due (simulation-time based). */
  offer(s: SimSnapshot): boolean {
    if (!this.recording) return false;
    if (s.t + 1e-9 < this.nextSampleT) return false;
    if (this.n >= this.maxSamples) {
      this.recording = false;
      return false;
    }
    if (this.n >= this.cap) this.grow();
    const chans = this.channels;
    for (let i = 0; i < chans.length; i++) {
      const v = chans[i].get(s);
      this.cols[i][this.n] = Number.isFinite(v) ? v : NaN;
    }
    this.n++;
    const period = 1 / this.sampleRate;
    this.nextSampleT = this.nextSampleT === -Infinity ? s.t + period : this.nextSampleT + period;
    if (this.nextSampleT < s.t) this.nextSampleT = s.t + period; // after pauses / time jumps
    this._revision++;
    return true;
  }

  series(key: string): Float64Array {
    const i = this.channels.findIndex((c) => c.key === key);
    if (i < 0) throw new Error(`Unknown channel ${key}`);
    return this.cols[i].subarray(0, this.n);
  }

  hasChannel(key: string): boolean {
    return this.channels.some((c) => c.key === key);
  }

  private grow(): void {
    this.cap *= 2;
    this.cols = this.cols.map((c) => {
      const nc = new Float64Array(this.cap);
      nc.set(c.subarray(0, this.n));
      return nc;
    });
  }
}
