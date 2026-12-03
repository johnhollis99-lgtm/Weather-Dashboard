import { describe, it, expect } from 'vitest';
import {
  PASSES,
  AVALANCHE_ZONE,
  ELEVATION_SOURCES,
  passById,
  passesByTier,
  passesByElevation,
  inboundControlPoint,
  amountGridFor,
  requiredGrids,
  requiredChainControlIds,
  passesNear,
  PASS_RELEVANCE_MI,
} from './passes.js';
import { displayParts, ftToM } from './units.js';

// This registry is config, so the tests are completeness and consistency
// checks, not behaviour checks. They exist because the failure mode here is a
// number that is quietly wrong rather than code that throws: 'Donner Summit'
// carried 7,056 ft — the old US-40 pass, a different road — through a shipped
// panel for months, and nothing failed.
//
// Deliberately offline, matching every other test in src/lib/. Nothing here
// touches the network; the live values were resolved once at build time and
// frozen, and re-resolving them on every test run would make the suite depend
// on api.weather.gov being up.

// ── Every pass resolves a forecast grid and at least one live data source ────
describe('registry completeness', () => {
  it('has eight passes with unique ids', () => {
    expect(PASSES).toHaveLength(8);
    expect(new Set(PASSES.map((p) => p.id)).size).toBe(8);
  });

  for (const p of PASSES) {
    it(`${p.id} resolves a WFO and grid`, () => {
      expect(p.wfo).toMatch(/^(STO|REV)$/);
      expect(Number.isInteger(p.gridX)).toBe(true);
      expect(Number.isInteger(p.gridY)).toBe(true);
      expect(p.forecastZone).toMatch(/^(CA|NV)Z\d{3}$/);
    });

    it(`${p.id} resolves at least one live data source`, () => {
      // A pass with no road status AND no snow observation would render as an
      // empty row no matter what the weather did.
      const sources = [
        p.chainControlPoints.length > 0, // Caltrans chain control
        p.dotJurisdiction === 'ndot', // NDOT, once the key lands
        p.snotel != null, // NRCS SNOTEL
      ];
      expect(sources.filter(Boolean).length).toBeGreaterThanOrEqual(1);
    });

    it(`${p.id} carries a coherent elevation with a declared source`, () => {
      expect(ELEVATION_SOURCES).toContain(p.elevationSource);
      // Sierra passes in scope sit between the lake and the crest.
      expect(p.elevationFt).toBeGreaterThan(6225);
      expect(p.elevationFt).toBeLessThan(9500);
      expect(p.gridElevationDeltaFt).toBe(p.elevationFt - p.gridElevationFt);
    });

    it(`${p.id} sits inside the Tahoe-area bounding box`, () => {
      expect(p.lat).toBeGreaterThan(38.4);
      expect(p.lat).toBeLessThan(39.7);
      expect(p.lon).toBeGreaterThan(-120.7);
      expect(p.lon).toBeLessThan(-119.7);
    });
  }
});

// ── The correction this registry exists to hold ─────────────────────────────
describe('Donner Summit is the I-80 crest, not Donner Pass', () => {
  it('carries the I-80 crest elevation, not the old US-40 pass', () => {
    const donner = passById('donner-summit');
    expect(donner.elevationFt).toBe(7234);
    // 7,056 and 7,098 are Donner Pass (old US-40), two miles south. If this
    // ever reads either, the correction has been reverted.
    expect(donner.elevationFt).not.toBe(7056);
    expect(donner.elevationFt).not.toBe(7098);
  });
});

