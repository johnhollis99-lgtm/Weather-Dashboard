import { describe, expect, it } from 'vitest';
import {
  BUOY_MAX_AGE_H,
  EDGE_SOFT_DEG,
  EXPOSURE_POWER,
  ISLAND_K_FAR,
  ISLAND_K_NEAR,
  SPREAD_DEG,
  islandTransmission,
  pointExposure,
  GLASSY_MPH,
  MEAN_TO_SIG,
  angleDiff,
  beyondWindow,
  breakingRange,
  classifyWind,
  exposureFactor,
  inWindow,
  komarGaughan,
  nextTides,
  parseNdbc,
  parseTideEvents,
  pickBuoy,
} from './surf.js';
import { BUOY_IDS, OFFSHORE_POINTS, SURF_SPOTS, spotById } from './surfSpots.js';

const MPH = 1 / 2.236936; // 1 mph in m/s

describe('surf spot registry', () => {
  it('unique ids, the five requested spots, sane geometry, sources present', () => {
    const ids = SURF_SPOTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['oceanside', 'carlsbad', 'malibu', 'santa-monica', 'ventura']);
    for (const s of SURF_SPOTS) {
      expect(inWindow(s.beachAzimuth, s.swellWindow)).toBe(true); // facing direction is inside its own window
      expect(s.buoys.length).toBeGreaterThan(0);
      expect(s.tideStation.id).toMatch(/^94\d{5}$/);
      expect(s.shadowNotes).toBeTruthy();
    }
    expect(BUOY_IDS).toContain('46025');
    expect(spotById('ventura').buoys).toEqual(['46053', '46025']);
  });
});

describe('Komar–Gaughan breaking height', () => {
  it('Hb = 0.39·g^0.2·(T·H0²)^0.4', () => {
    // H0 = 1 m, T = 10 s → 0.39 × 9.81^0.2 × 10^0.4 = 1.5468 m
    expect(komarGaughan(1, 10)).toBeCloseTo(0.39 * 9.81 ** 0.2 * 10 ** 0.4, 6);
    expect(komarGaughan(1, 10)).toBeCloseTo(1.5468, 3);
    // Hb ∝ H0^0.8 and ∝ T^0.4
    expect(komarGaughan(2, 10) / komarGaughan(1, 10)).toBeCloseTo(2 ** 0.8, 6);
    expect(komarGaughan(1, 16) / komarGaughan(1, 8)).toBeCloseTo(2 ** 0.4, 6);
    expect(komarGaughan(0, 10)).toBe(0);
    expect(komarGaughan(1, null)).toBe(0);
  });
});

