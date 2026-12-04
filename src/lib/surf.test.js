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

// ---------------------------------------------------------------------------
// Card hierarchy: peak period, calibration, trend, exposure note
// ---------------------------------------------------------------------------
import {
  CALIB_FLOOR_FT,
  CALIB_MAX,
  CALIB_MIN,
  CALIB_RAW_MAX,
  CALIB_RAW_MIN,
  REGIME_DEG,
  breakSeries,
  classifyChange,
  meanDir,
  calibrationFactor,
  classifyTrend,
  exposureArc,
  exposureNote,
  marineUrl,
  normalizeMarine,
  quantile,
  surfOutlook,
} from './surf.js';

const HR = 3600_000;
const T0 = Date.UTC(2026, 11, 4, 0); // Thu 4 PM PST
// dir: primary-swell FROM direction per hour (number, or fn of the hour index); default a steady W swell.
const ser = (mids, dir = 290) => mids.map((m, i) => ({ t: T0 + i * HR, lowFt: m * 0.85, highFt: m * 1.15, midFt: m, dirFrom: typeof dir === 'function' ? dir(i) : dir }));

describe('marine request + normalizer (peak period)', () => {
  it('asks both models for the peak-period field', () => {
    const u = marineUrl();
    expect(u).toContain('swell_wave_peak_period');
    expect(u).toContain('models=meteofrance_wave,dwd_gwam');
    expect(u).toContain('forecast_days=5');
  });
  const loc = (gwamPeak) => ({
    latitude: 33.04,
    longitude: -120.54,
    utc_offset_seconds: -28800,
    hourly: {
      time: [T0 / 1000],
      swell_wave_height_dwd_gwam: [2.0],
      swell_wave_period_dwd_gwam: [11.1],
      swell_wave_peak_period_dwd_gwam: [gwamPeak],
      swell_wave_direction_dwd_gwam: [294],
      swell_wave_height_meteofrance_wave: [1.64],
      swell_wave_period_meteofrance_wave: [9.85],
      swell_wave_direction_meteofrance_wave: [284],
      secondary_swell_wave_height_meteofrance_wave: [0.88],
      secondary_swell_wave_period_meteofrance_wave: [11.7],
      secondary_swell_wave_direction_meteofrance_wave: [317],
      sea_surface_temperature_meteofrance_wave: [18.6],
    },
  });
  it('primary = GWAM swell with its PEAK period; secondary = MFWAM, mean period, flagged', () => {
    const h = normalizeMarine(loc(12.2)).hours[0];
    expect(h.primary).toEqual({ heightM: 2.0, periodS: 12.2, periodKind: 'peak', meanPeriodS: 11.1, dirFrom: 294, model: 'dwd_gwam' });
    expect(h.secondary).toMatchObject({ heightM: 0.88, periodS: 11.7, periodKind: 'mean', model: 'meteofrance_wave' });
    expect(h.sstC).toBe(18.6);
  });
  it('GWAM missing → MFWAM primary stands in, flagged mean', () => {
    const h = normalizeMarine(loc(null)).hours[0];
    expect(h.primary).toMatchObject({ heightM: 1.64, periodS: 9.85, periodKind: 'mean', dirFrom: 284, model: 'meteofrance_wave' });
  });
});

describe('calibration factor = official midpoint ÷ derived midpoint', () => {
  it('plain ratio inside the band, edges inclusive', () => {
    expect(calibrationFactor(4, 2)).toEqual({ ok: true, raw: 2, factor: 2, clipped: false });
    expect(calibrationFactor(3, 4)).toEqual({ ok: true, raw: 0.75, factor: 0.75, clipped: false });
    expect(calibrationFactor(1, 2)).toMatchObject({ ok: true, raw: 0.5 });
  });
  it(`raw factor outside ${CALIB_RAW_MIN}–${CALIB_RAW_MAX} → no calibration (out-of-range), raw kept for the tooltip`, () => {
    expect(calibrationFactor(4.02, 2)).toEqual({ ok: false, reason: 'out-of-range', raw: 2.01 });
    expect(calibrationFactor(5.5, 1)).toEqual({ ok: false, reason: 'out-of-range', raw: 5.5 });
    expect(calibrationFactor(0.98, 2)).toEqual({ ok: false, reason: 'out-of-range', raw: 0.49 });
    expect(calibrationFactor(0, 2)).toMatchObject({ ok: false, reason: 'out-of-range' }); // NWS "flat" vs a derived surf
  });
  it(`the ${CALIB_MIN}–${CALIB_MAX} clip is a safety net that never binds inside the raw band`, () => {
    expect(CALIB_MIN).toBeLessThanOrEqual(CALIB_RAW_MIN);
    expect(CALIB_MAX).toBeGreaterThanOrEqual(CALIB_RAW_MAX);
    for (let n = CALIB_RAW_MIN * 20; n <= CALIB_RAW_MAX * 20; n++) {
      const raw = n / 20;
      const k = calibrationFactor(raw * 2, 2);
      expect(k.ok).toBe(true);
      expect(k.clipped).toBe(false);
      expect(k.factor).toBe(k.raw);
    }
  });
  it(`no calibration when the derived midpoint is under ${CALIB_FLOOR_FT} ft`, () => {
    expect(calibrationFactor(4, 0.49)).toEqual({ ok: false, reason: 'below-floor' });
    expect(calibrationFactor(4, 0).ok).toBe(false);
    expect(calibrationFactor(1, CALIB_FLOOR_FT).ok).toBe(true); // the floor itself calibrates
    expect(calibrationFactor(NaN, 2)).toEqual({ ok: false, reason: 'no-data' });
  });
});

