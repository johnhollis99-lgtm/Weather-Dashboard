import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OM_TTL_MIN, _resetOmClient, omFetch, omStaleNotice, omWeight, pauseMsFor } from './omClient.js';
import { ensembleUrl, levelsUrl, nowcastUrl, suiteUrl } from '../lib/modelSuite.js';
import { resortLevelsUrl, resortsUrl } from '../lib/mountains.js';
import { marineUrl, spotWindUrl } from '../lib/surf.js';
import { getGfs } from './openMeteo.js';
import { getSoundingProfile } from './soundingProfile.js';

const MIN = 60_000;
const U = 'https://api.open-meteo.com/v1/gfs?latitude=1&longitude=1&hourly=a';
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, m };
};

beforeEach(() => {
  _resetOmClient();
  vi.stubGlobal('localStorage', memStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe('omFetch', () => {
  it('serves from cache inside the TTL, across a reload, and refetches after it', async () => {
    const f = vi.fn(async () => json({ v: 1 }));
    vi.stubGlobal('fetch', f);
    const t = Date.now();
    await omFetch('suite', U, { now: t });
    await omFetch('suite', U, { now: t + 29 * MIN });
    _resetOmClient(); // page reload: only localStorage survives
    await omFetch('suite', U, { now: t + 29 * MIN });
    expect(f).toHaveBeenCalledTimes(1);
    await omFetch('suite', U, { now: t + 31 * MIN });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('shares one request between simultaneous callers', async () => {
    const f = vi.fn(async () => json({ v: 1 }));
    vi.stubGlobal('fetch', f);
    await Promise.all([omFetch('suite', U), omFetch('suite', U)]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('on a daily limit: shows the last data, labelled, and leaves the host alone', async () => {
    const t = Date.now();
    vi.stubGlobal('fetch', vi.fn(async () => json({ v: 'good' })));
    await omFetch('suite', U, { now: t });
    const f = vi.fn(async () => json({ error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }, 429));
    vi.stubGlobal('fetch', f);
    expect(await omFetch('suite', U, { now: t + 40 * MIN, server: '/api/om/suite' })).toEqual({ v: 'good' });
    expect(omStaleNotice()).toMatchObject({ oldestAt: t, limited: true });
    await omFetch('suite', U, { now: t + 45 * MIN, server: '/api/om/suite' });
    expect(f).toHaveBeenCalledTimes(1); // no second try, and never the server route
  });

  it('falls back to our server only when Open-Meteo was never reached', async () => {
    const f = vi.fn(async (u) => {
      if (u.startsWith('https:')) throw new TypeError('Failed to fetch');
      return json({ v: 'via server' });
    });
    vi.stubGlobal('fetch', f);
    expect(await omFetch('suite', U, { server: '/api/om/suite' })).toEqual({ v: 'via server' });
    expect(omStaleNotice()).toBeNull();
  });

  it('with nothing saved, fails with a sentence a person can use', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: true, reason: 'Daily limit' }, 429)));
    await expect(omFetch('suite', U)).rejects.toThrow(/resets daily/);
    await expect(omFetch('levels', `${U}2`)).rejects.toThrow(/resets daily/); // the pause keeps its reason
  });

  it('will not show a forecast older than 12 h', async () => {
    const t = Date.now();
    vi.stubGlobal('fetch', vi.fn(async () => json({ v: 1 })));
    await omFetch('suite', U, { now: t });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(omFetch('suite', U, { now: t + 13 * 60 * MIN })).rejects.toThrow();
  });

  it('never touches the host app’s storage keys', async () => {
    localStorage.setItem('conductor.session', 'keep');
    vi.stubGlobal('fetch', vi.fn(async () => json({ v: 1 })));
    for (let i = 0; i < 60; i++) await omFetch('suite', `${U}&n=${i}`);
    expect(localStorage.getItem('conductor.session')).toBe('keep');
    expect([...localStorage.m.keys()].filter((k) => k.startsWith('wx-om:')).length).toBeLessThanOrEqual(41);
  });

  it('pause length follows the limit that was hit', () => {
    expect(pauseMsFor('Minutely API request limit exceeded')).toBeLessThan(2 * MIN);
    expect(pauseMsFor('Hourly API request limit exceeded')).toBe(20 * MIN);
    expect(pauseMsFor('Daily API request limit exceeded')).toBe(60 * MIN);
    expect(pauseMsFor('Too many concurrent requests')).toBeLessThan(10_000);
    expect(pauseMsFor('something new')).toBeLessThan(10_000); // never read as "daily"
  });
});

// The 2026-12-30 deploy: ~20 requests fired at once on page load, 7 refused,
// and the refusal was taken for the daily limit, blanking every panel for an hour.
describe('page-load burst', () => {
  afterEach(() => vi.useRealTimers());

  it('never has more than 3 requests in flight, and runs the forecast first', async () => {
    let active = 0;
    let peak = 0;
    const order = [];
    vi.stubGlobal('fetch', vi.fn(async (u) => {
      order.push(new URL(u).searchParams.get('k'));
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 3));
      active--;
      return json({ v: 1 });
    }));
    const kinds = ['resorts', 'resortLevels', 'spotWind', 'sounding', 'levels', 'gfs', 'suite'];
    await Promise.all(kinds.map((k) => omFetch(k, `${U}&k=${k}`)));
    expect(peak).toBe(3);
    expect(order.slice(3)).toEqual(['suite', 'gfs', 'levels', 'sounding']);
  });

  it.each(['Too many concurrent requests', 'Minutely API request limit exceeded. Please try again in one minute.'])('"%s": every panel still fills in by itself', async (reason) => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (++n <= 3 ? json({ error: true, reason }, 429) : json({ v: 'ok' }))));
    const all = Promise.all([1, 2, 3, 4, 5].map((i) => omFetch('suite', `${U}&i=${i}`)));
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await all).toEqual(Array(5).fill({ v: 'ok' }));
  });

  it('gives up, saying why, if the refusals do not stop', async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => json({ error: true, reason: 'Too many concurrent requests' }, 429));
    vi.stubGlobal('fetch', f);
    const p = expect(omFetch('suite', U)).rejects.toThrow(/Too many concurrent/);
    await vi.advanceTimersByTimeAsync(300_000);
    await p;
    expect(f.mock.calls.length).toBeLessThanOrEqual(4);
  });
});

