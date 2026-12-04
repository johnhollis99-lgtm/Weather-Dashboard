// Model data layer fetchers. Everything Open-Meteo here goes through the
// Express proxy (/api/om/*), which caches each upstream response for 10 min —
// Open-Meteo's fair-use terms, and the suite + ensemble are the heaviest
// requests the dashboard makes. NWS stays browser-direct (CORS-friendly, and
// App already fetches the gridpoint for other panels).
//
// `base` exists only so a Node script can point these at a running server;
// in the browser it is '' and the calls are same-origin.

import { getGridData, getPoints } from './nws.js';
import { combinedAgreement } from '../lib/agreement.js';
import { forecastPoint } from '../lib/forecastPoint.js';
import {
  ENSEMBLE_MODELS,
  LEVELS_HPA,
  bestHourly,
  initsFromChips,
  normalizeNowcast,
  normalizeSuite,
  runChips,
} from '../lib/modelSuite.js';
import { derivedSnowLevels, dormantCheck, mergeSnowLevels, officialSnowLevels, passCrossings } from '../lib/snowLevel.js';
import { HOUR_TRACE_MM, dailyStrips } from '../lib/timingStrips.js';
import { mToFt } from '../lib/units.js';
import { passesNear } from '../lib/passes.js';

async function getJSON(url) {
  const res = await fetch(url);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new Error(body?.error || `${res.status} for ${url}`);
  if (body?.error === true) throw new Error(body.reason || 'Open-Meteo error');
  return body;
}

const q = (lat, lon) => `lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;

export const getSuiteRaw = (lat, lon, base = '') => getJSON(`${base}/api/om/suite?${q(lat, lon)}`);
export const getNowcastRaw = (lat, lon, base = '') => getJSON(`${base}/api/om/nowcast?${q(lat, lon)}`);
export const getLevelsRaw = (lat, lon, base = '') => getJSON(`${base}/api/om/levels?${q(lat, lon)}`);
export const getEnsembleRaw = (lat, lon, base = '') => getJSON(`${base}/api/om/ensemble?${q(lat, lon)}`);
// { [metaId]: meta.json | { error } } — one call for every model's init time.
export const getModelMeta = (base = '') => getJSON(`${base}/api/om/meta`);

// Settle every piece independently: one failed upstream must leave the rest
// usable, and say which piece failed.
const settle = async (p) => {
  try {
    return { ok: true, value: await p };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
};

/**
 * Fetch and normalize the whole data layer for one location.
 * @returns {Promise<object>} each key is { ok, value } | { ok:false, error }
 */
export async function loadModelDataLayer({ lat, lon }, { base = '', now = Date.now(), grid = null } = {}) {
  const [meta, suiteRaw, nowRaw, levelsRaw, ensRaw, gridRes] = await Promise.all([
    settle(getModelMeta(base)),
    settle(getSuiteRaw(lat, lon, base)),
    settle(getNowcastRaw(lat, lon, base)),
    settle(getLevelsRaw(lat, lon, base)),
    settle(getEnsembleRaw(lat, lon, base)),
    // Reuse App's gridpoint when it already has one.
    grid ? { ok: true, value: grid } : settle(getPoints(lat, lon).then((p) => getGridData(p.forecastGridData))),
  ]);

  const chips = runChips(meta.ok ? meta.value : {}, now);
  const inits = initsFromChips(chips);
  const wrap = (fn) => {
    try {
      return { ok: true, value: fn() };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  };
  const from = (r, fn) => (r.ok ? wrap(() => fn(r.value)) : r);

  const suite = from(suiteRaw, (j) => normalizeSuite(j, inits));
  const nowcast = from(nowRaw, (j) => normalizeNowcast(j, inits, now));
  const official = from(gridRes, (g) => officialSnowLevels(g));
  const derived = from(levelsRaw, (j) => derivedSnowLevels(j, LEVELS_HPA));
  const locationElevationM = suite.ok ? suite.value.elevationM : levelsRaw.ok ? levelsRaw.value.elevation : null;
  const locationFt = locationElevationM != null ? mToFt(locationElevationM) : null;

  // ONE snow-level series: official where NWS publishes it; derived only where
  // it does not, and only with precipitation within ±3 h (else null + reason).
  // Wetness comes from the same freshest-run chain the strips use.
  const best = suite.ok ? bestHourly(suite.value) : [];
  const wetT = new Set(best.filter((b) => (b.pick?.h.precip ?? 0) >= HOUR_TRACE_MM).map((b) => b.t));
  const series =
    official.ok || derived.ok
      ? wrap(() =>
          mergeSnowLevels(official.ok ? official.value : [], derived.ok ? derived.value : [], {
            times: best.length ? best.map((b) => b.t) : (derived.ok ? derived.value : []).map((d) => d.t),
            wetAt: (t) => wetT.has(t),
          }),
        )
      : official;
  // Ungated twin (official else derived at every hour) — the dormant check's
  // input: a dry window must read "high", not "unknown".
  const ungated =
    official.ok || derived.ok
      ? wrap(() =>
          mergeSnowLevels(official.ok ? official.value : [], derived.ok ? derived.value : [], {
            times: best.length ? best.map((b) => b.t) : (derived.ok ? derived.value : []).map((d) => d.t),
            wetAt: () => true,
          }),
        )
      : official;
  const snowLevel = { official, derived, series, ungated };
  const levels = series.ok ? series.value.filter((p) => p.ft != null) : [];
  const passes = passesNear(lat, lon);
  const crossings = passes.length ? passCrossings(levels, { from: now }, passes) : null;
  // Default (next-48 h) window. The meteogram re-runs dormantCheck for a
  // clicked day against snowLevel.ungated.
  const dormant =
    ungated.ok && locationFt != null
      ? dormantCheck({ snowLevels: ungated.value, locationFt, t0: now })
      : { dormant: false, summary: 'Cannot assess — snow-level data unavailable.' };

  return {
    now, // the instant every piece above was computed for
    chips,
    metaError: meta.ok ? null : meta.error,
    suite,
    nowcast,
    snowLevel,
    // 'official' | 'derived' | 'mixed' — which source the shown series uses.
    snowLevelSource: (() => {
      const src = new Set(levels.map((p) => p.source));
      return src.size > 1 ? 'mixed' : (src.values().next().value ?? null);
    })(),
    passes,
    crossings,
    dormant,
    forecastPoint: forecastPoint({
      gridElevationM: gridRes.ok ? gridRes.value?.elevation?.value : null,
      locationElevationM,
    }),
    agreement: from(ensRaw, (j) => combinedAgreement(j, ENSEMBLE_MODELS)),
    strips: suite.ok ? wrap(() => dailyStrips(suite.value)) : suite,
  };
}
