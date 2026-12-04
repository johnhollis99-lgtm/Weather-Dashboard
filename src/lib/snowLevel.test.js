import { describe, expect, it } from 'vitest';
import {
  DORMANT_MARGIN_FT,
  SNOW_LEVEL_OFFSET_FT,
  compareSnowLevels,
  derivedSnowLevels,
  dormantCheck,
  firstBelow,
  isoDurationMs,
  officialSnowLevels,
  mergeSnowLevels,
  passCrossings,
  wetBulb,
  wetBulbZero,
} from './snowLevel.js';
import { LEVELS_HPA } from './modelSuite.js';
import { PASSES } from './passes.js';
import { mToFt } from './units.js';
import manifest from './__fixtures__/2026-12-03/manifest.json';
import tahoeLevels from './__fixtures__/2026-12-03/south-lake-tahoe-levels.json';
import tahoeGrid from './__fixtures__/2026-12-03/south-lake-tahoe-nws-grid.json';

const NOW = Date.parse(manifest.recordedAt);
const H = 3600_000;

describe('wetBulb — psychrometric solver', () => {
  it('matches the published value: 20 °C, 50 % RH, sea level → 13.7 °C (Stull 2011, JAMC 50:2267)', () => {
    expect(Math.abs(wetBulb(20, 50, 1013.25) - 13.7)).toBeLessThan(0.2);
  });

  it('equals the air temperature at saturation', () => {
    expect(wetBulb(10, 100, 850)).toBeCloseTo(10, 6);
    expect(wetBulb(0, 100, 700)).toBeCloseTo(0, 6);
  });

  it('lies between the dewpoint and the air temperature', () => {
    const tw = wetBulb(5, 40, 800);
    expect(tw).toBeLessThan(5);
    expect(tw).toBeGreaterThan(-7.4); // Td at 5 °C / 40 % ≈ −7.5 °C
  });

  it('is pressure-aware: same T/RH gives a lower wet bulb aloft', () => {
    expect(wetBulb(5, 40, 700)).toBeLessThan(wetBulb(5, 40, 1000));
  });

  it('returns null for missing inputs rather than a number', () => {
    expect(wetBulb(null, 50, 1000)).toBeNull();
    expect(wetBulb(5, undefined, 1000)).toBeNull();
  });
});

describe('wetBulbZero — 0 °C crossing, interpolated in height', () => {
  it('interpolates linearly between bracketing levels', () => {
    expect(wetBulbZero([{ zM: 1000, twC: 2 }, { zM: 2000, twC: -2 }]).wbzM).toBeCloseTo(1500, 6);
    expect(wetBulbZero([{ zM: 2000, twC: -1 }, { zM: 1000, twC: 3 }]).wbzM).toBeCloseTo(1750, 6);
  });

  it('takes the HIGHEST crossing when a warm nose sits over a cold surface layer', () => {
    const r = wetBulbZero([
      { zM: 500, twC: -1 },
      { zM: 1000, twC: 1 },
      { zM: 1500, twC: -3 },
    ]);
    expect(r.state).toBe('crossing');
    expect(r.wbzM).toBeCloseTo(1125, 6);
  });

  it('distinguishes all-cold, all-warm and too-little data', () => {
    expect(wetBulbZero([{ zM: 100, twC: -1 }, { zM: 900, twC: -5 }]).state).toBe('below-surface');
    expect(wetBulbZero([{ zM: 100, twC: 5 }, { zM: 900, twC: 1 }]).state).toBe('above-top');
    expect(wetBulbZero([{ zM: 100, twC: 5 }]).state).toBe('no-data');
  });
});

// A one-hour RRFS-shaped response for synthetic columns.
function levelsJson({ elevation, sp, sfc, levels }) {
  const hourly = { time: [1796342400], temperature_2m: [sfc.t], relative_humidity_2m: [sfc.rh], surface_pressure: [sp] };
  for (const [p, { z, t, rh }] of Object.entries(levels)) {
    hourly[`geopotential_height_${p}hPa`] = [z];
    hourly[`temperature_${p}hPa`] = [t];
    hourly[`relative_humidity_${p}hPa`] = [rh];
  }
  return { elevation, hourly };
}