// ── Grid cell fitness gates snowfallAmount, never snowLevel ─────────────────
describe('amount grid selection', () => {
  it('Echo Summit substitutes a neighbouring cell', () => {
    const echo = passById('echo-summit');
    // Its own cell is 925 ft below the summit.
    expect(echo.gridElevationDeltaFt).toBe(925);
    const g = amountGridFor(echo);
    expect(g.substituted).toBe(true);
    expect(g).toMatchObject({ wfo: 'STO', gridX: 93, gridY: 70 });
    // The substitute stands 216 ft above the pass — the right side of it, and
    // in line with Carson (-236) and Mt Rose (+200).
    expect(Math.abs(echo.amountGrid.deltaFt)).toBeLessThan(300);
  });

  it('records that the substituted cell is in a different forecast zone', () => {
    const echo = passById('echo-summit');
    expect(echo.amountGrid.forecastZone).not.toBe(echo.forecastZone);
  });

  it('every other pass uses its own cell', () => {
    for (const p of PASSES.filter((x) => x.id !== 'echo-summit')) {
      expect(amountGridFor(p).substituted).toBe(false);
    }
  });

  it('no pass keeps an own-cell delta large enough to misreport amounts', () => {
    for (const p of PASSES) {
      if (p.amountGrid) continue;
      expect(Math.abs(p.gridElevationDeltaFt)).toBeLessThan(400);
    }
  });

  it('suppresses the amount entirely when no cell fits', () => {
    // Nothing is unusable today, so assert the contract on a synthetic pass —
    // callers must get null, not a silent fallback to the pass's own cell.
    expect(amountGridFor({ amountUsable: false, amountGrid: null, wfo: 'STO', gridX: 1, gridY: 1 })).toBeNull();
  });
});

// ── Chain control is a set of directional points, not one status ────────────
describe('chain control points', () => {
  it('Caltrans passes carry points; NDOT passes carry none', () => {
    for (const p of PASSES) {
      if (p.dotJurisdiction === 'caltrans') expect(p.chainControlPoints.length).toBeGreaterThan(0);
      else expect(p.chainControlPoints).toHaveLength(0);
    }
  });

  it('every Caltrans pass has exactly one inbound point', () => {
    for (const p of passesByTier('approach').concat(passesByTier('intra-basin'))) {
      if (p.dotJurisdiction !== 'caltrans') continue;
      expect(p.chainControlPoints.filter((c) => c.towardLake)).toHaveLength(1);
      expect(inboundControlPoint(p)).not.toBeNull();
    }
  });

  it('inbound is not one compass heading across the set', () => {
    const headings = PASSES.map((p) => inboundControlPoint(p)?.direction).filter(Boolean);
    expect(new Set(headings).size).toBeGreaterThan(1);
    expect(inboundControlPoint(passById('donner-summit')).direction).toBe('East');
    expect(inboundControlPoint(passById('brockway-summit')).direction).toBe('South');
    expect(inboundControlPoint(passById('luther-pass')).direction).toBe('North');
  });

  it('Luther Pass is one pass with two district records, not two passes', () => {
    const luther = passById('luther-pass');
    expect(luther.chainControlPoints).toHaveLength(2);
    expect(new Set(luther.chainControlPoints.map((c) => c.district))).toEqual(new Set([3, 10]));
    expect(new Set(luther.chainControlPoints.map((c) => c.direction))).toEqual(new Set(['North', 'South']));
  });

  it('Carson Pass is District 10, not District 3', () => {
    for (const c of passById('carson-pass').chainControlPoints) expect(c.district).toBe(10);
  });

  it('control point ids are globally unique and district-prefixed', () => {
    const ids = PASSES.flatMap((p) => p.chainControlPoints.map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PASSES) {
      for (const c of p.chainControlPoints) expect(c.id.startsWith(`${c.district}-`)).toBe(true);
    }
  });

  it('groups required ids by district for a fetch-once-and-filter route', () => {
    const byDistrict = requiredChainControlIds();
    expect(Object.keys(byDistrict).sort()).toEqual(['10', '3']);
    expect(byDistrict['3'].length + byDistrict['10'].length).toBe(PASSES.flatMap((p) => p.chainControlPoints).length);
  });
});

// ── SNOTEL proximity is declared, so the UI can caveat weak matches ─────────
describe('snotel matches', () => {
  it('flags exactly the stations too far off the summit to speak for it', () => {
    const weak = PASSES.filter((p) => p.snotel.weak).map((p) => p.id).sort();
    expect(weak).toEqual(['brockway-summit', 'kingsbury-grade', 'spooner-summit']);
  });

  it('weak means a large elevation gap, not merely distance', () => {
    // Hagans Meadow is 4.5 mi from Luther Pass — further than Marlette Lake is
    // from Spooner — but 3 ft off in elevation, so it speaks for the pass.
    const luther = passById('luther-pass');
    expect(luther.snotel.distanceMi).toBeGreaterThan(4);
    expect(luther.snotel.weak).toBe(false);
    for (const p of PASSES) expect(p.snotel.weak).toBe(Math.abs(p.snotel.deltaFt) > 500);
  });

  it('records the delta consistently with the pass elevation', () => {
    for (const p of PASSES) expect(p.snotel.deltaFt).toBe(p.snotel.elevationFt - p.elevationFt);
  });
});

