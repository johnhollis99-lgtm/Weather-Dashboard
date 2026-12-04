import { describe, expect, it } from 'vitest';
import { COAST_RELEVANCE_MI, distanceToCoastMi, haversineMi, isCoastal, sortByDistance } from './geo.js';
import { RESORTS } from './resorts.js';
import { SURF_SPOTS } from './surfSpots.js';

describe('sortByDistance', () => {
  it('orders resorts nearest-first from the picked location', () => {
    const fromTahoe = sortByDistance(RESORTS, 39.0968, -120.0324, (r) => [r.base.lat, r.base.lon]);
    expect(fromTahoe[0].distanceMi).toBeLessThan(fromTahoe.at(-1).distanceMi);
    expect(fromTahoe.at(-1).region).toBe('SoCal');
    const fromOceanside = sortByDistance(RESORTS, 33.1959, -117.3795, (r) => [r.base.lat, r.base.lon]);
    expect(fromOceanside[0].id).toBe('big-bear');
    for (let i = 1; i < fromOceanside.length; i++) expect(fromOceanside[i].distanceMi).toBeGreaterThanOrEqual(fromOceanside[i - 1].distanceMi);
  });
  it('orders surf spots, and keeps registry order with null distance for a bad origin', () => {
    expect(sortByDistance(SURF_SPOTS, 34.27, -119.29, (s) => [s.lat, s.lon])[0].id).toBe('ventura');
    const bad = sortByDistance(SURF_SPOTS, NaN, 0, (s) => [s.lat, s.lon]);
    expect(bad.map((s) => s.id)).toEqual(SURF_SPOTS.map((s) => s.id));
    expect(bad[0].distanceMi).toBeNull();
  });
  it('haversine sanity: 1° of latitude ≈ 69 mi', () => {
    expect(haversineMi(34, -118, 35, -118)).toBeCloseTo(69.1, 0);
  });
});

describe('coast relevance (open-ocean, ±~10 mi)', () => {
  it.each([
    ['Oceanside', 33.1959, -117.3795, true],
    ['San Francisco', 37.7749, -122.4194, true],
    ['Los Angeles downtown', 34.05, -118.25, true],
    ['Miami', 25.77, -80.19, true],
    ['Lake Tahoe', 39.0968, -120.0324, false],
    ['Reno', 39.5296, -119.8138, false],
    ['Denver', 39.7392, -104.9903, false],
    ['Big Bear Lake', 34.24, -116.91, false],
  ])('%s → %s', (_n, lat, lon, want) => {
    expect(isCoastal(lat, lon)).toBe(want);
  });
  it('uses a 50 mi threshold and is Infinity for a bad point', () => {
    expect(COAST_RELEVANCE_MI).toBe(50);
    expect(distanceToCoastMi(NaN, 0)).toBe(Infinity);
  });
});
