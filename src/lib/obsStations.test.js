import { describe, expect, it } from 'vitest';
import { CDEC_IDS, OBS_STATIONS, obsStation } from './obsStations.js';
import { PASSES } from './passes.js';

describe('observation station registry', () => {
  it('every station has a network, position and elevation', () => {
    for (const [id, s] of Object.entries(OBS_STATIONS)) {
      expect(['SNOTEL', 'CDEC']).toContain(s.network);
      expect(Number.isFinite(s.elevationFt)).toBe(true);
      expect(Number.isFinite(s.lat) && Number.isFinite(s.lon)).toBe(true);
      if (s.network === 'SNOTEL') expect(id).toMatch(/^\d+:(CA|NV):SNTL$/);
      if (s.network === 'CDEC') expect(s.sensors).toContain(18);
    }
    expect(CDEC_IDS.sort()).toEqual(['MHP', 'YLP']);
    expect(obsStation('nope')).toBeNull();
  });

  it('agrees with passes.js wherever both name the same SNOTEL station (no silent divergence)', () => {
    let shared = 0;
    for (const p of PASSES) {
      const s = OBS_STATIONS[p.snotel?.stationId];
      if (!s) continue;
      shared++;
      expect(s.elevationFt).toBe(p.snotel.elevationFt);
      expect(s.name).toBe(p.snotel.name);
    }
    expect(shared).toBeGreaterThanOrEqual(4);
  });
});