// The regression test for the outage: a tab open all day on api.open-meteo.com
// must stay under HALF of the 10,000 free calls, leaving room for a phone, a
// second location, and Conductor on the same connection.
describe('daily request budget', () => {
  it('one tab open for 24 h costs under 5,000 weighted calls', async () => {
    const seen = {};
    vi.stubGlobal('fetch', vi.fn(async (u) => { seen.last = u; return json({}); }));
    await getGfs(39.0968, -120.0324).catch(() => {});
    const gfs = seen.last;
    await getSoundingProfile(39.0968, -120.0324).catch(() => {});
    const sounding = seen.last;
    const reqs = {
      suite: suiteUrl(39, -120), nowcast: nowcastUrl(39, -120), levels: levelsUrl(39, -120),
      resorts: resortsUrl(), resortLevels: resortLevelsUrl(), spotWind: spotWindUrl(), gfs, sounding,
    };
    const perDay = Object.fromEntries(Object.entries(reqs).map(([k, u]) => [k, Math.round((omWeight(u) * 1440) / OM_TTL_MIN[k])]));
    const total = Object.values(perDay).reduce((a, b) => a + b, 0);
    console.log('Open-Meteo weighted calls per 24 h tab:', JSON.stringify(perDay), 'total', total);
    expect(total).toBeLessThan(5000);
    // The other two hosts are counted separately and are tiny.
    expect(omWeight(ensembleUrl(39, -120)) * 8 + omWeight(marineUrl()) * 8).toBeLessThan(100);
  });
});
