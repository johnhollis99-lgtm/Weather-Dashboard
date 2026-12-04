import { describe, expect, it } from 'vitest';
import {
  combinedAgreement,
  ensembleAgreement,
  localDate,
  membersFor,
  precipLevel,
  tmaxLevel,
  worstLevel,
} from './agreement.js';
import { ENSEMBLE_MODELS } from './modelSuite.js';
import tahoeEns from './__fixtures__/2026-12-03/south-lake-tahoe-ensemble.json';

describe('agreement thresholds', () => {
  it('maps Tmax member spread (sd, °C) to high / med / low', () => {
    expect(tmaxLevel(0)).toBe('high');
    expect(tmaxLevel(1.5)).toBe('high');
    expect(tmaxLevel(1.51)).toBe('med');
    expect(tmaxLevel(3.0)).toBe('med');
    expect(tmaxLevel(3.01)).toBe('low');
  });

  it('maps majority-side share of the precip vote to high / med / low', () => {
    expect(precipLevel(1)).toBe('high');
    expect(precipLevel(0.8)).toBe('high');
    expect(precipLevel(0.79)).toBe('med');
    expect(precipLevel(0.6)).toBe('med');
    expect(precipLevel(0.59)).toBe('low');
  });

  it('combines to the worst level', () => {
    expect(worstLevel('high', 'med')).toBe('med');
    expect(worstLevel('low', 'high', 'med')).toBe('low');
    expect(worstLevel('high', null)).toBe('high');
  });

  it('assigns local calendar dates using the response offset', () => {
    expect(localDate(Date.parse('2026-12-04T05:00Z'), -8 * 3600)).toBe('2026-12-03');
    expect(localDate(Date.parse('2026-12-04T08:00Z'), -8 * 3600)).toBe('2026-12-04');
  });
});

// Synthetic one-day ensemble at UTC (offset 0). highs[i] = member i's peak
// temperature; wet[i] = whether member i totals ≥ 0.01 in.
function ens({ highs, wet, suffix = '' }) {
  const time = Array.from({ length: 24 }, (_, h) => Date.UTC(2026, 11, 3, h) / 1000);
  const hourly = { time };
  highs.forEach((hi, i) => {
    const id = i === 0 ? '' : `_member${String(i).padStart(2, '0')}`;
    hourly[`temperature_2m${id}${suffix}`] = time.map((_, h) => (h === 14 ? hi : hi - 8));
    hourly[`precipitation${id}${suffix}`] = time.map((_, h) => (wet[i] && h === 10 ? 1.0 : 0));
  });
  return { utc_offset_seconds: 0, hourly };
}
const n31 = (f) => Array.from({ length: 31 }, (_, i) => f(i));

describe('ensembleAgreement — one ensemble', () => {
  it('is high when members agree on the high and unanimously stay dry', () => {
    const [d] = ensembleAgreement(ens({ highs: n31(() => 10), wet: n31(() => false) }), 'x', { multi: false });
    expect(d).toMatchObject({ date: '2026-12-03', n: 31, level: 'high' });
    expect(d.tmax.sd).toBe(0);
    expect(d.precip.fraction).toBe(0);
  });

  it('is low when the precip vote is near a coin flip', () => {
    const [d] = ensembleAgreement(ens({ highs: n31(() => 10), wet: n31((i) => i < 16) }), 'x', { multi: false });
    expect(d.precip.fraction).toBeCloseTo(16 / 31, 9);
    expect(d.precip.level).toBe('low');
    expect(d.level).toBe('low');
  });

  it('downgrades on Tmax spread even when the precip vote is unanimous', () => {
    // highs alternate 8 / 12 → sd ≈ 2.0 °C → med
    const [d] = ensembleAgreement(ens({ highs: n31((i) => (i % 2 ? 8 : 12)), wet: n31(() => true) }), 'x', { multi: false });
    expect(d.tmax.sd).toBeGreaterThan(1.9);
    expect(d.tmax.level).toBe('med');
    expect(d.precip.level).toBe('high');
    expect(d.level).toBe('med');
  });
});

describe('membersFor — key grouping', () => {
  it('groups control + members per model and ignores all-null columns', () => {
    const h = {
      temperature_2m_a: [1],
      temperature_2m_member01_a: [2],
      temperature_2m_member02_a: [null],
      temperature_2m_b: [3],
    };
    expect(Object.keys(membersFor(h, 'temperature_2m', 'a', true)).sort()).toEqual(['00', '01']);
    expect(Object.keys(membersFor(h, 'temperature_2m', 'b', true))).toEqual(['00']);
  });
});

describe('combinedAgreement', () => {
  it('caps a day at low when two ensembles each agree internally but split with each other', () => {
    const a = ens({ highs: n31(() => 10), wet: n31(() => true), suffix: '_a' });
    const b = ens({ highs: n31(() => 10), wet: n31(() => false), suffix: '_b' });
    const json = { ...a, hourly: { ...a.hourly, ...b.hourly } };
    const r = combinedAgreement(json, [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ]);
    expect(r.days[0].byModel.map((m) => m.level)).toEqual(['high', 'high']);
    expect(r.days[0].split).toBe(true);
    expect(r.days[0].level).toBe('low');
  });

  it('reads both GEFS and AIGEFS from the recorded Tahoe response: 7 days × 31 members', () => {
    const r = combinedAgreement(tahoeEns, ENSEMBLE_MODELS);
    expect(r.ensembles.map((e) => [e.label, e.present])).toEqual([
      ['GEFS', true],
      ['AIGEFS', true],
    ]);
    expect(r.days).toHaveLength(7);
    expect(r.days[0].date).toBe('2026-12-03');
    for (const d of r.days) {
      expect(d.byModel.map((m) => m.n)).toEqual([31, 31]);
      expect(['high', 'med', 'low']).toContain(d.level);
    }
  });
});

describe('precip member spread (what the Confidence panel showed)', () => {
  it('carries mean / min / max member totals per day', () => {
    const { days } = combinedAgreement(tahoeEns, ENSEMBLE_MODELS);
    expect(days).toHaveLength(7);
    for (const d of days) {
      expect(d.byModel[0].model).toBe('GEFS');
      const p = d.byModel[0].precip;
      expect(Number.isFinite(p.mean)).toBe(true);
      expect(p.min).toBeLessThanOrEqual(p.mean);
      expect(p.mean).toBeLessThanOrEqual(p.max);
    }
  });
});
