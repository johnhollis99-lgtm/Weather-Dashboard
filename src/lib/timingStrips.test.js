import { describe, expect, it } from 'vitest';
import {
  BLOCK_WET_MM,
  blockType,
  classifyPrecip,
  dailyStrips,
  daySentence,
  hourLabel,
  pickHour,
  sweMm,
} from './timingStrips.js';
import { initsFromChips, normalizeSuite, runChips } from './modelSuite.js';
import manifest from './__fixtures__/2026-12-03/manifest.json';
import meta from './__fixtures__/2026-12-03/meta.json';
import tahoeSuite from './__fixtures__/2026-12-03/south-lake-tahoe-suite.json';
import oceansideSuite from './__fixtures__/2026-12-03/oceanside-suite.json';

const H = 3600_000;

describe('classifyPrecip — block type by snow fraction of liquid', () => {
  it('uses Open-Meteo’s 7 cm snow = 10 mm water ratio', () => {
    expect(sweMm(7)).toBeCloseTo(10, 9);
  });

  it('is none below 0.01 in, whatever fell', () => {
    expect(classifyPrecip(BLOCK_WET_MM - 0.001, 0.1).type).toBe('none');
    expect(classifyPrecip(null, null).type).toBe('none');
    expect(classifyPrecip(BLOCK_WET_MM, 0).type).toBe('rain');
  });

  it('splits rain / mix / snow at 20 % and 80 % snow fraction', () => {
    const at = (frac) => classifyPrecip(10, frac * 10 * 0.7).type; // 10 mm liquid
    expect(at(0)).toBe('rain');
    expect(at(0.19)).toBe('rain');
    expect(at(0.21)).toBe('mix');
    expect(at(0.5)).toBe('mix');
    expect(at(0.79)).toBe('mix');
    expect(at(0.81)).toBe('snow');
    expect(at(1.4)).toBe('snow'); // fraction clamps at 1
  });
});

describe('daySentence — onset / transition / end', () => {
  const day = (spec) => {
    const p = new Array(24).fill('none');
    for (const [from, to, type] of spec) for (let h = from; h < to; h++) p[h] = type;
    return p;
  };

  it('labels hours as 12A … 11P', () => {
    expect([0, 9, 12, 15, 23].map(hourLabel)).toEqual(['12A', '9A', '12P', '3P', '11P']);
  });

  it('describes a changeover', () => {
    expect(daySentence(day([[15, 17, 'rain'], [17, 23, 'snow']]))).toBe('Rain 3P → snow by 5P, ending 11P');
  });

  it('says Dry when nothing falls', () => {
    expect(daySentence(day([]))).toBe('Dry');
  });

  it('says when it runs past midnight', () => {
    expect(daySentence(day([[20, 24, 'snow']]))).toBe('Snow 8P, through midnight');
  });

  it('splits episodes on a ≥3 h dry gap, but not on a shorter one', () => {
    expect(daySentence(day([[3, 6, 'rain'], [20, 22, 'snow']]))).toBe('Rain 3A, ending 6A; snow 8P, ending 10P');
    expect(daySentence(day([[3, 6, 'rain'], [8, 10, 'rain']]))).toBe('Rain 3A, ending 10A');
  });
});

// A tiny suite at UTC: hour h of 2026-12-03.
const T0 = Date.UTC(2026, 11, 3);
function suiteOf(models, hours = 24) {
  return {
    utcOffsetSec: 0,
    models: models.map(({ id, model, init, hourFn }) => ({
      id,
      model,
      init,
      hours: Array.from({ length: hours }, (_, h) => ({ t: T0 + h * H, ...hourFn(h) })),
    })),
  };
}

