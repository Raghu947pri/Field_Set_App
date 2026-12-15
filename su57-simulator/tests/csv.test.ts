import { describe, expect, it } from 'vitest';
import { csvField, csvFileName, csvNumber, exportKeys, toCsv } from '../src/telemetry/csv';
import type { ChannelDef, RecorderView, RecordingMeta } from '../src/telemetry/types';
import { FlightRecorder } from '../src/telemetry/recorder';
import { makeDemoSnapshot } from '../src/fdm/demoSnapshot';

/** Minimal in-memory RecorderView for exact control over values. */
function fakeRecorder(cols: Record<string, number[]>, units: Record<string, string>, meta?: Partial<RecordingMeta>): RecorderView {
  const keys = Object.keys(cols);
  const channels: ChannelDef[] = keys.map((k) => ({
    key: k,
    label: k,
    unit: units[k] ?? '',
    group: 'g',
    description: '',
    get: () => 0,
  }));
  const n = cols[keys[0]].length;
  return {
    length: n,
    channels,
    revision: 1,
    meta: {
      scenario: 'Test, "quoted" scenario',
      scenarioId: 'test/id 1',
      startedAtLocal: '14/12/2026, 10:00:00',
      seed: 7,
      dtPhysics: 1 / 240,
      sampleRate: 20,
      modelVersion: '1.0.0',
      notes: ['line one\nline two'],
      ...meta,
    },
    series: (k: string) => Float64Array.from(cols[k]),
  };
}

function dataLines(csv: string): string[] {
  return csv.split('\r\n').filter((l) => l.length > 0 && !l.startsWith('#'));
}

describe('csv field helpers', () => {
  it('quotes per RFC 4180 only when needed', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('cr\rhere')).toBe('"cr\rhere"');
  });

  it('formats numbers with a dot decimal, no grouping, NaN as empty', () => {
    expect(csvNumber(1234567)).toBe('1234567');
    expect(csvNumber(-0.5)).toBe('-0.5');
    expect(csvNumber(1 / 3)).toBe('0.3333333333');
    expect(csvNumber(NaN)).toBe('');
    expect(csvNumber(Infinity)).toBe('');
    expect(csvNumber(1e-12)).toBe('1e-12');
  });
});

describe('toCsv', () => {
  const rec = fakeRecorder(
    { t: [0, 0.05, 0.1, 0.15, 0.2], alt: [100, 101.5, NaN, 103, 104], odd: [1, 2, 3, 4, 5] },
    { t: 's', alt: 'm', odd: 'a,b "x"' },
  );

  it('writes metadata comments, a key [unit] header and one row per sample', () => {
    const csv = toCsv(rec);
    const lines = csv.split('\r\n');
    expect(lines[0].startsWith('#')).toBe(true);
    expect(csv).toContain('# scenario: Test, "quoted" scenario');
    expect(csv).toContain('# seed: 7');
    expect(csv).toContain('# sample_rate_hz: 20');
    expect(csv).toContain('# note: line one line two'); // newlines flattened in comments
    expect(csv).toMatch(/# disclaimer: .*open-source data/);
    const data = dataLines(csv);
    expect(data[0]).toBe('t [s],alt [m],"odd [a,b ""x""]"');
    expect(data).toHaveLength(1 + 5);
    expect(data[1]).toBe('0,100,1');
    expect(data[3]).toBe('0.1,,3'); // NaN → empty field
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv).not.toMatch(/[^\r]\n/); // every line break is CRLF (none inside fields here)
  });

  it('decimates by keeping every Nth sample', () => {
    const d2 = dataLines(toCsv(rec, { decimate: 2 }));
    expect(d2).toHaveLength(1 + 3); // samples 0, 2, 4
    expect(d2.slice(1).map((l) => l.split(',')[0])).toEqual(['0', '0.1', '0.2']);
    const d10 = dataLines(toCsv(rec, { decimate: 10 }));
    expect(d10).toHaveLength(1 + 1);
    expect(toCsv(rec, { decimate: 2 })).toContain('# samples: 3');
  });

  it('exports a channel subset with time first and unknown keys ignored', () => {
    expect(exportKeys(rec, ['odd', 'nope', 'alt'])).toEqual(['t', 'odd', 'alt']);
    const data = dataLines(toCsv(rec, { channels: ['alt'] }));
    expect(data[0]).toBe('t [s],alt [m]');
    expect(data[2]).toBe('0.05,101.5');
  });

  it('handles an empty recording', () => {
    const empty = fakeRecorder({ t: [], alt: [] }, { t: 's', alt: 'm' });
    const csv = toCsv(empty);
    expect(dataLines(csv)).toEqual(['t [s],alt [m]']);
    expect(csv).toContain('# samples: 0');
  });

  it('round-trips a real FlightRecorder with every registered channel', () => {
    const fr = new FlightRecorder(10);
    fr.start({
      scenario: 'demo',
      scenarioId: 'demo',
      startedAtLocal: 'now',
      seed: 1,
      dtPhysics: 0.01,
      modelVersion: 'x',
      notes: [],
    });
    for (let t = 0; t <= 2.0001; t += 0.01) fr.offer(makeDemoSnapshot(t));
    const csv = toCsv(fr);
    const data = dataLines(csv);
    expect(data[0].split(',')).toHaveLength(fr.channels.length);
    expect(data).toHaveLength(1 + fr.length);
    for (const row of data.slice(1)) expect(row.split(',')).toHaveLength(fr.channels.length);
  });
});

describe('csvFileName', () => {
  it('uses the local timestamp and a sanitised scenario id', () => {
    const rec = fakeRecorder({ t: [0] }, { t: 's' });
    const name = csvFileName(rec, 'selection', new Date(2026, 11, 14, 9, 5, 7));
    expect(name).toBe('su57-flight-test-id-1-selection-20261214-090507.csv');
  });
});