describe('direction + change helpers', () => {
  it('meanDir is circular (wraps through north); null when empty', () => {
    expect(meanDir([350, 10])).toBeCloseTo(0, 6);
    expect(meanDir([280, 300, null])).toBeCloseTo(290, 6);
    expect(meanDir([])).toBeNull();
  });
  it('classifyChange uses the same ratio + absolute thresholds as the trend', () => {
    expect(classifyChange(2, 4)).toBe('building');
    expect(classifyChange(4, 2)).toBe('fading');
    expect(classifyChange(2, 2.3)).toBe('steady');
    expect(classifyChange(null, 2)).toBeNull();
  });
});

describe('trend from the derived series', () => {
  it('building / fading / steady compare the next 12 h with the same 12 h a day later', () => {
    expect(classifyTrend(ser([...Array(24).fill(2), ...Array(48).fill(4)]), T0)).toBe('building');
    expect(classifyTrend(ser([...Array(24).fill(4), ...Array(48).fill(2)]), T0)).toBe('fading');
    expect(classifyTrend(ser(Array(72).fill(3)), T0)).toBe('steady');
    expect(classifyTrend(ser([...Array(24).fill(3), ...Array(48).fill(3.5)]), T0)).toBe('steady'); // +17 % is not building
  });
  it('small absolute changes are steady even when the ratio is big', () => {
    expect(classifyTrend(ser([...Array(24).fill(0.5), ...Array(48).fill(0.9)]), T0)).toBe('steady');
  });
  it('flat when the whole 72 h stays under the flat threshold; null with no data', () => {
    expect(classifyTrend(ser(Array(72).fill(0.2)), T0)).toBe('flat');
    expect(classifyTrend([], T0)).toBeNull();
  });
});

describe('surfOutlook — NWS official anchors, derived calibrated past the horizon', () => {
  const periods = [
    { name: 'Today', height: { lo: 2, hi: 4, setsFt: null, trend: { verb: 'building', lo: 4, hi: 7 } }, window: { start: T0 - 4 * HR, end: T0 + 32 * HR } },
    { name: 'Saturday', height: { lo: 4, hi: 6, setsFt: null, trend: null }, window: { start: T0 + 32 * HR, end: T0 + 56 * HR } },
    { name: 'Extended', height: null, window: null },
  ];
  const PST = -8 * 3600;
  // T0 = Thu 16:00 PST, so the horizon (T0 + 56 h) is Sun 00:00 PST: Sun = hours 56–79, Mon = 80–103, Tue = 104–119.
  const out = (mids, dir) => surfOutlook({ series: ser(mids, dir), periods, now: T0, utcOffsetSec: PST });

  it('current period, horizon, calibration against the LATEST overlapping period, calibrated days past it', () => {
    const o = out(Array(120).fill(2.5));
    expect(o.current.name).toBe('Today');
    expect(o.horizon).toBe(T0 + 56 * HR);
    expect(o.calib).toMatchObject({ ok: true, factor: 2, clipped: false, officialMidFt: 5, derivedMidFt: 2.5 });
    expect(o.calib.period.name).toBe('Saturday');
    expect(o.calib.dirFrom).toBeCloseTo(290, 6);
    expect(o.beyond.map((d) => d.dayStart)).toEqual([T0 + 56 * HR, T0 + 80 * HR, T0 + 104 * HR]);
    for (const d of o.beyond) {
      expect(d).toMatchObject({ calibrated: true, reason: null, trend: 'steady' });
      expect(d.highFt).toBeCloseTo(2.5 * 1.15 * 2);
      expect(d.rawHighFt).toBeCloseTo(2.5 * 1.15);
    }
  });

  it('RAW factor out of range → every day past the horizon has no ft number, keeps its trend', () => {
    const mids = Array(120).fill(1); // Saturday official mid 5 ÷ derived 1 = raw 5
    for (let i = 80; i < 120; i++) mids[i] = 3;
    const o = out(mids);
    expect(o.calib).toMatchObject({ ok: false, reason: 'out-of-range', raw: 5 });
    expect(o.beyond.every((d) => d.calibrated === false && d.reason === 'out-of-range' && d.lowFt === null && d.highFt === null)).toBe(true);
    expect(o.beyond.map((d) => d.trend)).toEqual(['steady', 'building', 'steady']);
    expect(out(Array(120).fill(12)).calib).toMatchObject({ ok: false, reason: 'out-of-range' }); // raw 0.42, too low
  });

  it(`swell regime: a day whose primary swell is > ${REGIME_DEG}° from the calibration period's is not calibrated`, () => {
    // W swell (290°) through the SRF periods; Sun veers 25° (same regime), Mon turns S (200°).
    const o = out(Array(120).fill(2.5), (i) => (i < 56 ? 290 : i < 80 ? 315 : 200));
    expect(o.calib.ok).toBe(true);
    const [sun, mon] = o.beyond;
    expect(sun).toMatchObject({ calibrated: true, reason: null });
    expect(sun.dirFrom).toBeCloseTo(315, 6);
    expect(sun.highFt).toBeCloseTo(2.5 * 1.15 * 2);
    expect(mon).toMatchObject({ calibrated: false, reason: 'regime', lowFt: null, highFt: null, trend: 'steady' });
    expect(mon.dirFrom).toBeCloseTo(200, 6);
  });

  it('regime: exactly 30° still calibrates; across north it is measured the short way', () => {
    expect(out(Array(120).fill(2.5), (i) => (i < 56 ? 290 : 320)).beyond[0].calibrated).toBe(true);
    expect(out(Array(120).fill(2.5), (i) => (i < 56 ? 350 : 15)).beyond[0].calibrated).toBe(true); // 25° through north
    expect(out(Array(120).fill(2.5), (i) => (i < 56 ? 290 : null)).beyond[0]).toMatchObject({ calibrated: false, reason: 'regime' });
  });

  it('a 3-hour spike (a swept partition direction) does not drive the calibration', () => {
    const mids = Array(120).fill(3);
    for (const i of [40, 41, 42]) mids[i] = 9; // inside Saturday (32–56 h)
    const o = out(mids);
    expect(o.calib.derivedMidFt).toBe(3);
    expect(o.calib.factor).toBeCloseTo(5 / 3);
  });
  it('a building period is compared at its peak (the trend target)', () => {
    const o = surfOutlook({ series: ser(Array(40).fill(2)), periods: periods.slice(0, 1), now: T0, utcOffsetSec: PST });
    expect(o.calib.officialMidFt).toBe(5.5); // 4 to 7
  });
  it('derived barely sees surf → below-floor, no ft past the horizon', () => {
    const o = out(Array(120).fill(0.1));
    expect(o.calib).toMatchObject({ ok: false, reason: 'below-floor' });
    expect(o.beyond.every((d) => d.calibrated === false && d.reason === 'below-floor' && d.highFt === null)).toBe(true);
  });
  it('no numbered period → no horizon, nothing past it', () => {
    const o = surfOutlook({ series: ser(Array(72).fill(2)), periods: [periods[2]], now: T0, utcOffsetSec: 0 });
    expect(o).toMatchObject({ current: null, horizon: null, beyond: [] });
    expect(o.calib.ok).toBe(false);
  });
});

