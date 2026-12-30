import { describe, expect, it } from 'vitest';
import { ALTERNATES, CAMERA_LINKS, CAMERA_VIEWS, CORRIDORS } from './corridors.js';
import { chainRuns, corridorStatus, laneClosures, levelAt, pacificMs, placeName, signSaysClosed, statusSentence } from './roads.js';
import { LCS50, NOW, cc50, liveFeeds, lcs, ok } from './__fixtures__/caltrans-2026-12-30.js';

const US50 = CORRIDORS.find((c) => c.id === 'us50');
const US395 = CORRIDORS.find((c) => c.id === 'us395');
const SR88 = ALTERNATES.find((c) => c.id === 'sr88');
const fmt = (t) => new Date(t).toISOString();

describe('the 2026-12-30 US-50 closure', () => {
  it('reads CLOSED even though both Echo Summit chain points say R-0', () => {
    const s = corridorStatus(US50, liveFeeds(), NOW);
    expect(s.points.filter((p) => p.holdingOnly).map((p) => p.code)).toEqual(['R-0', 'R-0']);
    expect(s.level).toBe('closed');
    expect(statusSentence(s, fmt)).toBe('Closed from Sly Park Rd to Hwy 89 (South) since 2026-12-30T12:01:00.000Z, no reopening time given.');
    expect(levelAt(s, 95)).toBe('closed');
    expect(levelAt(s, 50)).toBe('clear');
    expect(levelAt(s, 107)).toBeNull(); // South Lake itself: no checkpoint, not "closed"
    expect(s.trucks).toEqual(['maximum chains for trucks']);
  });

  // Any ONE of the three feeds must be enough.
  const only = (keep) => {
    const f = liveFeeds();
    if (keep !== 'lcs') f.lcs[3] = ok([]);
    if (keep !== 'cc') f.cc[3] = ok(cc50.filter((x) => x.cc.statusData.status === 'R-0'));
    if (keep !== 'cms') f.cms[3] = ok([]);
    return corridorStatus(US50, f, NOW);
  };
  it.each(['lcs', 'cc', 'cms'])('is still CLOSED when only %s reports it', (k) => {
    const s = only(k);
    expect(s.level).toBe('closed');
    expect(statusSentence(s, fmt)).toMatch(/closed/i);
  });
  it('is not closed when none of them does', () => expect(only('none').level).toBe('clear'));
});

describe('US-395', () => {
  const s = corridorStatus(US395, liveFeeds(), NOW);
  it('is R-2, and names the stretch', () => {
    expect(s.level).toBe('r2');
    expect(statusSentence(s, fmt)).toBe('Chain controls from Crestview maintenance station to Bodie Rd.');
    expect(s.runs.map((r) => r.level)).toEqual(['clear', 'r1', 'r2', 'r1']);
  });
  it('is not closed by a shut rest area', () => expect(s.closed).toBeNull());
  it('drops safety slogans but keeps chain signs', () => expect(s.signs.map((x) => x.place)).toEqual(['Crowley Lake']));
  it('drops week-old stations and a stuck anemometer', () => {
    expect(s.weather.map((w) => [w.name, w.tempC, w.gustMs])).toEqual([
      ['Conway Summit', -0.2, null],
      ['SR-108 Sonora Junction', 2.7, 23],
    ]);
  });
});

describe('missing data is never "clear"', () => {
  const clearFeeds = () => {
    const f = liveFeeds();
    f.cc[3] = ok(cc50.filter((x) => x.cc.statusData.status === 'R-0'));
    f.lcs[3] = ok([]);
    f.cms[3] = ok([]);
    return f;
  };
  it.each(['cc', 'lcs', 'cms'])('%s feed down → unknown, and says so', (k) => {
    const f = clearFeeds();
    f[k][3] = { ok: false, error: 'x' };
    const s = corridorStatus(US50, f, NOW);
    expect(s.level).toBe('unknown');
    expect(s.gaps.length).toBeGreaterThan(0);
  });
  it('a frozen feed → unknown', () => expect(corridorStatus(US50, clearFeeds(), NOW + 3600_000).level).toBe('unknown'));
  it('an unrecognised status code → unknown', () => {
    const f = clearFeeds();
    f.cc[3].value.data[0] = structuredClone(f.cc[3].value.data[0]);
    f.cc[3].value.data[0].cc.statusData.status = 'R-9';
    expect(corridorStatus(US50, f, NOW).level).toBe('unknown');
  });
  it('a closure with no milepost is kept', () => expect(corridorStatus(SR88, liveFeeds(), NOW).closed.full).toHaveLength(1));
});

