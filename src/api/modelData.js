// Model data layer fetchers. Everything Open-Meteo here is browser-direct
// through src/api/omClient.js (per-model TTLs, persisted cache, last-good data
// on a rate limit). The Express /api/om/* routes are only the fallback for a
// network that cannot reach Open-Meteo — read omClient.js before changing that.
// NWS is browser-direct too, and App already fetches the gridpoint.

import { getGridData, getPoints } from './nws.js';
import { omFetch } from './omClient.js';
import { combinedAgreement } from '../lib/agreement.js';
import { forecastPoint } from '../lib/forecastPoint.js';
import {
  ENSEMBLE_MODELS,
  LEVELS_HPA,
  META_IDS,
  bestHourly,
  ensembleUrl,
  initsFromChips,
  levelsUrl,
  metaUrl,
  normalizeNowcast,
  normalizeSuite,
  nowcastUrl,
  runChips,
  suiteUrl,
} from '../lib/modelSuite.js';
import { derivedSnowLevels, dormantCheck, mergeSnowLevels, officialSnowLevels, passCrossings } from '../lib/snowLevel.js';
import { HOUR_TRACE_MM, dailyStrips } from '../lib/timingStrips.js';
import { mToFt } from '../lib/units.js';
import { passesNear } from '../lib/passes.js';

const q = (lat, lon) => `lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;

export const getSuiteRaw = (lat, lon) => omFetch('suite', suiteUrl(lat, lon), { server: `/api/om/suite?${q(lat, lon)}` });
export const getNowcastRaw = (lat, lon) => omFetch('nowcast', nowcastUrl(lat, lon), { server: `/api/om/nowcast?${q(lat, lon)}` });
export const getLevelsRaw = (lat, lon) => omFetch('levels', levelsUrl(lat, lon), { server: `/api/om/levels?${q(lat, lon)}` });
export const getEnsembleRaw = (lat, lon) => omFetch('ensemble', ensembleUrl(lat, lon), { server: `/api/om/ensemble?${q(lat, lon)}` });

// { [metaId]: meta.json | { error } } — every model's init time. Static files,
// one per dataset; one missing file must not hide the other chips.
export async function getModelMeta() {
  const entries = await Promise.all(
    META_IDS.map(async (id) => {
      try {
        return [id, await omFetch('meta', metaUrl(id))];
      } catch (err) {
        return [id, { error: String(err.message || err) }];
      }
    }),
  );
  if (entries.every(([, m]) => m.error)) throw new Error(entries[0][1].error);
  return Object.fromEntries(entries);
}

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
export async function loadModelDataLayer({ lat, lon }, { now = Date.now(), grid = null } = {}) {
  const [meta, suiteRaw, nowRaw, levelsRaw, ensRaw, gridRes] = await Promise.all([
    settle(getModelMeta()),
    settle(getSuiteRaw(lat, lon)),
    settle(getNowcastRaw(lat, lon)),
    settle(getLevelsRaw(lat, lon)),
    settle(getEnsembleRaw(lat, lon)),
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
