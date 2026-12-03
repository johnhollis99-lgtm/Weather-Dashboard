import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  bestChain,
  nativeStepH,
  stepLabel,
  SUITE_MODELS,
  ensembleUrl,
  initsFromChips,
  levelsUrl,
  normalizeNowcast,
  normalizeSuite,
  nowcastUrl,
  runChips,
  staleAfterMin,
  suiteUrl,
} from './modelSuite.js';
import manifest from './__fixtures__/2026-12-03/manifest.json';
import meta from './__fixtures__/2026-12-03/meta.json';
import tahoeSuite from './__fixtures__/2026-12-03/south-lake-tahoe-suite.json';
import tahoeNowcast from './__fixtures__/2026-12-03/south-lake-tahoe-nowcast.json';
import oceansideSuite from './__fixtures__/2026-12-03/oceanside-suite.json';

const NOW = Date.parse(manifest.recordedAt);
const H = 3600_000;
const chips = runChips(meta, NOW);
const inits = initsFromChips(chips);
const byLabel = (s, label) => s.models.find((m) => m.model === label);
const allNull = (m, k) => m.hours.every((h) => h[k] == null);
const someVal = (m, k) => m.hours.some((h) => h[k] != null);

describe('URL builders (shared by the proxy)', () => {
  it('request every suite model, 8 days, SI wind, unixtime, and no key', () => {
    const u = suiteUrl(38.93994, -119.97719);
    expect(u).toContain(`models=${SUITE_MODELS.map((m) => m.id).join(',')}`);
    expect(u).toContain('forecast_days=8');
    expect(u).toContain('wind_speed_unit=ms');
    expect(u).toContain('timeformat=unixtime');
    expect(u).toContain('latitude=38.94&longitude=-119.977');
    for (const url of [u, nowcastUrl(1, 2), levelsUrl(1, 2), ensembleUrl(1, 2)]) expect(url).not.toMatch(/key/i);
  });

  it('asks the nowcast for exactly 18 h of native 15-min data', () => {
    const u = nowcastUrl(1, 2);
    expect(u).toContain('forecast_minutely_15=72');
    expect(u).toContain('models=ncep_rrfs_conus_15min,ncep_hrrr_conus_15min');
  });
});

describe('normalizeSuite — recorded South Lake Tahoe response', () => {
  const s = normalizeSuite(tahoeSuite, inits);

  it('has every model present, on one shared hourly axis, with inits attached', () => {
    expect(s.models.map((m) => m.model)).toEqual(['RRFS', 'HRRR', 'NBM', 'AIGFS', 'GFS']);
    for (const m of s.models) {
      expect(m.present).toBe(true);
      expect(m.hours).toHaveLength(tahoeSuite.hourly.time.length);
      expect(m.init).toMatch(/^2026-12-03T\d\d:00:00.000Z$/);
    }
    expect(s.elevationM).toBe(tahoeSuite.elevation);
    expect(s.utcOffsetSec).toBe(-8 * 3600);
  });

  it('nulls exactly the variables a model does not publish', () => {
    const nbm = byLabel(s, 'NBM');
    const ai = byLabel(s, 'AIGFS');
    expect(allNull(nbm, 'frzLvl')).toBe(true);
    expect(someVal(nbm, 'cape')).toBe(true);
    for (const k of ['cape', 'frzLvl', 'Td', 'gust']) expect(allNull(ai, k)).toBe(true);
    expect(someVal(ai, 'T')).toBe(true);
    for (const k of ['T', 'Td', 'precip', 'snow', 'gust', 'cape', 'frzLvl']) expect(someVal(byLabel(s, 'GFS'), k)).toBe(true);
  });

  it('sums rain + showers into `rain`', () => {
    const i = tahoeSuite.hourly.time.findIndex((_, k) => tahoeSuite.hourly.showers_gfs_global[k] != null);
    const raw = tahoeSuite.hourly.rain_gfs_global[i] + tahoeSuite.hourly.showers_gfs_global[i];
    expect(byLabel(s, 'GFS').hours[i].rain).toBeCloseTo(raw, 9);
  });

  it('carries SI units (the URL asks for m/s wind)', () => {
    expect(tahoeSuite.hourly_units.wind_speed_10m_gfs_global).toBe('m/s');
    expect(tahoeSuite.hourly_units.snowfall_gfs_global).toBe('cm');
  });

  it('ends each short-range model at its documented lead time', () => {
    const rrfs = byLabel(s, 'RRFS');
    const hrrr = byLabel(s, 'HRRR');
    expect(rrfs.endT - Date.parse(rrfs.init)).toBeLessThanOrEqual(84 * H);
    expect(hrrr.endT - Date.parse(hrrr.init)).toBeLessThanOrEqual(48 * H);
  });

  it('works for a coastal location too (Oceanside)', () => {
    const o = normalizeSuite(oceansideSuite, inits);
    expect(o.models.every((m) => m.present)).toBe(true);
    expect(o.elevationM).toBeLessThan(100);
  });

  it('marks a model absent instead of inventing all-null columns', () => {
    const clone = structuredClone(tahoeSuite);
    for (const k of Object.keys(clone.hourly)) if (k.endsWith('_gfs_global')) delete clone.hourly[k];
    const g = byLabel(normalizeSuite(clone, inits), 'GFS');
    expect(g.present).toBe(false);
    expect(g.endT).toBeNull();
  });

  it('rejects a response with no hourly block', () => {
    expect(() => normalizeSuite({})).toThrow(/no hourly/);
  });
});