describe('pickHour — freshest run first (HRRR/RRFS by init) → NBM → GFS', () => {
  const at = (h) => new Date(T0 - h * H).toISOString();
  it('takes whichever of HRRR / RRFS has the NEWER init where both cover the hour', () => {
    const hrrr = { id: 'ncep_hrrr_conus', model: 'HRRR', init: at(2), hours: [{ precip: 0 }] };
    const rrfs = { id: 'ncep_rrfs_conus', model: 'RRFS', init: at(10), hours: [{ precip: 0 }] };
    expect(pickHour({ ncep_hrrr_conus: hrrr, ncep_rrfs_conus: rrfs }, T0, 0).model).toBe('HRRR');
    const oldHrrr = { ...hrrr, init: at(12) };
    expect(pickHour({ ncep_hrrr_conus: oldHrrr, ncep_rrfs_conus: rrfs }, T0, 0).model).toBe('RRFS');
  });

  it('falls to RRFS beyond HRRR’s reach', () => {
    const hrrr = { id: 'ncep_hrrr_conus', model: 'HRRR', init: at(2), hours: [{ precip: null }] };
    const rrfs = { id: 'ncep_rrfs_conus', model: 'RRFS', init: at(10), hours: [{ precip: 0 }] };
    expect(pickHour({ ncep_hrrr_conus: hrrr, ncep_rrfs_conus: rrfs }, T0, 0).model).toBe('RRFS');
  });

  it('reports the native step, not the interpolated hour', () => {
    const nbm = { id: 'ncep_nbm_conus', model: 'NBM', init: at(40), hours: [{ precip: 1 }] };
    const p = pickHour({ ncep_nbm_conus: nbm }, T0, 0);
    expect(p.stepH).toBe(3);
    expect(p.precipStepH).toBe(6);
  });

  const nbm = { id: 'ncep_nbm_conus', model: 'NBM', hours: [{ precip: 1 }] };
  const gfs = { id: 'gfs_global', model: 'GFS', hours: [{ precip: 2 }] };

  it('prefers RRFS when it has the hour', () => {
    const rrfs = { id: 'ncep_rrfs_conus', model: 'RRFS', init: new Date(T0).toISOString(), hours: [{ precip: 0 }] };
    expect(pickHour({ ncep_rrfs_conus: rrfs, ncep_nbm_conus: nbm }, T0, 0).model).toBe('RRFS');
  });

  it('falls to NBM where RRFS has no data', () => {
    const rrfs = { id: 'ncep_rrfs_conus', model: 'RRFS', hours: [{ precip: null }] };
    expect(pickHour({ ncep_rrfs_conus: rrfs, ncep_nbm_conus: nbm }, T0, 0).model).toBe('NBM');
  });

  it('drops RRFS past 84 h lead even if a value is present', () => {
    const rrfs = { id: 'ncep_rrfs_conus', model: 'RRFS', init: new Date(T0 - 85 * H).toISOString(), hours: [{ precip: 0 }] };
    expect(pickHour({ ncep_rrfs_conus: rrfs, ncep_nbm_conus: nbm }, T0, 0).model).toBe('NBM');
  });

  it('falls to GFS last, and to null when nothing has the hour', () => {
    expect(pickHour({ gfs_global: gfs }, T0, 0).model).toBe('GFS');
    expect(pickHour({}, T0, 0)).toBeNull();
  });
});

