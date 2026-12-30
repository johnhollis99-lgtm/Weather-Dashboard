// One client for every Open-Meteo call the dashboard makes.
//
// WHY THIS EXISTS (2026-12-30 outage). Open-Meteo's free tier allows 10,000
// *weighted* calls per day PER IP ADDRESS. A request weighs
// locations × (variables × models ÷ 10) × (days ÷ 7), so the resort table alone
// costs ~72. The suite, nowcast, levels, resort and spot-wind requests all went
// out from the Render server every 10 minutes: ~133 calls a cycle, ~19,000 a
// day. One tab left open spent the whole allowance in ~12.5 h, and Render's
// free tier shares its outbound IP with other apps on top of that. Every panel
// behind the proxy then failed with "Daily API request limit exceeded" while
// the browser-direct panels beside them kept working.
//
// So:
//  1. Browser-direct, on the viewer's own IP. Open-Meteo sends CORS headers.
//  2. TTLs matched to how often each model actually updates (OM_TTL_MIN), kept
//     in localStorage so a page reload costs nothing. Budgeted in
//     omClient.test.js: the whole dashboard must stay under half the allowance.
//  3. On a rate-limit answer we STOP asking that host for a while and show the
//     last good data, labelled. We do not re-send the request by another route:
//     a 429 means "slow down", not "come from a different address".
//  4. The server route is only for an unreachable Open-Meteo (a network filter,
//     an ad blocker), where the request never arrived.
//
// Storage: keys are prefixed `wx-om:`. Conductor serves this app same-origin,
// so the prefix is what keeps us out of the host's keys. Never clear() storage.

export const OM_TTL_MIN = {
  suite: 30, //          HRRR / NBM advance hourly
  meta: 30, //           same as suite, so run chips describe the data on screen
  nowcast: 20,
  levels: 60, //         RRFS: a new run every 6 h
  ensemble: 180, //      GEFS / AIGEFS: every 6 h
  resorts: 60, //        the heaviest request in the app (~72 calls)
  resortLevels: 180,
  spotWind: 60,
  marine: 180,
  gfs: 30,
  sounding: 60,
  airQuality: 60,
};

// A forecast this old is still worth showing (labelled) when nothing newer can
// be had. Past this it is not a forecast for now any more.
export const MAX_STALE_MS = 12 * 3600_000;
const PREFIX = 'wx-om:';
const MAX_ENTRIES = 40;
const TIMEOUT_MS = 25_000;

const mem = new Map(); //      key -> { at, body }
const inflight = new Map(); // key -> promise
const pausedUntil = new Map(); // host -> epoch ms
const stale = new Map(); //    kind -> { at, reason }  (what is on screen past its TTL)

const store = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage blocked: memory cache still works
  }
};

function readCache(key) {
  if (mem.has(key)) return mem.get(key);
  try {
    const raw = store()?.getItem(PREFIX + key);
    if (!raw) return null;
    const hit = JSON.parse(raw);
    if (!Number.isFinite(hit?.at) || hit.body == null) return null;
    mem.set(key, hit);
    return hit;
  } catch {
    return null;
  }
}

function ourKeys(ls) {
  const out = [];
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (k?.startsWith(PREFIX)) out.push(k);
  }
  return out;
}

