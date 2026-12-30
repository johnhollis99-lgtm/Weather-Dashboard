// Mountains fetchers. Open-Meteo is browser-direct through omClient.js (server
// route as network fallback only); SNOTEL (NRCS AWDB) is CORS-enabled and fetched
// from the browser; CDEC has no CORS and goes through the proxy.
// Every piece settles independently — one dead feed leaves the rest usable.

import { RESORTS, RESORT_POINTS } from '../lib/resorts.js';
import { OBS_STATIONS } from '../lib/obsStations.js';
import { LEVELS_HPA, awdbUrl, normalizeResortPoint, parseAwdb, parseCdec, resortCard, resortLevelsUrl, resortsUrl } from '../lib/mountains.js';
import { omFetch } from './omClient.js';
import { derivedSnowLevels } from '../lib/snowLevel.js';

async function getJSON(url) {
  const res = await fetch(url);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new Error(body?.error || `${res.status} for ${url}`);
  if (body?.error === true) throw new Error(body.reason || 'upstream error');
  return body;
}

const settle = async (p) => {
  try {
    return { ok: true, value: await p };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
};

const SNOTEL_IDS = Object.entries(OBS_STATIONS)
  .filter(([, s]) => s.network === 'SNOTEL')
  .map(([id]) => id);

/**
 * @param {object} o { inits: {[modelId]: initISO}, now, base }
 * @returns {Promise<{ now, cards, errors: {model?, levels?, snotel?, cdec?} }>}
 */
export async function loadMountains({ inits = {}, now = Date.now(), base = '' } = {}) {
  const [model, levels, snotel, cdec] = await Promise.all([
    settle(omFetch('resorts', resortsUrl(), { server: `${base}/api/om/registry/resorts` })),
    settle(omFetch('resortLevels', resortLevelsUrl(), { server: `${base}/api/om/registry/resort-levels` })),
    settle(getJSON(awdbUrl(SNOTEL_IDS, now))),
    settle(getJSON(`${base}/api/obs/cdec`)),
  ]);
  // Measured snow depth stands on its own: a model outage must not hide it.
  if (!model.ok && !snotel.ok && !cdec.ok) throw new Error(`model snow unavailable: ${model.error}`);

  const locs = model.ok ? (Array.isArray(model.value) ? model.value : [model.value]) : [];
  const points = {};
  RESORT_POINTS.forEach((p, i) => {
    try {
      (points[p.id] ||= {})[p.which] = normalizeResortPoint(locs[i], inits);
    } catch {
      /* that point stays undefined → the card shows its half as unavailable */
    }
  });
  const lvl = levels.ok ? (Array.isArray(levels.value) ? levels.value : [levels.value]) : [];
  const snotelObs = snotel.ok ? parseAwdb(snotel.value, now) : {};

  const cards = RESORTS.map((resort, i) => {
    let obs = null;
    const id = resort.obsStationId;
    if (id && OBS_STATIONS[id]?.network === 'SNOTEL') obs = snotelObs[id] ?? { kind: null, error: snotel.ok ? 'no data' : snotel.error };
    if (id && OBS_STATIONS[id]?.network === 'CDEC') {
      const r = cdec.ok ? cdec.value[id] : null;
      obs = r?.ok ? parseCdec(r.value, now) : { kind: null, error: r?.error || cdec.error || 'no data' };
    }
    let snowLevels = [];
    try {
      snowLevels = lvl[i] ? derivedSnowLevels(lvl[i], LEVELS_HPA).map((s) => ({ t: s.t, ft: s.ft })) : [];
    } catch {
      snowLevels = [];
    }
    const card = resortCard({ resort, base: points[resort.id]?.base, summit: points[resort.id]?.summit, snowLevels, obs, now });
    // "Off-season" claims no snow is forecast. Without a forecast, never claim it.
    return model.ok ? card : { ...card, offSeason: false };
  });

  return {
    now,
    cards,
    errors: {
      'model snow': model.ok ? null : model.error,
      levels: levels.ok ? null : levels.error,
      snotel: snotel.ok ? null : snotel.error,
      cdec: cdec.ok ? null : cdec.error,
    },
  };
}