describe('dailyStrips', () => {
  it('builds 8 typed 3-h blocks and a matching sentence (synthetic changeover)', () => {
    const s = suiteOf([
      {
        id: 'ncep_rrfs_conus',
        model: 'RRFS',
        init: new Date(T0).toISOString(),
        hourFn: (h) =>
          h === 15 || h === 16
            ? { precip: 1, snow: 0 }
            : h >= 17 && h <= 20
              ? { precip: 1, snow: 0.7 } // all snow
              : { precip: 0, snow: 0 },
      },
    ]);
    const [d] = dailyStrips(s);
    expect(d.blocks.map((b) => b.startHr)).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
    // 15–18: 2 mm rain + 1 mm snow-water → 1/3 snow → mix; 18–21 all snow.
    expect(d.blocks.map((b) => b.type)).toEqual(['none', 'none', 'none', 'none', 'none', 'mix', 'snow', 'none']);
    expect(d.sentence).toBe('Rain 3P → snow by 5P, ending 9P');
    expect(d.source).toBe('RRFS · 1 h');
    expect(d.stepH).toBe(1);
  });

  it('types a block mix when it holds rain hours AND snow hours, whatever the totals say', () => {
    // 2 mm rain + 0.4 mm snow-water: the 3-h fraction (≈ 0.17) alone would say rain.
    const s = suiteOf([
      {
        id: 'ncep_rrfs_conus',
        model: 'RRFS',
        init: new Date(T0).toISOString(),
        hourFn: (h) => (h === 12 || h === 13 ? { precip: 1, snow: 0 } : h === 14 ? { precip: 0.4, snow: 0.28 } : { precip: 0, snow: 0 }),
      },
    ]);
    const [d] = dailyStrips(s);
    expect(classifyPrecip(2.4, 0.28).type).toBe('rain');
    expect(d.blocks[4].type).toBe('mix');
    expect(d.sentence).toBe('Rain 12P → snow by 2P, ending 3P');
  });

  it('blockType: any mix hour, or rain + snow hours, is mix', () => {
    expect(blockType(['rain', 'none', 'snow'])).toBe('mix');
    expect(blockType(['mix', 'snow', 'snow'])).toBe('mix');
    expect(blockType(['snow', 'none', 'snow'])).toBe('snow');
    expect(blockType(['rain'])).toBe('rain');
    expect(blockType(['none', 'none', 'none'])).toBe('none');
  });

  const recorded = () => {
    const now = Date.parse(manifest.recordedAt);
    return normalizeSuite(tahoeSuite, initsFromChips(runChips(meta, now)));
  };
  const letters = (d) => d.blocks.map((b) => b.type[0]).join('');

  it('today’s Tahoe fixture: "Mix 12P → snow by 2P" has an m block at 12P (RRFS chain, HRRR withheld)', () => {
    const suite = recorded();
    const rrfsChain = { ...suite, models: suite.models.filter((m) => m.id !== 'ncep_hrrr_conus') };
    const [today] = dailyStrips(rrfsChain);
    expect(today.sentence).toMatch(/^Mix 12P → snow by 2P/);
    expect(letters(today)[4]).toBe('m');
    expect(today.models).toEqual(['RRFS']);
  });

  it('today’s Tahoe fixture with the freshest-run rule: HRRR 20Z wins today, and still agrees with itself', () => {
    const [today] = dailyStrips(recorded());
    expect(today.models).toEqual(['HRRR']);
    expect(today.sentence).toMatch(/^Mix 12P → snow by 4P/);
    expect(letters(today)[4]).toBe('m');
  });

  it('strip and sentence are built from the same hourly phases on every recorded day', () => {
    for (const fixture of [recorded(), normalizeSuite(oceansideSuite, initsFromChips(runChips(meta, Date.parse(manifest.recordedAt))))]) {
      for (const d of dailyStrips(fixture)) {
        expect(d.sentence).toBe(daySentence(d.phases));
        d.blocks.forEach((blk, i) => {
          const hrs = d.phases.slice(i * 3, i * 3 + 3);
          if (blk.type === 'none') expect(hrs.every((p) => p === 'none')).toBe(true);
          else expect(blockType(hrs)).toBe(blk.type);
        });
      }
    }
  });

  it('covers 7 days from the recorded Tahoe suite: HRRR first, NBM (6 h QPF) by day 7', () => {
    const now = Date.parse(manifest.recordedAt);
    const suite = normalizeSuite(tahoeSuite, initsFromChips(runChips(meta, now)));
    const days = dailyStrips(suite);
    expect(days).toHaveLength(7);
    expect(days[0].date).toBe('2026-12-03');
    for (const d of days) {
      expect(d.blocks).toHaveLength(8);
      for (const b of d.blocks) expect(['none', 'rain', 'snow', 'mix']).toContain(b.type);
      // The strip and the sentence never disagree about whether the day is wet.
      expect(d.sentence === 'Dry').toBe(d.blocks.every((b) => b.type === 'none'));
    }
    expect(days[0].models).toEqual(['HRRR']);
    expect(days[0].stepLabel).toBe('1 h');
    expect(days[6].models).toEqual(['NBM']);
    expect(days[6].stepH).toBe(6);
    expect(days[6].source).toBe('NBM · 6 h');
  });
});
