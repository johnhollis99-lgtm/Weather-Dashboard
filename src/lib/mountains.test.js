import { describe, expect, it } from 'vitest';
import {
  BARE_DEPTH_CM,
  OBS_WEAK_MI,
  SNOW_TRACE_CM,
  gustPeak,
  isOffSeason,
  parseAwdb,
  parseCdec,
  rainAtBase,
  resortCard,
  snowTotals,
  stationFor,
} from './mountains.js';
import { resortById } from './resorts.js';

const H = 3600_000;
const NOW = Date.UTC(2026, 11, 4, 0, 0); // 2026-12-03 16:00 PST
const pick = (h, model = 'HRRR') => ({ pick: { model, id: 'x', h } });

describe('off-season state', () => {
  it('needs BOTH a bare ground and no model snow in 72 h', () => {
    expect(isOffSeason({ obsDepthCm: 0, next72MaxCm: 0 })).toBe(true);
    expect(isOffSeason({ obsDepthCm: 0, next72MaxCm: SNOW_TRACE_CM })).toBe(false); // a model snows
    expect(isOffSeason({ obsDepthCm: BARE_DEPTH_CM, next72MaxCm: 0 })).toBe(false); // snow on the ground
    expect(isOffSeason({ obsDepthCm: 30, next72MaxCm: 0 })).toBe(false);
  });
  it('prefers the observation, falls back to model depth, and never treats unknown depth as zero', () => {
    expect(isOffSeason({ obsDepthCm: 20, modelDepthCm: 0, next72MaxCm: 0 })).toBe(false);
    expect(isOffSeason({ modelDepthCm: 0, next72MaxCm: 0 })).toBe(true);
    expect(isOffSeason({ next72MaxCm: 0 })).toBe(false);
    expect(isOffSeason({ obsDepthCm: 0, next72MaxCm: null })).toBe(false);
  });
  it('a resort card with bare ground and dry models comes out off-season', () => {
    const dry = (elev) => ({
      utcOffsetSec: -28800,
      models: ['ncep_hrrr_conus', 'ncep_rrfs_conus', 'ncep_nbm_conus', 'gfs_global'].map((id) => ({
        model: id,
        id,
        init: new Date(NOW - 2 * H).toISOString(),
        hours: Array.from({ length: 100 }, (_, i) => ({ t: NOW - 24 * H + i * H, precip: 0, rain: 0, snow: 0, T: 10, gust: 5, wdir: 200, depthM: 0 })),
      })),
      elevationM: elev,
    });
    const c = resortCard({ resort: resortById('heavenly'), base: dry(2000), summit: dry(3000), obs: { kind: 'depth', cm: 0, change24Cm: 0, asOf: NOW }, now: NOW });
    expect(c.offSeason).toBe(true);
    const c2 = resortCard({ resort: resortById('heavenly'), base: dry(2000), summit: dry(3000), obs: { kind: 'depth', cm: 40, asOf: NOW }, now: NOW });
    expect(c2.offSeason).toBe(false);
  });
});

describe('snowTotals', () => {
  it('ranges only over models that cover the whole window', () => {
    const point = {
      models: [
        { model: 'RRFS', hours: [0, 1, 2].map((i) => ({ t: NOW + i * H, snow: 1 })) },
        { model: 'HRRR', hours: [0, 1, 2].map((i) => ({ t: NOW + i * H, snow: i < 2 ? 5 : null })) }, // runs out
        { model: 'GFS', hours: [0, 1, 2].map((i) => ({ t: NOW + i * H, snow: 0.5 })) },
      ],
    };
    const best = [0, 1, 2].map((i) => ({ t: NOW + i * H, ...pick({ snow: 1 }, 'RRFS') }));
    const s = snowTotals(point, best, NOW, NOW + 3 * H);
    expect(s.minCm).toBe(1.5);
    expect(s.maxCm).toBe(3);
    expect(s.byModel.map((m) => m.model)).toEqual(['RRFS', 'GFS']);
    expect(s.bestCm).toBe(3);
  });
});

describe('gustPeak', () => {
  it('rates the displayed whole mph — 34.9 shows as 35 and is MOD, not LOW', () => {
    const best = [{ t: NOW, ...pick({ gust: 34.9 / 2.236936, wdir: 225 }) }];
    const g = gustPeak(best, NOW, NOW + H);
    expect(g.mph).toBe(35);
    expect(g.risk).toBe('mod');
    expect(gustPeak([], NOW, NOW + H)).toBeNull();
  });
});

describe('rainAtBase', () => {
  const wet = (i, mm) => ({ t: NOW + i * H, ...pick({ precip: mm }) });
  it('flags wet hours with the snow level above the base', () => {
    const r = rainAtBase([wet(0, 1), wet(1, 1)], [{ t: NOW, ft: 6000 }, { t: NOW + H, ft: 8000 }], 7000, NOW, NOW + 2 * H);
    expect(r).toMatchObject({ flag: true, firstT: NOW + H, hours: 1, maxSnowLevelFt: 8000 });
  });
  it('does not flag when dry, and says it cannot judge without snow levels', () => {
    expect(rainAtBase([wet(0, 0)], [{ t: NOW, ft: 9000 }], 7000, NOW, NOW + H).flag).toBe(false);
    expect(rainAtBase([wet(0, 2)], [], 7000, NOW, NOW + H).flag).toBeNull();
    expect(rainAtBase([wet(0, 2)], [{ t: NOW, ft: 7000 }], 7000, NOW, NOW + H).flag).toBe(false); // at, not above
  });
});

describe('observations', () => {
  it('AWDB: latest depth, 24 h change, PST timestamps, inches → cm', () => {
    const vals = [{ date: '2026-12-02 15:00', value: 12 }, { date: '2026-12-03 15:00', value: 14 }];
    const o = parseAwdb([{ stationTriplet: '518:CA:SNTL', data: [{ stationElement: { elementCode: 'SNWD' }, values: vals }] }], NOW)['518:CA:SNTL'];
    expect(o.kind).toBe('depth');
    expect(o.cm).toBeCloseTo(14 * 2.54);
    expect(o.change24Cm).toBeCloseTo(2 * 2.54);
    expect(o.asOf).toBe(Date.UTC(2026, 11, 3, 23, 0)); // 15:00 PST
  });
  it('CDEC: invalid depth (−9999, negative) falls back to SWE, labelled', () => {
    const rows = [
      { SENSOR_NUM: 18, date: '2026-12-3 14:00', value: -9999 },
      { SENSOR_NUM: 18, date: '2026-12-3 15:00', value: -184 },
      { SENSOR_NUM: 3, date: '2026-12-2 15:00', value: 5.28 },
      { SENSOR_NUM: 3, date: '2026-12-3 15:00', value: 5.4 },
    ];
    const o = parseCdec(rows, NOW);
    expect(o.kind).toBe('swe');
    expect(o.cm).toBeCloseTo(5.4 * 2.54);
    expect(o.note).toMatch(/snow water equivalent/);
  });
  it('a stale reading is not current', () => {
    const o = parseCdec([{ SENSOR_NUM: 18, date: '2026-11-25 10:00', value: 30 }], NOW);
    expect(o.kind).toBeNull();
  });
  it('stations beyond 3 mi are weak; model-only resorts have none', () => {
    expect(OBS_WEAK_MI).toBe(3);
    expect(stationFor(resortById('heavenly')).weak).toBe(false);
    expect(stationFor(resortById('northstar')).weak).toBe(true);
    expect(stationFor(resortById('mountain-high'))).toBeNull();
  });
});