describe('exposure factor', () => {
  const spot = { beachAzimuth: 230, swellWindow: [170, 290] };
  it('point exposure: √cos refraction falloff inside the land window; edges fade over EDGE_SOFT_DEG', () => {
    expect(EXPOSURE_POWER).toBe(0.5);
    expect(pointExposure(230, spot)).toBeCloseTo(1);
    expect(pointExposure(170, spot)).toBeCloseTo(Math.sqrt(0.5)); // 60° off, window edge (inclusive)
    expect(pointExposure(290, spot)).toBeCloseTo(Math.sqrt(0.5));
    // 15° past the 290° edge: half the land transmission, × √cos 75°
    expect(pointExposure(305, spot)).toBeCloseTo(0.5 * Math.cos((75 * Math.PI) / 180) ** 0.5, 6);
    expect(pointExposure(290 + EDGE_SOFT_DEG, spot)).toBe(0);
    expect(beyondWindow(300, spot.swellWindow)).toBe(10);
    expect(beyondWindow(160, spot.swellWindow)).toBe(10);
    expect(beyondWindow(230, spot.swellWindow)).toBe(0);
    expect(pointExposure(50, spot)).toBe(0); // travelling away from the beach
    expect(pointExposure(null, spot)).toBe(0);
  });
  it('islands: near arcs block more than far ones; overlaps take the minimum, never the product', () => {
    const s = { ...spot, shadows: [{ by: 'near', from: 240, to: 250, mi: 40 }, { by: 'far', from: 245, to: 260, mi: 120 }] };
    expect(islandTransmission(242, s)).toBe(ISLAND_K_NEAR);
    expect(islandTransmission(255, s)).toBe(ISLAND_K_FAR);
    expect(islandTransmission(247, s)).toBe(ISLAND_K_NEAR); // both arcs: min, not 0.3 × 0.6
    expect(islandTransmission(230, s)).toBe(1);
    expect(pointExposure(255, s)).toBeCloseTo(Math.cos((25 * Math.PI) / 180) ** 0.5 * ISLAND_K_FAR, 6);
  });
  it('spread: exposureFactor averages ±SPREAD_DEG, so window edges are soft, not cliffs', () => {
    expect(exposureFactor(230, spot)).toBeGreaterThan(0.95);
    expect(exposureFactor(230, spot)).toBeLessThan(1);
    const inside = exposureFactor(285, spot);
    const edge = exposureFactor(290, spot);
    const outside = exposureFactor(295, spot);
    expect(inside).toBeGreaterThan(edge);
    expect(edge).toBeGreaterThan(outside);
    expect(outside).toBeGreaterThan(0); // part of the spread is still inside
    expect(exposureFactor(290 + EDGE_SOFT_DEG + SPREAD_DEG + 1, spot)).toBe(0);
    expect(exposureFactor(null, spot)).toBe(0);
  });
  it('handles windows that wrap through north', () => {
    expect(inWindow(350, [300, 20])).toBe(true);
    expect(inWindow(10, [300, 20])).toBe(true);
    expect(inWindow(200, [300, 20])).toBe(false);
    expect(angleDiff(350, 10)).toBe(20);
    expect(angleDiff(10, 350)).toBe(20);
  });
  it('breaking range: low is the mean wave (0.64·Hs), set by the biggest component after exposure', () => {
    const r = breakingRange(
      [
        { heightM: 1, periodS: 10, dirFrom: 230 },
        { heightM: 3, periodS: 14, dirFrom: 50 }, // travelling away from the beach
      ],
      spot,
    );
    expect(r.parts[1].exposure).toBe(0);
    expect(r.governing.dirFrom).toBe(230);
    expect(r.highFt).toBeCloseTo(1.5468 * 3.28084 * exposureFactor(230, spot), 2);
    expect(r.lowFt / r.highFt).toBeCloseTo(MEAN_TO_SIG ** 0.8, 6);
    expect(breakingRange([], spot).highFt).toBeNull();
  });
});

// The 2026-12-03 calibration case: a W swell (offshore 1.6 m · 10 s from 282°,
// both NWS offices "west swell from 280 degrees"). Santa Monica Bay sits behind
// Point Dume and the northern Channel Islands; Oceanside sees W swell through
// the Catalina–San Clemente gap. The derived ordering must match.
describe('Channel Islands shadow — registry geometry', () => {
  const W = [{ heightM: 1.58, periodS: 9.95, dirFrom: 282 }];
  const hi = (id) => breakingRange(W, spotById(id)).highFt;
  it('on W swell, North County San Diego is bigger than Santa Monica, Malibu stays flat', () => {
    expect(hi('oceanside')).toBeGreaterThan(hi('santa-monica'));
    expect(hi('carlsbad')).toBeGreaterThan(hi('santa-monica'));
    expect(hi('malibu')).toBe(0);
  });
  it('the shadow is applied once: Santa Monica exposure ≈ the in-bay / outer buoy ratio that day', () => {
    // 46221 (Santa Monica Bay) 1.2 m vs 46219 (San Nicolas, outer) 2.6 m → 0.46
    const e = exposureFactor(282, spotById('santa-monica'));
    expect(e).toBeGreaterThan(0.3);
    expect(e).toBeLessThan(0.55);
  });
  it('on SW swell (210°) Santa Monica and Malibu open up', () => {
    const sw = [{ heightM: 1.2, periodS: 15, dirFrom: 210 }];
    expect(breakingRange(sw, spotById('santa-monica')).highFt).toBeGreaterThan(3);
    expect(breakingRange(sw, spotById('malibu')).highFt).toBeGreaterThan(3);
  });
  it('every shadow arc lies inside its spot window; every spot reads unshadowed offshore swell', () => {
    for (const s of SURF_SPOTS) {
      for (const a of s.shadows) {
        expect(inWindow(a.from, s.swellWindow) || inWindow(a.to, s.swellWindow), `${s.id} ${a.by}`).toBe(true);
        expect(a.mi).toBeGreaterThan(0);
      }
      expect(OFFSHORE_POINTS[s.offshore], s.id).toBeTruthy();
      expect(s.srf.zone).toMatch(/^CAZ\d{3}$/);
    }
  });
});

