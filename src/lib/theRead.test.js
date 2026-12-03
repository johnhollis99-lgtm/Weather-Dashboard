import { describe, expect, it } from 'vitest';
import { agreementLine, buildRead, firstEpisode } from './theRead.js';
import { LEVELS_HPA, bestHourly, initsFromChips, normalizeSuite, runChips } from './modelSuite.js';
import { dailyStrips } from './timingStrips.js';
import { combinedAgreement } from './agreement.js';
import { derivedSnowLevels, mergeSnowLevels, officialSnowLevels, passCrossings } from './snowLevel.js';
import { passesNear } from './passes.js';
import { parseAlerts } from './alerts.js';
import manifest from './__fixtures__/2026-12-03/manifest.json';
import meta from './__fixtures__/2026-12-03/meta.json';

const F = import.meta.glob('./__fixtures__/2026-12-03/*.json', { eager: true });
const fx = (n) => F[`./__fixtures__/2026-12-03/${n}.json`].default;
const NOW = Date.parse(manifest.recordedAt);
const H = 3600_000;
const ENS = [{ id: 'ncep_gefs_seamless', label: 'GEFS' }, { id: 'ncep_aigefs025', label: 'AIGEFS' }];

function recordedRead(slug, lat, lon, extra = {}) {
  const suite = normalizeSuite(fx(`${slug}-suite`), initsFromChips(runChips(meta, NOW)));
  const best = bestHourly(suite);
  const wet = new Set(best.filter((b) => (b.pick?.h.precip ?? 0) >= 0.05).map((b) => b.t));
  const snowSeries = mergeSnowLevels(officialSnowLevels(fx(`${slug}-nws-grid`).properties), derivedSnowLevels(fx(`${slug}-levels`), LEVELS_HPA), {
    times: best.map((b) => b.t),
    wetAt: (t) => wet.has(t),
  });
  const passes = passesNear(lat, lon);
  const crossings = passes.length ? passCrossings(snowSeries.filter((p) => p.ft != null), { from: NOW }, passes) : [];
  return buildRead({
    best,
    suite,
    snowSeries,
    crossings,
    passes,
    locationFt: suite.elevationM * 3.28084,
    agreement: combinedAgreement(fx(`${slug}-ensemble`), ENS),
    strips: dailyStrips(suite),
    now: NOW,
    ...extra,
  });
}
const text = (r) => r.headline.map((p) => p.text).join('');

// Synthetic one-model suite (HRRR) at UTC, offset 0.
const T0 = Date.UTC(2026, 11, 3, 12);
function synth(hourFn, { hours = 60 } = {}) {
  const hrs = Array.from({ length: hours }, (_, i) => ({ t: T0 + i * H, precip: 0, snow: 0, gust: 3, wdir: 225, ...hourFn(i) }));
  const suite = { utcOffsetSec: 0, models: [{ id: 'ncep_hrrr_conus', model: 'HRRR', init: new Date(T0).toISOString(), hours: hrs }] };
  return { suite, best: bestHourly(suite) };
}

describe('buildRead — headline', () => {
  it('names onset, heaviest stretch and end for a snow event', () => {
    const { suite, best } = synth((i) => (i >= 3 && i <= 8 ? { precip: i === 5 || i === 6 ? 3 : 0.5, snow: i === 5 || i === 6 ? 2.1 : 0.35 } : {}));
    const r = buildRead({ best, suite, now: T0 });
    expect(text(r)).toBe('Snow arrives ~3 PM, heaviest 5 PM–7 PM, ending ~9 PM.');
    expect(r.headline.filter((p) => p.em).map((p) => p.text)).toEqual(['~3 PM', '5 PM–7 PM']);
  });

  it('says "now" when it is already falling, and names a changeover', () => {
    const { suite, best } = synth((i) => (i <= 4 ? { precip: 1, snow: i < 2 ? 0 : 0.7 } : {}));
    expect(text(buildRead({ best, suite, now: T0 }))).toBe('Rain now, turning to snow by 2 PM, heaviest 12 PM–5 PM, ending ~5 PM.');
  });

  it('says dry, and when it returns, from the strips', () => {
    const { suite, best } = synth(() => ({}));
    const strips = [{ date: '2026-12-07', sentence: 'Rain 3P, ending 6P', blocks: [{ type: 'rain' }] }];
    const agreement = { days: [{ date: '2026-12-07', level: 'low' }] };
    expect(text(buildRead({ best, suite, strips, agreement, now: T0 }))).toBe('Dry for the next 48 hours; rain returns Mon (low model agreement).');
  });
});

