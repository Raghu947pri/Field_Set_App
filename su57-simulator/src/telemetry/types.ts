/**
 * MODULE 10 — TELEMETRY: shared types.
 */
import type { SimSnapshot } from '../fdm/snapshot';

export interface ChannelDef {
  key: string; // unique, CSV column id (snake_case)
  label: string; // human-readable name
  unit: string; // SI unit string ('' for dimensionless)
  group: string; // grouping for UI pickers
  description: string;
  get: (s: SimSnapshot) => number;
}

export interface RecordingMeta {
  scenario: string;
  scenarioId: string;
  startedAtLocal: string; // local wall-clock time, human readable
  seed: number;
  dtPhysics: number; // s
  sampleRate: number; // Hz
  modelVersion: string;
  notes: string[];
}

/** Read-only view over recorded data (column-oriented). */
export interface RecorderView {
  readonly length: number; // number of samples
  readonly channels: readonly ChannelDef[];
  readonly meta: RecordingMeta;
  /** Column for a channel key; a view of `length` samples (do not mutate). */
  series(key: string): Float64Array;
  /** Increments every time new samples are appended or the recording is cleared. */
  readonly revision: number;
}