describe('derivedSnowLevels — WBZ − offset from RRFS pressure levels', () => {
  it('drops below-ground levels (an underground warm level must not create a crossing)', () => {
    const json = levelsJson({
      elevation: 1900,
      sp: 810,
      sfc: { t: -0.5, rh: 100 },
      levels: {
        1000: { z: 100, t: 10, rh: 100 }, // underground, warm — extrapolated fiction
        850: { z: 1450, t: 4, rh: 100 }, // p ≥ surface pressure
        800: { z: 1950, t: -1, rh: 100 },
        700: { z: 3000, t: -8, rh: 100 },
      },
    });
    const [r] = derivedSnowLevels(json, [1000, 850, 800, 700]);
    expect(r.state).toBe('below-surface');
    expect(r.bound).toBe('at-or-below');
    expect(r.ft).toBeCloseTo(mToFt(1900) - SNOW_LEVEL_OFFSET_FT, 6);
  });

  it('places the snow level SNOW_LEVEL_OFFSET_FT below the interpolated WBZ', () => {
    const json = levelsJson({
      elevation: 1900,
      sp: 810,
      sfc: { t: 3, rh: 100 }, // Tw = 3 at 1902 m
      levels: { 800: { z: 2400, t: -1, rh: 100 } }, // Tw = −1
    });
    const [r] = derivedSnowLevels(json, [800]);
    const wbzM = 1902 + (3 * (2400 - 1902)) / 4;
    expect(r.state).toBe('crossing');
    expect(r.wbzFt).toBeCloseTo(mToFt(wbzM), 6);
    expect(r.ft).toBeCloseTo(mToFt(wbzM) - SNOW_LEVEL_OFFSET_FT, 6);
    expect(r.source).toBe('derived');
  });

  it('produces a sane series from the recorded South Lake Tahoe RRFS response', () => {
    const s = derivedSnowLevels(tahoeLevels, LEVELS_HPA);
    expect(s).toHaveLength(tahoeLevels.hourly.time.length);
    for (const r of s) {
      expect(['crossing', 'below-surface', 'above-top', 'no-data']).toContain(r.state);
      if (r.state === 'crossing') {
        expect(r.ft).toBeCloseTo(r.wbzFt - SNOW_LEVEL_OFFSET_FT, 6);
        expect(r.ft).toBeGreaterThan(0);
        expect(r.ft).toBeLessThan(16000);
      }
    }
    expect(s.filter((r) => r.state === 'crossing' || r.state === 'below-surface').length).toBeGreaterThan(48);
  });
});

describe('officialSnowLevels — NWS gridpoint, labeled official', () => {
  it('parses ISO-8601 durations NWS emits', () => {
    expect(isoDurationMs('PT3H')).toBe(3 * H);
    expect(isoDurationMs('P1DT6H')).toBe(30 * H);
    expect(isoDurationMs('PT30M')).toBe(30 * 60_000);
    expect(isoDurationMs('garbage')).toBeNull();
  });

  it('converts metres to feet and keeps the intervals (recorded Tahoe grid)', () => {
    const raw = tahoeGrid.properties.snowLevel;
    expect(raw.uom).toBe('wmoUnit:m');
    const s = officialSnowLevels(tahoeGrid.properties);
    expect(s).toHaveLength(raw.values.length);
    expect(s[0].ft).toBeCloseTo(raw.values[0].value * 3.28084, 6);
    expect(s.every((r) => r.source === 'official' && r.endT > r.t)).toBe(true);
    expect(s.map((r) => r.t)).toEqual([...s.map((r) => r.t)].sort((a, b) => a - b));
  });

  it('pairs official and derived at the official interval starts', () => {
    const official = [{ t: 0, endT: 3 * H, ft: 6000 }];
    const derived = [{ t: 0, ft: 5500, bound: 'value' }];
    expect(compareSnowLevels(official, derived)).toEqual([
      { t: 0, officialFt: 6000, derivedFt: 5500, diffFt: -500, derivedBound: 'value' },
    ]);
  });
});

describe('firstBelow / passCrossings — echo-crossing helper', () => {
  const falling = [
    { t: 1 * H, ft: 9500 },
    { t: 2 * H, ft: 8800 },
    { t: 3 * H, ft: 7300 },
    { t: 4 * H, ft: 7100 },
  ];

  it('finds the first time the snow level is below an elevation', () => {
    expect(firstBelow(falling, 7234)).toEqual({ t: 4 * H, ft: 7100, alreadyBelow: false });
  });

  it('flags "already below" when the first point in the window is below', () => {
    expect(firstBelow(falling, 9800)).toMatchObject({ t: 1 * H, alreadyBelow: true });
  });

  it('returns null when the snow level never gets that low', () => {
    expect(firstBelow(falling, 6000)).toBeNull();
  });

  it('honours the `from` cut-off', () => {
    expect(firstBelow(falling, 9800, { from: 2.5 * H })).toMatchObject({ t: 3 * H, alreadyBelow: true });
  });

  it('takes every reference elevation from passes.js, ordered low → high', () => {
    const c = passCrossings(falling);
    expect(c).toHaveLength(PASSES.length);
    for (const row of c) expect(row.elevationFt).toBe(PASSES.find((p) => p.id === row.id).elevationFt);
    expect(c.map((r) => r.elevationFt)).toEqual([...c.map((r) => r.elevationFt)].sort((a, b) => a - b));
    // Mt Rose (8,911) is met at 8,800 ft; Spooner (7,146) only at 7,100.
    expect(c.find((r) => r.id === 'mt-rose-summit').crossing.t).toBe(2 * H);
    expect(c.find((r) => r.id === 'spooner-summit').crossing.t).toBe(4 * H);
  });
});