describe('normalizeNowcast — recorded 15-min response', () => {
  const n = normalizeNowcast(tahoeNowcast, inits, NOW);

  it('clips to [now, now + 18 h) at 15-min spacing, starting in the current slot', () => {
    for (const m of n) {
      expect(m.present).toBe(true);
      expect(m.steps.length).toBeLessThanOrEqual(72);
      expect(m.steps[0].t).toBeLessThanOrEqual(NOW);
      expect(m.steps[0].t).toBeGreaterThan(NOW - 15 * 60_000);
      for (let i = 1; i < m.steps.length; i++) expect(m.steps[i].t - m.steps[i - 1].t).toBe(15 * 60_000);
    }
  });

  it('reports how far the native data really reaches', () => {
    for (const m of n) {
      expect(m.coverageH).toBeGreaterThan(10);
      expect(m.coverageH).toBeLessThanOrEqual(18);
    }
  });
});

describe('runChips — model-run freshness', () => {
  it('documents the stale thresholds as cycle + lag + 60 min grace', () => {
    const t = Object.fromEntries(ALL_MODELS.map((m) => [m.model ?? m.label, staleAfterMin(m)]));
    expect(t).toEqual({ RRFS: 990, HRRR: 240, NBM: 210, AIGFS: 780, GFS: 810, 'RRFS-15': 300, 'HRRR-15': 240 });
  });

  it('reads init times from the recorded meta.json and calls them fresh', () => {
    expect(chips).toHaveLength(ALL_MODELS.length);
    for (const c of chips) {
      expect(c.status).toBe('fresh');
      expect(c.ageMin).toBe(Math.round((NOW - Date.parse(c.initUTC)) / 60_000));
    }
    expect(chips.find((c) => c.model === 'RRFS').initUTC).toBe('2026-12-03T12:00:00.000Z');
  });

  it('turns stale one minute past the threshold, not at it', () => {
    const init = meta.ncep_hrrr_conus.last_run_initialisation_time * 1000;
    const hrrr = (now) => runChips(meta, now).find((c) => c.model === 'HRRR').status;
    expect(hrrr(init + 240 * 60_000)).toBe('fresh');
    expect(hrrr(init + 241 * 60_000)).toBe('stale');
  });

  it('reports missing for absent meta, an errored fetch, or data that has run out', () => {
    expect(runChips({}, NOW).every((c) => c.status === 'missing' && c.initUTC === null)).toBe(true);
    expect(runChips({ ncep_nbm_conus: { error: '502' } }, NOW).find((c) => c.model === 'NBM').status).toBe('missing');
    const ended = { ...meta, ncep_nbm_conus: { ...meta.ncep_nbm_conus, data_end_time: NOW / 1000 - 60 } };
    expect(runChips(ended, NOW).find((c) => c.model === 'NBM').status).toBe('missing');
  });
});

describe('nativeStepH — native output step by lead time (verified 2026-12-03)', () => {
  it('matches the documented table at each boundary', () => {
    expect(nativeStepH('ncep_rrfs_conus', 84)).toBe(1);
    expect(nativeStepH('ncep_rrfs_conus', 85)).toBeNull();
    expect(nativeStepH('ncep_hrrr_conus', 47)).toBe(1);
    expect(nativeStepH('ncep_nbm_conus', 36)).toBe(1);
    expect(nativeStepH('ncep_nbm_conus', 37)).toBe(3);
    expect(nativeStepH('ncep_nbm_conus', 193)).toBe(6);
    expect(nativeStepH('gfs_global', 120)).toBe(1);
    expect(nativeStepH('gfs_global', 121)).toBe(3);
    expect(nativeStepH('ncep_aigfs025', 0)).toBe(6);
    expect(nativeStepH('ncep_hrrr_conus_15min', 3)).toBe(0.25);
  });

  it('reports NBM QPF at 6 h past 36 h (the fixture shows 6-h runs of equal precip)', () => {
    expect(nativeStepH('ncep_nbm_conus', 40, { precip: true })).toBe(6);
    expect(nativeStepH('ncep_nbm_conus', 30, { precip: true })).toBe(1);
    expect(nativeStepH('gfs_global', 40, { precip: true })).toBe(1); // no precip override
  });

  it('agrees with the recorded data: AIGFS precip arrives in 6-hour runs of one value', () => {
    const P = tahoeSuite.hourly.precipitation_ncep_aigfs025;
    const runs = [];
    let s = 0;
    for (let i = 1; i <= P.length; i++) {
      if (i < P.length && P[i] === P[s]) continue;
      if (P[s]) runs.push(i - s);
      s = i;
    }
    expect(runs.length).toBeGreaterThan(0);
    expect(new Set(runs)).toEqual(new Set([6]));
  });

  it('labels a set of steps', () => {
    expect(stepLabel([1, 1])).toBe('1 h');
    expect(stepLabel([1, 6, 3])).toBe('1–6 h');
    expect(stepLabel([0.25])).toBe('15 min');
    expect(stepLabel([0.25, 1])).toBe('15 min–1 h');
    expect(stepLabel([null])).toBe('');
  });
});

describe('bestChain — freshest of HRRR / RRFS first', () => {
  it('orders by init and keeps NBM → GFS as the tail', () => {
    const m = (init) => ({ init, hours: [] });
    expect(bestChain({ ncep_hrrr_conus: m('2026-12-03T20:00Z'), ncep_rrfs_conus: m('2026-12-03T12:00Z') })).toEqual([
      'ncep_hrrr_conus', 'ncep_rrfs_conus', 'ncep_nbm_conus', 'gfs_global',
    ]);
    expect(bestChain({ ncep_hrrr_conus: m('2026-12-03T06:00Z'), ncep_rrfs_conus: m('2026-12-03T12:00Z') })[0]).toBe('ncep_rrfs_conus');
    expect(bestChain({ ncep_rrfs_conus: m('2026-12-03T12:00Z') })[0]).toBe('ncep_rrfs_conus');
  });
});
