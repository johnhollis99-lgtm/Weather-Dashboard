import { describe, expect, it } from 'vitest';
import { bandPosition } from './gauge.js';
import { CAPE, CIN_MAG, LIFTED_INDEX_NEG, MIXING_HEIGHT, PWAT_RATIO, bandOf } from './thresholds.js';

describe('bandPosition', () => {
  it('agrees with bandOf on the band, and is monotonic in value', () => {
    for (const bands of [CAPE, CIN_MAG, LIFTED_INDEX_NEG, MIXING_HEIGHT, PWAT_RATIO]) {
      let prev = -1;
      const lo = bands[0].max - 2 * Math.abs(bands[0].max || 1);
      const hi = bands[bands.length - 2].max * 2 + 1;
      for (let k = 0; k <= 200; k++) {
        const v = lo + ((hi - lo) * k) / 200;
        const p = bandPosition(v, bands);
        expect(p.band).toBe(bandOf(v, bands));
        expect(p.position).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(p.position).toBeGreaterThanOrEqual(0);
        expect(p.position).toBeLessThanOrEqual(1);
        prev = p.position;
      }
    }
  });
  it('places a value inside its own segment', () => {
    // CAPE 650 J/kg: band 1 (300–1000), halfway → (1 + 0.5) / 5
    expect(bandPosition(650, CAPE).position).toBeCloseTo(1.5 / 5, 6);
    // CAPE 10: first band, lower bound mirrors the 300→1000 span (−400) → (10+400)/700 of segment 0
    expect(bandPosition(10, CAPE).position).toBeCloseTo((410 / 700) / 5, 6);
    // past the last finite max pins inside the last segment, never beyond 1
    expect(bandPosition(1e9, CAPE).position).toBe(1);
  });
  it('null for missing input', () => {
    expect(bandPosition(null, CAPE)).toBeNull();
    expect(bandPosition(NaN, CAPE)).toBeNull();
    expect(bandPosition(5, [])).toBeNull();
  });
});