describe('lane closures', () => {
  const run = (o) => laneClosures({ data: [lcs({ index: 'x', route: 'US-50', from: 'A', to: 'B', a: 60, z: 70, start: NOW / 1000 - 3600, ...o })] }, 'US-50', [46, 110], NOW);
  it('finished and cancelled closures disappear', () => {
    expect(run({ c98: 'true' })).toEqual([]);
    expect(run({ c22: 'true' })).toEqual([]);
  });
  it('future and unconfirmed ones do not count as closed', () => {
    expect(run({ c97: 'false', start: NOW / 1000 + 3600 })[0].state).toBe('scheduled');
    expect(run({ c97: 'false' })[0].state).toBe('unconfirmed');
  });
  it('handles a begin milepost higher than the end', () => expect(run({ a: 70, z: 60 })[0]).toMatchObject({ mp0: 60, mp1: 70 }));
  it('ignores other stretches of the route', () => expect(run({ a: 5, z: 9 })).toEqual([]));
  it('keeps the live record', () => expect(laneClosures({ data: [LCS50] }, 'US-50', [46, 110], NOW)[0].state).toBe('active'));
});

describe('signs', () => {
  it.each([
    ['UNSTABLE SNOW US-50 CLOSED AT SLY PARK', true],
    ['WB-50 CLOSED EBAY CLOSED', true],
    ['UNSTABLE SNOW ROADWAY CLOSED', true],
    ['EMERALD BAY CLOSED', false],
    ['TIOGA PASS CLOSED', false],
    ['US-50 CLOSED TO TRUCKS', false],
    ['SR-150 CLOSED', false],
  ])('%s → %s', (t, want) => expect(signSaysClosed(t, 'US-50')).toBe(want));
});

describe('parsers', () => {
  it('Pacific time, winter and summer', () => {
    expect(pacificMs('2026-12-30', '04:30:00')).toBe(Date.UTC(2026, 11, 30, 12, 30));
    expect(pacificMs('2026-07-01', '04:30:00')).toBe(Date.UTC(2026, 6, 1, 11, 30));
    expect(pacificMs('', '')).toBeNull();
  });
  it('place names', () => {
    expect(placeName('16 Mi. N of Bishop _ _ _ _(10)17')).toBe('16 Mi. N of Bishop');
    expect(placeName('Jct. 108  / 26 Mi. S of Nevada State Line _ _ _ _')).toBe('Jct. 108');
    expect(placeName('EAST OF CAPLES LAKE - CARSON PASS')).toBe('East Of Caples Lake - Carson Pass');
  });
  it('no points → no runs', () => expect(chainRuns([])).toEqual([]));
});

describe('camera registry', () => {
  it('each view has distinct cameras with https images', () => {
    for (const v of CAMERA_VIEWS) {
      expect(new Set(v.cams.map((c) => c.id)).size).toBe(v.cams.length);
      for (const c of v.cams) expect(c.src).toMatch(/^https:\/\/(cwwp2\.dot\.ca\.gov|www\.nvroads\.com)\//);
    }
  });
  it('route views run in driving order', () => {
    for (const id of ['us50']) {
      const mps = CAMERA_VIEWS.find((v) => v.id === id).cams.map((c) => c.mp);
      expect(mps).toEqual([...mps].sort((a, b) => a - b));
    }
  });
  it('links are https', () => {
    for (const g of CAMERA_LINKS) for (const l of g.links) expect(l.url).toMatch(/^https:/);
  });
});