describe('dormantCheck — snow level only, over the meteogram window', () => {
  const locFt = 6000;
  const levels = (ft) => [{ t: NOW, endT: NOW + 48 * H, ft }];

  it('is dormant when the minimum snow level stays > elevation + 3,000 ft', () => {
    const r = dormantCheck({ snowLevels: levels(locFt + DORMANT_MARGIN_FT + 100), locationFt: locFt, t0: NOW });
    expect(r.dormant).toBe(true);
    expect(r.summary).toMatch(/Quiet/);
  });

  it('uses a strict margin: exactly +3,000 ft is not dormant, and says by how much', () => {
    const r = dormantCheck({ snowLevels: levels(locFt + DORMANT_MARGIN_FT), locationFt: locFt, t0: NOW });
    expect(r.dormant).toBe(false);
    expect(r.summary).toMatch(/only 3,000 ft above this location/);
  });

  it('says "below this location" when the snow level drops under it', () => {
    const r = dormantCheck({ snowLevels: levels(locFt - 2900), locationFt: locFt, t0: NOW });
    expect(r.summary).toMatch(/falls to 3,100 ft, below this location \(6,000 ft\)/);
  });

  it('takes the MINIMUM: one low hour wakes the lane', () => {
    const s = [
      { t: NOW, ft: 12000 },
      { t: NOW + 10 * H, ft: locFt + 2000 },
      { t: NOW + 20 * H, ft: 12000 },
    ];
    const r = dormantCheck({ snowLevels: s, locationFt: locFt, t0: NOW });
    expect(r.dormant).toBe(false);
    expect(r.minT).toBe(NOW + 10 * H);
  });

  it('precipitation is irrelevant — a wet storm with a high snow level is still dormant', () => {
    // No precip input exists any more; a coastal rain event (snow level 7,500 ft
    // over a 50 ft beach) is dormant.
    const r = dormantCheck({ snowLevels: levels(7500), locationFt: 50, t0: NOW });
    expect(r.dormant).toBe(true);
  });

  it('evaluates only the given window (a clicked day)', () => {
    const s = [
      { t: NOW + 2 * H, ft: locFt + 500 }, // inside the default 48 h window
      { t: NOW + 72 * H, ft: 14000 },
    ];
    expect(dormantCheck({ snowLevels: s, locationFt: locFt, t0: NOW }).dormant).toBe(false);
    expect(dormantCheck({ snowLevels: s, locationFt: locFt, t0: NOW + 60 * H, t1: NOW + 84 * H }).dormant).toBe(true);
  });

  it('refuses to call it dormant without snow-level data', () => {
    const r = dormantCheck({ snowLevels: [], locationFt: locFt, t0: NOW });
    expect(r.dormant).toBe(false);
    expect(r.summary).toMatch(/Cannot assess/);
  });
});

describe('mergeSnowLevels — official first; derived only as a gated fallback', () => {
  const H = 3600_000;
  const T0 = Date.UTC(2026, 11, 3, 12);
  const times = Array.from({ length: 12 }, (_, i) => T0 + i * H);
  // Official covers hours 0–5 (two 3-h intervals); nothing after.
  const official = [
    { t: T0, endT: T0 + 3 * H, ft: 7000, source: 'official' },
    { t: T0 + 3 * H, endT: T0 + 6 * H, ft: 6500, source: 'official' },
  ];
  const derived = times.map((t) => ({ t, ft: 5000, bound: 'value', source: 'derived' }));

  it('uses official wherever it exists, even with a derived value at the same hour', () => {
    const m = mergeSnowLevels(official, derived, { times, wetAt: () => true });
    expect(m.slice(0, 6).every((p) => p.source === 'official')).toBe(true);
    expect(m[0].ft).toBe(7000);
    expect(m[4].ft).toBe(6500);
  });

  it('never returns two values for one hour (no official/derived peers)', () => {
    const m = mergeSnowLevels(official, derived, { times, wetAt: () => true });
    expect(m).toHaveLength(times.length);
    for (const p of m) expect(Object.keys(p)).not.toContain('officialFt');
  });

  it('falls back to derived only where official is missing and it is wet within ±3 h', () => {
    // Wet only at hour 11 → hours 8–11 are within 3 h; hours 6–7 are not.
    const wetAt = (t) => t === T0 + 11 * H;
    const m = mergeSnowLevels(official, derived, { times, wetAt });
    expect(m[6]).toMatchObject({ ft: null, source: 'derived', reason: 'no precipitation within ±3 h' });
    expect(m[7].ft).toBeNull();
    expect(m[8]).toMatchObject({ ft: 5000, source: 'derived' });
    expect(m[11].ft).toBe(5000);
  });

  it('says why when neither source has a value', () => {
    const m = mergeSnowLevels([], [], { times: [T0], wetAt: () => true });
    expect(m[0]).toMatchObject({ ft: null, source: null, reason: 'no official value; derived unavailable' });
  });

  it('on the recorded Tahoe data, official covers today so derived is never shown', () => {
    const off = officialSnowLevels(tahoeGrid.properties);
    const der = derivedSnowLevels(tahoeLevels, LEVELS_HPA);
    const now = Date.parse(manifest.recordedAt);
    const t = der.filter((d) => d.t >= now && d.t < now + 48 * H).map((d) => d.t);
    const m = mergeSnowLevels(off, der, { times: t, wetAt: () => true });
    expect(m.every((p) => p.source === 'official')).toBe(true);
  });
});
