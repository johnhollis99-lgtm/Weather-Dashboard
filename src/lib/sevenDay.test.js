import { describe, expect, it } from 'vitest';
import { agreementTitle, buildSevenDay, nwsOnlyStrips, periodsByDate } from './sevenDay.js';
import { dailyStrips } from './timingStrips.js';
import { ENSEMBLE_MODELS, initsFromChips, normalizeSuite, runChips } from './modelSuite.js';
import { combinedAgreement } from './agreement.js';
import manifest from './__fixtures__/2026-12-03/manifest.json';
import meta from './__fixtures__/2026-12-03/meta.json';
import tahoeSuite from './__fixtures__/2026-12-03/south-lake-tahoe-suite.json';
import tahoeEns from './__fixtures__/2026-12-03/south-lake-tahoe-ensemble.json';
import tahoeForecast from './__fixtures__/2026-12-03/south-lake-tahoe-forecast.json';

const NOW = Date.parse(manifest.recordedAt);

describe('buildSevenDay — recorded Tahoe, 2026-12-03', () => {
  const suite = normalizeSuite(tahoeSuite, initsFromChips(runChips(meta, NOW)));
  const days = buildSevenDay({
    strips: dailyStrips(suite),
    agreement: combinedAgreement(tahoeEns, ENSEMBLE_MODELS),
    periods: tahoeForecast.periods,
    today: '2026-12-03',
  });

  it('gives seven days, Today first, each with 8 blocks, a sentence and a native-step source', () => {
    expect(days).toHaveLength(7);
    expect(days[0].name).toBe('Today');
    expect(days[1].name).toBe('Fri');
    for (const d of days) {
      expect(d.blocks).toHaveLength(8);
      expect(d.sentence).toBeTruthy();
      expect(d.source).toMatch(/· (1 h|\d–\d h|\d h)$/);
    }
  });

  it('takes official NWS highs/lows (°F → °C once) and the day icon', () => {
    const fri = tahoeForecast.periods.find((p) => p.startTime.startsWith('2026-12-04') && p.isDaytime);
    expect(days[1].hiC).toBeCloseTo(((fri.temperature - 32) * 5) / 9, 9);
    expect(days[1].icon).toBe(fri.icon);
    expect(days[0].loC).not.toBeNull(); // tonight
  });

  it('attaches the ensemble agreement for each date', () => {
    for (const d of days) expect(d.agreement?.date).toBe(d.date);
    expect(['high', 'med', 'low']).toContain(days[0].agreement.level);
  });
});

describe('helpers', () => {
  it('periodsByDate splits day and night by the period’s own local date', () => {
    const m = periodsByDate([
      { startTime: '2026-12-03T18:00:00-08:00', isDaytime: false, temperature: 20 },
      { startTime: '2026-12-04T06:00:00-08:00', isDaytime: true, temperature: 35 },
    ]);
    expect(m.get('2026-12-03').night.temperature).toBe(20);
    expect(m.get('2026-12-04').day.temperature).toBe(35);
  });

  it('agreementTitle spells out every ensemble and flags a split', () => {
    const a = {
      level: 'low',
      split: true,
      byModel: [{ model: 'GEFS', n: 31, tmax: { p10: 1, p90: 4 }, precip: { fraction: 0.9, min: 0, max: 10, mean: 4 } }],
    };
    const t = agreementTitle(a, (c) => `${c}C`, (mm) => `${mm}mm`);
    expect(t).toMatch(/^Low agreement \(derived\)\. GEFS and AIGEFS disagree/);
    expect(t).toContain('GEFS (31 members): high 1C–4C (10–90%), 90% wet, precip 0mm–10mm (mean 4mm)');
    expect(agreementTitle(null)).toMatch(/unavailable/);
  });
});

describe('nwsOnlyStrips', () => {
  it('keeps the official days on screen when the models are unavailable', () => {
    const periods = [
      { startTime: '2026-12-30T06:00:00-08:00', isDaytime: true, temperature: 36, temperatureUnit: 'F', shortForecast: 'Heavy Snow' },
      { startTime: '2026-12-30T18:00:00-08:00', isDaytime: false, temperature: 24, temperatureUnit: 'F', shortForecast: 'Snow' },
      { startTime: '2026-12-31T06:00:00-08:00', isDaytime: true, temperature: 34, temperatureUnit: 'F', shortForecast: 'Snow Showers' },
    ];
    const days = buildSevenDay({ strips: nwsOnlyStrips(periods), periods, today: '2026-12-30' });
    expect(days.map((d) => [d.name, Math.round(d.hiC * 1.8 + 32), d.sentence, d.source])).toEqual([
      ['Today', 36, 'Heavy Snow', 'NWS'],
      ['Thu', 34, 'Snow Showers', 'NWS'],
    ]);
    expect(days[0].blocks.every((b) => b.missing)).toBe(true);
  });
});
