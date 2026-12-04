import { describe, expect, it } from 'vitest';
import {
  ELEVATION_SOURCES,
  GRID_DELTA_AMBER_FT,
  REGIONS,
  RESORTS,
  RESORT_POINTS,
  WIND_HOLD_MPH,
  gridFlag,
  resortById,
  windHoldRisk,
} from './resorts.js';
import { OBS_STATIONS } from './obsStations.js';
import { PASSES } from './passes.js';
import { resortsUrl, resortLevelsUrl } from './mountains.js';

describe('resort registry', () => {
  it('has unique ids and the nine requested resorts', () => {
    const ids = RESORTS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['heavenly', 'kirkwood', 'palisades', 'sierra-at-tahoe', 'northstar', 'mt-rose', 'mammoth', 'big-bear', 'mountain-high']);
  });

  it.each(RESORTS.map((r) => [r.id, r]))('%s: base and summit carry position, elevation and source', (_id, r) => {
    for (const which of ['base', 'summit']) {
      const p = r[which];
      expect(Number.isInteger(p.elevationFt)).toBe(true);
      expect(p.elevationFt).toBeGreaterThan(5000);
      expect(p.elevationFt).toBeLessThan(12000);
      expect(ELEVATION_SOURCES).toContain(p.elevationSource);
      expect(Math.abs(p.lat)).toBeGreaterThan(30);
      expect(p.lon).toBeLessThan(-110);
      expect(p.site).toBeTruthy();
      // Δ is (point − grid cell), stored, and must agree with its own inputs.
      expect(p.gridDeltaFt).toBe(p.elevationFt - p.grid.elevationFt);
    }
    expect(r.summit.elevationFt).toBeGreaterThan(r.base.elevationFt);
    expect(REGIONS).toContain(r.region);
    expect(r.snowReportUrl).toMatch(/^https:\/\//);
    expect(r.liftStatusUrl).toMatch(/^https:\/\//);
  });

  it('every obs station id resolves; null means model-only (Mountain High)', () => {
    for (const r of RESORTS) if (r.obsStationId) expect(OBS_STATIONS[r.obsStationId]).toBeTruthy();
    expect(resortById('mountain-high').obsStationId).toBeNull();
  });

  it('Big Bear is ONE card spanning Snow Summit + Bear Mountain', () => {
    expect(RESORTS.filter((r) => /big bear/i.test(r.name))).toHaveLength(1);
    expect(resortById('big-bear').areas).toEqual(['Snow Summit', 'Bear Mountain']);
  });

  it('never duplicates a pass: no resort point sits on a pass registry coordinate', () => {
    for (const r of RESORTS) for (const p of PASSES) for (const w of ['base', 'summit']) expect([r[w].lat, r[w].lon]).not.toEqual([p.lat, p.lon]);
  });

  it('RESORT_POINTS is base,summit per resort in registry order (the proxy relies on it)', () => {
    expect(RESORT_POINTS).toHaveLength(RESORTS.length * 2);
    expect(RESORT_POINTS[0]).toMatchObject({ id: 'heavenly', which: 'base', elevationFt: 6647 });
    expect(RESORT_POINTS[1]).toMatchObject({ id: 'heavenly', which: 'summit', elevationFt: 9962 });
    const url = resortsUrl();
    const elev = new URL(url).searchParams.get('elevation').split(',');
    expect(elev).toHaveLength(RESORT_POINTS.length);
    expect(Number(elev[1])).toBe(Math.round(9962 / 3.28084));
    expect(new URL(resortLevelsUrl()).searchParams.get('latitude').split(',')).toHaveLength(RESORTS.length);
  });
});

describe('windHoldRisk — derived, tunable thresholds', () => {
  it('uses LOW < 35 · MOD 35–50 inclusive · HIGH > 50', () => {
    expect(WIND_HOLD_MPH).toEqual({ mod: 35, high: 50 });
    expect(windHoldRisk(0)).toBe('low');
    expect(windHoldRisk(34.9)).toBe('low');
    expect(windHoldRisk(35)).toBe('mod');
    expect(windHoldRisk(50)).toBe('mod');
    expect(windHoldRisk(50.1)).toBe('high');
    expect(windHoldRisk(null)).toBeNull();
    expect(windHoldRisk(NaN)).toBeNull();
  });
});

describe('gridFlag', () => {
  it('goes amber only past ±500 ft', () => {
    expect(GRID_DELTA_AMBER_FT).toBe(500);
    expect(gridFlag(500)).toBe('ok');
    expect(gridFlag(-500)).toBe('ok');
    expect(gridFlag(501)).toBe('amber');
    expect(gridFlag(-528)).toBe('amber');
    expect(gridFlag(null)).toBe('ok');
  });
});