function writeCache(key, hit) {
  mem.delete(key);
  mem.set(key, hit);
  if (mem.size > MAX_ENTRIES) mem.delete(mem.keys().next().value);
  const ls = store();
  if (!ls) return;
  const text = JSON.stringify(hit);
  try {
    // `at` is the first field, so entries can be aged without parsing the body.
    const aged = ourKeys(ls)
      .filter((k) => k !== PREFIX + key)
      .map((k) => [k, Number(/^\{"at":(\d+)/.exec(ls.getItem(k) || '')?.[1] ?? 0)])
      .sort((a, b) => a[1] - b[1]);
    while (aged.length && (aged.length >= MAX_ENTRIES || aged[0][1] < Date.now() - MAX_STALE_MS)) ls.removeItem(aged.shift()[0]);
    for (;;) {
      try {
        ls.setItem(PREFIX + key, text);
        return;
      } catch {
        if (!aged.length) return; // full with other apps' data: memory only
        ls.removeItem(aged.shift()[0]);
      }
    }
  } catch {
    /* memory cache still holds it */
  }
}

class RateLimited extends Error {}

/** How long to leave a host alone after it says we are over a limit. */
export function pauseMsFor(reason) {
  if (/minut/i.test(reason)) return 90_000;
  if (/hour/i.test(reason)) return 20 * 60_000;
  return 60 * 60_000; // daily (or unspecified): look again once an hour
}

async function getJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await r.json().catch(() => null);
  if (r.status === 429) throw new RateLimited(body?.reason || (typeof body?.error === 'string' && body.error) || 'request limit exceeded');
  if (!r.ok || body == null || body.error) {
    const e = new Error(body?.reason || (typeof body?.error === 'string' && body.error) || `Open-Meteo returned ${r.status}`);
    e.answered = true; // the server replied; another route would say the same
    throw e;
  }
  return body;
}

/**
 * Fetch JSON from Open-Meteo through the shared cache.
 * @param {string} kind  key of OM_TTL_MIN; also the label for a stale notice
 * @param {string} url   full Open-Meteo URL (browser-direct)
 * @param {object} [o]   { server: same-origin fallback route, now }
 */
export async function omFetch(kind, url, { server = null, now = Date.now() } = {}) {
  const ttl = OM_TTL_MIN[kind] * 60_000;
  if (!Number.isFinite(ttl)) throw new Error(`omFetch: no TTL for "${kind}"`);
  const hit = readCache(url);
  if (hit && now - hit.at < ttl) {
    stale.delete(kind);
    return hit.body;
  }
  if (inflight.has(url)) return inflight.get(url);

  const host = new URL(url).host;
  const p = (async () => {
    try {
      if ((pausedUntil.get(host) ?? 0) > now) throw new RateLimited('request limit reached');
      let body;
      try {
        body = await getJSON(url);
      } catch (err) {
        if (err instanceof RateLimited) {
          pausedUntil.set(host, now + pauseMsFor(err.message));
          throw err;
        }
        if (err.answered || !server) throw err;
        body = await getJSON(server); // never reached Open-Meteo: try our own server
      }
      writeCache(url, { at: now, body });
      stale.delete(kind);
      return body;
    } catch (err) {
      const limited = err instanceof RateLimited;
      if (hit && now - hit.at < MAX_STALE_MS) {
        stale.set(kind, { at: hit.at, reason: limited ? 'limit' : 'unreachable' });
        return hit.body;
      }
      stale.delete(kind);
      throw new Error(
        limited
          ? 'Open-Meteo’s free request limit is used up for this connection. It resets daily; this panel retries by itself.'
          : `Open-Meteo: ${err?.message || err}`,
      );
    } finally {
      inflight.delete(url);
    }
  })();
  inflight.set(url, p);
  return p;
}

/** What is being shown past its refresh time: { oldestAt, limited, kinds } | null. */
export function omStaleNotice() {
  if (!stale.size) return null;
  const v = [...stale.values()];
  return { oldestAt: Math.min(...v.map((s) => s.at)), limited: v.some((s) => s.reason === 'limit'), kinds: [...stale.keys()] };
}

/** Weighted cost of one Open-Meteo request (their published formula, conservative 7-day step). */
export function omWeight(url) {
  const q = new URL(url).searchParams;
  const n = (k) => (q.get(k) || '').split(',').filter(Boolean).length;
  const vars = (n('hourly') + n('minutely_15')) * Math.max(1, n('models'));
  const days = Number(q.get('forecast_days') || 1) + Number(q.get('past_days') || 0);
  return Math.max(1, n('latitude')) * Math.max(1, vars / 10) * Math.max(1, days / 7);
}

/** Test hook. */
export function _resetOmClient() {
  mem.clear();
  inflight.clear();
  pausedUntil.clear();
  stale.clear();
}
