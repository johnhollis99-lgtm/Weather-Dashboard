import { describe, expect, it } from 'vitest';
import {
  arrowStride,
  crossingsInWindow,
  meteogramData,
  meteogramWindow,
  midnightsIn,
  niceTicks,
  placeRow,
  precipColor,
  shortPassName,
  spreadBand,
  spreadY,
  strideFor,
  textWidth,
} from './meteogram.js';
import { initsFromChips, normalizeNowcast, normalizeSuite, runChips } from './modelSuite.js';
import manifest from './__fixtures__/2026-12-03/manifest.json';
import meta from './__fixtures__/2026-12-03/meta.json';
import tahoeSuite from './__fixtures__/2026-12-03/south-lake-tahoe-suite.json';
import tahoeNowcast from './__fixtures__/2026-12-03/south-lake-tahoe-nowcast.json';

const H = 3600_000;
const NOW = Date.parse(manifest.recordedAt);
const OFF = -8 * 3600;

describe('window', () => {
  it('defaults to 48 h from the current hour', () => {
    const w = meteogramWindow({ now: NOW, off: OFF });
    expect(w.t1 - w.t0).toBe(48 * H);
    expect(w.t0).toBe(Math.floor(NOW / H) * H);
  });
  it('a day prop gives that local day, midnight to midnight', () => {
    const w = meteogramWindow({ now: NOW, off: OFF, day: '2026-12-05' });
    expect(new Date(w.t0).toISOString()).toBe('2026-12-05T08:00:00.000Z');
    expect(w.hours).toBe(24);
  });
});

describe('meteogramData on the recorded Tahoe suite', () => {
  const inits = initsFromChips(runChips(meta, NOW));
  const suite = normalizeSuite(tahoeSuite, inits);
  const nowcast = normalizeNowcast(tahoeNowcast, inits, NOW);
  const window = meteogramWindow({ now: NOW, off: suite.utcOffsetSec });
  const d = meteogramData({ suite, nowcast, window, now: NOW });

  it('has one row per hour and every model present', () => {
    expect(d.rows).toHaveLength(48);
    expect(d.models).toEqual(['RRFS', 'HRRR', 'NBM', 'AIGFS', 'GFS']);
  });
  it('names the chosen model(s) and their NATIVE step for the window', () => {
    expect(d.chosenModels[0]).toBe('HRRR');
    expect(d.stepLabel).toBe('1 h');
  });
  it('shades the nowcast to the 15-min products’ actual reach, not a fixed 18 h', () => {
    const reachH = (d.nowcastEnd - Math.floor(NOW / (15 * 60_000)) * 15 * 60_000) / H;
    expect(reachH).toBeGreaterThan(10);
    expect(reachH).toBeLessThan(18);
  });
  it('spread band = min/max over the VISIBLE models only', () => {
    const all = spreadBand(d.rows, d.models);
    const two = spreadBand(d.rows, ['RRFS', 'HRRR']);
    const i = all.findIndex(Boolean);
    expect(two[i].max - two[i].min).toBeLessThanOrEqual(all[i].max - all[i].min);
    expect(spreadBand(d.rows, ['RRFS'])[0]).toBeNull(); // one model → no band
  });
});

describe('placement — no label may overlap another', () => {
  it('spreadY pushes crowded labels apart, in order, inside the lane', () => {
    const labels = [7146, 7234, 7382, 7737, 8566, 8911].map((ft, i) => ({ id: i, y: 100 - ft / 100, h: 11 }));
    const out = spreadY(labels, { min: 0, max: 200 });
    for (let i = 1; i < out.length; i++) expect(out[i].y - out[i - 1].y).toBeGreaterThanOrEqual(11 - 1e-9);
    expect(out[0].y - out[0].h / 2).toBeGreaterThanOrEqual(0);
    expect(out.at(-1).y + out.at(-1).h / 2).toBeLessThanOrEqual(200 + 1e-9);
  });

  it('spreadY keeps labels on-lane even when anchors sit at the bottom edge', () => {
    const out = spreadY([0, 1, 2].map((i) => ({ y: 99 + i * 0.1, h: 10 })), { min: 0, max: 100 });
    expect(out.at(-1).y + 5).toBeLessThanOrEqual(100 + 1e-9);
  });

  it('placeRow never overlaps and keeps the higher-priority callout at its anchor', () => {
    const out = placeRow(
      [
        { x: 300, text: 'peak 0.28 in/hr snow · 10P', priority: 2 },
        { x: 310, text: 'low 24°F · Fri 12P', priority: 1 },
        { x: 320, text: 'third one that cannot fit anywhere near', priority: 0 },
      ],
      { xmin: 150, xmax: 520 },
    );
    const sorted = [...out].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].x).toBeGreaterThanOrEqual(sorted[i - 1].x + sorted[i - 1].w);
    expect(out[0].text).toMatch(/^peak/);
    for (const p of out) expect(p.x + p.w).toBeLessThanOrEqual(520);
  });

  it('wind arrows every 3 h when "SW 18" fits, coarser on a phone', () => {
    expect(arrowStride(850 / 48)).toBe(3); // desktop 48 h
    expect(arrowStride(260 / 48)).toBe(12); // 390 px phone, 48 h
    expect(arrowStride(260 / 24)).toBe(6); // phone, one day
    expect(textWidth('SW 18', 10) * 1).toBeLessThan(50);
  });

  it('hour labels stride to keep ≥ 40 px apart', () => {
    expect(strideFor(850 / 48, 40)).toBe(3);
    expect(strideFor(260 / 48, 40)).toBe(12);
  });
});

describe('helpers', () => {
  it('niceTicks', () => {
    expect(niceTicks(0, 100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(3100, 9000, 4)).toEqual([4000, 6000, 8000]);
  });
  it('precip colours ramp by type and intensity', () => {
    expect(precipColor('rain', 0)).toBe('#2bb673');
    expect(precipColor('rain', 50)).toBe('#e8d23a');
    expect(precipColor('snow', 0)).toBe('#9bddff');
    expect(precipColor('snow', 0.5)).not.toBe(precipColor('snow', 2));
  });
  it('short pass names', () => {
    expect(['Echo Summit', 'Kingsbury Grade', 'Luther Pass', 'Mt Rose Summit'].map(shortPassName)).toEqual(['Echo', 'Kingsbury', 'Luther', 'Mt Rose']);
  });
  it('crossingsInWindow skips a level already below at the window start', () => {
    const w = { t0: 0, t1: 10 * H };
    const snow = [8000, 7800, 7500, 7300, 7000].map((ft, i) => ({ t: i * H, ft }));
    const refs = [{ name: 'Echo Summit', elevationFt: 7382 }, { name: 'Mt Rose Summit', elevationFt: 8911 }];
    expect(crossingsInWindow(snow, refs, w)).toEqual([{ name: 'Echo Summit', elevationFt: 7382, t: 3 * H, ft: 7300 }]);
  });
  it('midnightsIn', () => {
    const t0 = Date.parse('2026-12-03T22:00:00Z');
    expect(midnightsIn(t0, t0 + 48 * H, OFF).map((t) => new Date(t).toISOString())).toEqual(['2026-12-04T08:00:00.000Z', '2026-12-05T08:00:00.000Z']);
  });
});
