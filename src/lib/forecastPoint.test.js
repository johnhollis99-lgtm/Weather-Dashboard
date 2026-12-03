import { describe, expect, it } from 'vitest';
import { FORECAST_POINT_DELTA_FT, forecastPoint } from './forecastPoint.js';
import { ftToM } from './units.js';
import tahoeGrid from './__fixtures__/2026-12-03/south-lake-tahoe-nws-grid.json';
import tahoeSuite from './__fixtures__/2026-12-03/south-lake-tahoe-suite.json';

const at = (gridFt, locFt) => forecastPoint({ gridElevationM: ftToM(gridFt), locationElevationM: ftToM(locFt) });

describe('forecastPoint — NWS grid cell vs location elevation', () => {
  it('reports delta as grid − location, in feet', () => {
    expect(at(7000, 6500)).toMatchObject({ gridFt: 7000, locationFt: 6500, deltaFt: 500 });
  });

  it('flags amber only beyond 500 ft, in either direction', () => {
    expect(FORECAST_POINT_DELTA_FT).toBe(500);
    expect(at(7000, 6500).flag).toBe('ok');
    expect(at(7001, 6500).flag).toBe('amber');
    expect(at(6000, 6501).flag).toBe('amber');
    expect(at(7001, 6500).summary).toMatch(/above this location/);
    expect(at(6000, 6501).summary).toMatch(/below this location/);
  });

  it('is unknown, not ok, when an elevation is missing', () => {
    expect(forecastPoint({ gridElevationM: null, locationElevationM: 1900 }).flag).toBe('unknown');
  });

  it('reads the recorded South Lake Tahoe cell as well-matched', () => {
    const r = forecastPoint({ gridElevationM: tahoeGrid.properties.elevation.value, locationElevationM: tahoeSuite.elevation });
    expect(r.flag).toBe('ok');
    expect(Math.abs(r.deltaFt)).toBeLessThan(100);
  });
});