describe('quantile', () => {
  it('interpolates; ignores non-finite; null when empty', () => {
    expect(quantile([1, 2, 3, 4, 5], 0.75)).toBe(4);
    expect(quantile([0, 10], 0.75)).toBe(7.5);
    expect(quantile([3, NaN, null], 0.5)).toBe(3);
    expect(quantile([], 0.75)).toBeNull();
  });
});

describe('exposure note — generated from the registry geometry', () => {
  it('Ventura: a swell inside the registry wrap arc is never called blocked', () => {
    const v = spotById('ventura');
    expect(v.wraps).toBeTruthy();
    expect(exposureNote(v, 294)).toMatch(/NW swell wraps the point — the model undersells it.$/);
    expect(exposureNote(v, 330)).toMatch(/swell mostly blocked.$/); // outside the wrap arc
  });
  it('Malibu: needs S–SW; a W or NW swell is mostly blocked', () => {
    const m = spotById('malibu');
    expect(exposureNote(m, 280)).toBe('Needs S–SW swell; W swell mostly blocked.');
    expect(exposureNote(m, 294)).toBe('Needs S–SW swell; NW swell mostly blocked.');
    expect(exposureNote(m, null)).toBe('Needs S–SW swell.');
  });
  it('every spot’s best arc contains its best direction and sits inside or near its land window', () => {
    for (const s of SURF_SPOTS) {
      const a = exposureArc(s);
      expect(inWindow(a.best, [a.from, a.to]), s.id).toBe(true);
      expect(beyondWindow(a.best, s.swellWindow), s.id).toBe(0);
    }
  });
  it('an open swell direction is not called blocked', () => {
    expect(exposureNote(spotById('oceanside'), 225)).toMatch(/too small to break here/);
  });
});

describe('breakSeries', () => {
  it('low/high/mid per hour; no swell → zeros', () => {
    const s = breakSeries([{ t: T0, primary: { heightM: 2, periodS: 12, dirFrom: 230 }, secondary: {} }, { t: T0 + HR, primary: {}, secondary: {} }], spotById('oceanside'));
    expect(s[0].highFt).toBeGreaterThan(s[0].lowFt);
    expect(s[0].midFt).toBeCloseTo((s[0].lowFt + s[0].highFt) / 2);
    expect(s[0].dirFrom).toBe(230);
    expect(s[1]).toEqual({ t: T0 + HR, lowFt: 0, highFt: 0, midFt: 0, dirFrom: null });
  });
});