describe('wind vs beach', () => {
  const az = 230; // offshore wind comes FROM 50°
  it('classifies at the 45°/135° boundaries (inclusive)', () => {
    const s = 10 * MPH;
    expect(classifyWind(50, s, az)).toBe('offshore');
    expect(classifyWind(95, s, az)).toBe('offshore'); // exactly 45°
    expect(classifyWind(95.1, s, az)).toBe('cross');
    expect(classifyWind(5, s, az)).toBe('offshore'); // −45°
    expect(classifyWind(185, s, az)).toBe('onshore'); // exactly 135°
    expect(classifyWind(184.9, s, az)).toBe('cross');
    expect(classifyWind(230, s, az)).toBe('onshore');
    expect(classifyWind(275, s, az)).toBe('onshore'); // 135° the other side
  });
  it('is glassy under 5 mph from any direction; at/above 5 mph it is classified', () => {
    expect(GLASSY_MPH).toBe(5);
    expect(classifyWind(230, 4.99 * MPH, az)).toBe('glassy');
    expect(classifyWind(230, 5.01 * MPH, az)).toBe('onshore');
    expect(classifyWind(50, 5.01 * MPH, az)).toBe('offshore');
    expect(classifyWind(null, 1 * MPH, az)).toBe('glassy');
    expect(classifyWind(230, null, az)).toBeNull();
  });
});

describe('buoys', () => {
  const text = [
    '#YY  MM DD hh mm WDIR WSPD GST  WVHT   DPD   APD MWD   PRES  ATMP  WTMP  DEWP  VIS PTDY  TIDE',
    '#yr  mo dy hr mn degT m/s  m/s     m   sec   sec degT   hPa  degC  degC  degC  nmi  hPa    ft',
    '2026 12 03 23 10 290  6.0  8.0    MM    MM    MM  MM 1014.3  19.6  22.1  13.6   MM -0.6    MM',
    '2026 12 03 22 40  MM   MM   MM   1.2    13   5.6 225     MM    MM  22.0    MM   MM   MM    MM',
  ].join('\n');
  const NOW = Date.UTC(2026, 11, 3, 23, 30);
  it('parses by header name, newest first, MM → null', () => {
    const rows = parseNdbc(text);
    expect(rows[0].t).toBe(Date.UTC(2026, 11, 3, 23, 10));
    expect(rows[0].wvhtM).toBeNull();
    expect(rows[1]).toMatchObject({ wvhtM: 1.2, dpdS: 13, mwdDeg: 225, wtmpC: 22 });
  });
  it('picks the first preferred buoy with a fresh wave reading, saying why others were skipped', () => {
    const rows = parseNdbc(text);
    const missing = parseNdbc(text.split('\n').slice(0, 3).join('\n'));
    const r = pickBuoy({ A: missing, B: rows }, ['A', 'B'], NOW);
    expect(r.buoyId).toBe('B');
    expect(r.wvhtM).toBe(1.2);
    expect(r.wtmpC).toBe(22.1); // newest valid water temp
    expect(r.skipped[0]).toMatchObject({ buoyId: 'A', reason: expect.stringMatching(/MM/) });
    const late = pickBuoy({ B: rows }, ['B'], NOW + (BUOY_MAX_AGE_H + 1) * 3600_000);
    expect(late.buoyId).toBeNull();
  });
});

describe('tides', () => {
  it('next high and low after now, from GMT CO-OPS times', () => {
    const ev = parseTideEvents({ predictions: [
      { t: '2026-12-03 13:10', v: '1.59', type: 'H' },
      { t: '2026-12-03 19:55', v: '0.27', type: 'L' },
      { t: '2026-12-04 01:44', v: '1.07', type: 'H' },
    ] });
    const n = nextTides(ev, Date.UTC(2026, 11, 3, 14));
    expect(n.low.t).toBe(Date.UTC(2026, 11, 3, 19, 55));
    expect(n.high.t).toBe(Date.UTC(2026, 11, 4, 1, 44));
    expect(() => parseTideEvents({ error: { message: 'No Predictions data was found.' } })).toThrow(/No Predictions/);
  });
});