describe('buildRead — bullets, chips, units', () => {
  it('never returns more than three bullets', () => {
    expect(recordedRead('south-lake-tahoe', 38.9399, -119.9772).bullets.length).toBeLessThanOrEqual(3);
  });

  it('quotes wind in mph by default and m/s in metric — never knots', () => {
    const { suite, best } = synth((i) => (i === 5 ? { gust: 20, wdir: 225 } : {}));
    const imp = buildRead({ best, suite, now: T0 });
    const met = buildRead({ best, suite, now: T0, system: 'metric' });
    expect(imp.bullets.join(' ')).toContain('Gusts to 45 mph from the SW, 5 PM (HRRR).');
    expect(met.bullets.join(' ')).toContain('Gusts to 20.0 m/s from the SW');
    expect(imp.chips.map((c) => c.label)).toContain('Gusts 45 mph SW');
    expect(JSON.stringify([imp, met])).not.toMatch(/\bkt\b|knot/);
  });

  it('labels every chip official or derived; alerts are official, hazards derived', () => {
    const { suite, best } = synth(() => ({}));
    const r = buildRead({
      best,
      suite,
      now: T0,
      alerts: parseAlerts([{ event: 'Winter Storm Warning' }]),
      hazards: [{ hazard: 'Snow', level: 'High', pct: 80, reason: 'x' }, { hazard: 'Fire weather', level: 'Low', pct: 8, reason: 'y' }],
    });
    expect(r.chips).toEqual([
      expect.objectContaining({ label: 'Winter Storm Warning', kind: 'official', tier: 'warning' }),
      expect.objectContaining({ label: 'Snow: High', kind: 'derived' }),
    ]);
  });

  it('recorded Tahoe (2:12 PM): snow resumes after a lull; passes already below the snow level; advisory chip', () => {
    const r = recordedRead('south-lake-tahoe', 38.9399, -119.9772, {
      alerts: parseAlerts(fx('south-lake-tahoe-alerts').features.map((f) => ({ event: f.properties.event, vtec: f.properties.parameters.VTEC }))),
    });
    expect(text(r)).toMatch(/^Snow resumes 2 PM–4 PM, heaviest 4 PM–6 PM, ending ~7 PM\./);
    expect(r.bullets[0]).toMatch(/^Snow level 6,300 ft → 5,000 ft by 4 PM/);
    expect(r.bullets[1]).toBe('Passes: snow level already below all 8 nearby passes (lowest Spooner Summit, 7,146 ft).');
    expect(r.chips[0]).toMatchObject({ label: 'Winter Weather Advisory', kind: 'official', tier: 'advisory' });
  });

  it('recorded Oceanside: rain timing, no pass or snow-level talk on the coast', () => {
    const r = recordedRead('oceanside', 33.1959, -117.3795);
    expect(text(r)).toMatch(/^Rain arrives 7 PM–11 PM/);
    expect(r.bullets.join(' ')).not.toMatch(/snow level|pass/i);
    expect(r.bullets[0]).toBe('RRFS brings it in at 7 PM, HRRR at 11 PM — 4 h apart.');
  });
});

describe('helpers', () => {
  it('firstEpisode splits on a ≥3 h dry gap', () => {
    const rows = [0, 1, 5, 6].map((h) => ({ t: T0 + h * H, precip: 1 }));
    expect(firstEpisode(rows).map((r) => r.t)).toEqual([T0, T0 + H]);
    expect(firstEpisode([{ t: T0, precip: 0 }])).toBeNull();
  });

  it('agreementLine groups consecutive days and flags a GEFS/AIGEFS split', () => {
    const days = ['2026-12-03', '2026-12-04', '2026-12-05'].map((date, i) => ({ date, level: i < 2 ? 'high' : 'low', split: i === 2 }));
    expect(agreementLine({ days })).toBe('Ensemble agreement: high Thu–Fri, low Sat (GEFS vs AIGEFS split).');
    expect(agreementLine(null)).toBeNull();
  });
});