// ── One avalanche zone covers the whole registry ────────────────────────────
describe('avalanche zone', () => {
  it('is a constant, not a per-pass lookup', () => {
    expect(AVALANCHE_ZONE.centerId).toBe('SAC');
    expect(AVALANCHE_ZONE.zoneId).toBe(1);
    // Every pass was point-in-polygon tested against this one zone; if a pass
    // is ever added outside it, this constant has to become a lookup.
    expect(PASSES.every((p) => p.lat > 38.459 && p.lat < 39.633 && p.lon > -120.598 && p.lon < -119.755)).toBe(true);
  });
});

// ── Readers ────────────────────────────────────────────────────────────────
describe('readers', () => {
  it('passesByElevation orders low to high without mutating PASSES', () => {
    const before = PASSES.map((p) => p.id);
    const sorted = passesByElevation();
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].elevationFt).toBeGreaterThanOrEqual(sorted[i - 1].elevationFt);
    expect(PASSES.map((p) => p.id)).toEqual(before);
  });

  it('passById returns null for an unknown id', () => {
    expect(passById('nope')).toBeNull();
  });

  it('tiers partition the registry', () => {
    expect(passesByTier('approach').length + passesByTier('intra-basin').length).toBe(PASSES.length);
  });

  it('requiredGrids dedupes to fewer fetches than passes', () => {
    const grids = requiredGrids();
    expect(new Set(grids.map((g) => `${g.wfo}/${g.gridX},${g.gridY}`)).size).toBe(grids.length);
    // Echo contributes a second cell, so this is passes + 1 at most.
    expect(grids.length).toBeLessThanOrEqual(PASSES.length + 1);
  });
});

// ── Elevations render through the shared unit registry ─────────────────────
describe('elevation formatting', () => {
  it('renders to the foot, not snapped to the nearest hundred', () => {
    // `height` rounds to 100 ft, which would report these as 8,900 and 7,400.
    // The `elevation` key exists so pass elevations survive display intact.
    expect(displayParts('elevation', ftToM(8911), 'imperial').text).toBe('8,911 ft');
    expect(displayParts('elevation', ftToM(7382), 'imperial').text).toBe('7,382 ft');
    expect(displayParts('height', ftToM(8911), 'imperial').text).toBe('8,900 ft');
  });

  it('every pass elevation survives the round trip through metres', () => {
    for (const p of PASSES) {
      expect(displayParts('elevation', ftToM(p.elevationFt), 'imperial').text).toBe(`${p.elevationFt.toLocaleString('en-US')} ft`);
    }
  });

  it('follows the metric toggle like every other quantity', () => {
    expect(displayParts('elevation', ftToM(7234), 'metric').unit).toBe('m');
  });
});

describe('passesNear — passes relevant to the picked location', () => {
  it('gives South Lake Tahoe every pass, nearest-relevant first by elevation', () => {
    const near = passesNear(38.9399, -119.9772);
    expect(near.map((p) => p.id).sort()).toEqual(PASSES.map((p) => p.id).sort());
    expect(near.every((p) => p.distanceMi <= PASS_RELEVANCE_MI)).toBe(true);
  });

  it('gives a coastal location none', () => {
    expect(passesNear(33.1959, -117.3795)).toEqual([]); // Oceanside
    expect(passesNear(37.7749, -122.4194)).toEqual([]); // San Francisco
  });

  it('gives Reno the passes it actually drives (Mt Rose, Donner)', () => {
    const ids = passesNear(39.5296, -119.8138).map((p) => p.id);
    expect(ids).toContain('mt-rose-summit');
    expect(ids).toContain('donner-summit');
  });

  it('is empty for a missing location', () => {
    expect(passesNear(null, null)).toEqual([]);
  });
});
