// Snow level — official (NWS gridpoint) and derived (wet-bulb zero from RRFS
// pressure levels), plus the questions asked of it: when does it fall below a
// given elevation, and is the whole thing dormant?
//
// Pure. Physics in SI (°C, hPa, m); snow levels are carried in FEET because
// that is the unit every comparison here is made in (pass elevations in
// passes.js are feet), and converting back and forth would only add rounding.

import { saturationVaporPressure } from './soundingMath.js';
import { mToFt } from './units.js';
import { passesByElevation } from './passes.js';

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

// Snow level = wet-bulb-zero height − this. Snow survives a few hundred metres
// of falling through above-freezing wet-bulb air before it fully melts; the
// operational rule of thumb puts the snow level roughly 1,000 ft below the WBZ
// (heavier rates drag it lower, light rates less). One constant, tunable here.
export const SNOW_LEVEL_OFFSET_FT = 1000;

// Dormant when the lowest snow level in the window stays at least this far
// above the location AND nothing measurable falls in the window.
export const DORMANT_MARGIN_FT = 3000;
export const DORMANT_WINDOW_H = 48;
// "Measurable" — the NWS 0.01 in threshold.
export const MEASURABLE_MM = 0.254;

// ---------------------------------------------------------------------------
// Wet-bulb temperature
// ---------------------------------------------------------------------------

// Psychrometer coefficient for a ventilated (Assmann) psychrometer, WMO-No. 8:
// A = 6.53e-4 (1 + 0.000944 Tw) K⁻¹.
const psychA = (twC) => 6.53e-4 * (1 + 0.000944 * twC);

/**
 * Wet-bulb temperature from the psychrometric equation, solved by bisection:
 *   e = es(Tw) − A·p·(T − Tw)
 * with es from Bolton (1980). Pressure-aware, which matters here: the same T
 * and RH give a LOWER wet bulb at 700 hPa than at 1000 hPa, and snow levels
 * live between those two.
 * @param {number} tC   air temperature, °C
 * @param {number} rh   relative humidity, % (0–100)
 * @param {number} pHpa pressure, hPa
 * @returns {number|null} Tw, °C
 */
export function wetBulb(tC, rh, pHpa = 1013.25) {
  if (![tC, rh, pHpa].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const r = Math.min(100, Math.max(0.1, rh));
  const e = (r / 100) * saturationVaporPressure(tC);
  // f(Tw) is monotonic increasing in Tw, negative at the dewpoint side and
  // ≥ 0 at Tw = T (because e ≤ es(T)), so [T − 60, T] brackets the root.
  const f = (tw) => saturationVaporPressure(tw) - psychA(tw) * pHpa * (tC - tw) - e;
  let lo = tC - 60;
  let hi = tC;
  if (f(hi) <= 0) return tC; // saturated
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Wet-bulb zero
// ---------------------------------------------------------------------------

/**
 * Height where the wet-bulb temperature crosses 0 °C, linearly interpolated in
 * height between the bracketing levels.
 * @param {Array<{zM:number, twC:number}>} levels any order; nulls ignored
 * @returns {{ wbzM: number|null, state: 'crossing'|'below-surface'|'above-top'|'no-data' }}
 *
 * Scans TOP-DOWN and takes the first (i.e. highest) crossing from Tw ≤ 0 above
 * to Tw > 0 below. With a warm nose aloft over a cold surface layer that is
 * the top of the warm nose — where falling snow starts to melt — which is the
 * conservative answer for "where does it stop being snow".
 */
export function wetBulbZero(levels) {
  const L = levels.filter((l) => l && Number.isFinite(l.zM) && Number.isFinite(l.twC)).sort((a, b) => b.zM - a.zM);
  if (L.length < 2) return { wbzM: null, state: 'no-data' };
  for (let i = 0; i < L.length - 1; i++) {
    const hi = L[i];
    const lo = L[i + 1];
    if (hi.twC <= 0 && lo.twC > 0) {
      const wbzM = lo.zM + ((0 - lo.twC) * (hi.zM - lo.zM)) / (hi.twC - lo.twC);
      return { wbzM, state: 'crossing' };
    }
  }
  if (L.every((l) => l.twC <= 0)) return { wbzM: null, state: 'below-surface' };
  return { wbzM: null, state: 'above-top' };
}

/**
 * Derived snow-level series from an RRFS pressure-level response
 * (single-model, unsuffixed keys; timeformat=unixtime).
 * @returns Array<{ t, ft, wbzFt, state, bound, source:'derived' }>
 *
 * Each hour's column is the 2 m surface point (at the response's model-terrain
 * elevation) plus every pressure level that is above ground — levels with
 * p ≥ surface pressure, or a height at/below the surface, are extrapolated
 * fiction and are dropped.
 *
 * When the whole column is at or below 0 °C wet-bulb the WBZ is "below the
 * surface": ft is then reported as (surface − offset) with bound 'at-or-below',
 * so comparisons against higher elevations still read correctly.
 */
export function derivedSnowLevels(json, levelsHpa) {
  const h = json?.hourly;
  if (!h?.time?.length) return [];
  const sfcZ = Number.isFinite(json.elevation) ? json.elevation : null;
  return h.time.map((s, i) => {
    const t = s * 1000;
    const sp = h.surface_pressure?.[i];
    const col = [];
    if (sfcZ != null) {
      const tw = wetBulb(h.temperature_2m?.[i], h.relative_humidity_2m?.[i], sp);
      if (tw != null) col.push({ zM: sfcZ + 2, twC: tw });
    }
    for (const p of levelsHpa) {
      const z = h[`geopotential_height_${p}hPa`]?.[i];
      if (z == null || (sp != null && p >= sp) || (sfcZ != null && z <= sfcZ + 2)) continue;
      const tw = wetBulb(h[`temperature_${p}hPa`]?.[i], h[`relative_humidity_${p}hPa`]?.[i], p);
      if (tw != null) col.push({ zM: z, twC: tw });
    }
    const { wbzM, state } = wetBulbZero(col);
    if (state === 'crossing') {
      const wbzFt = mToFt(wbzM);
      return { t, ft: wbzFt - SNOW_LEVEL_OFFSET_FT, wbzFt, state, bound: 'value', source: 'derived' };
    }
    if (state === 'below-surface' && sfcZ != null) {
      return { t, ft: mToFt(sfcZ) - SNOW_LEVEL_OFFSET_FT, wbzFt: null, state, bound: 'at-or-below', source: 'derived' };
    }
    return { t, ft: null, wbzFt: null, state, bound: null, source: 'derived' };
  });
}

// ---------------------------------------------------------------------------
// Official (NWS)
// ---------------------------------------------------------------------------

// ISO-8601 duration (the subset NWS emits: PnDTnHnM) → ms.
export function isoDurationMs(d) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(String(d));
  if (!m) return null;
  const [, D = 0, H = 0, M = 0] = m;
  return ((+D * 24 + +H) * 60 + +M) * 60_000;
}

/**
 * NWS gridpoint snowLevel (metres, interval-valued) → feet, one entry per
 * NWS interval (3-hourly in practice).
 * @param {object} gridProps forecastGridData `properties`
 * @returns Array<{ t, endT, ft, source:'official' }>
 */
export function officialSnowLevels(gridProps) {
  const sl = gridProps?.snowLevel;
  if (!sl?.values?.length) return [];
  const toFt = /ft|foot/i.test(sl.uom || '') ? (v) => v : mToFt; // NWS sends wmoUnit:m
  return sl.values
    .map((v) => {
      const [start, dur] = String(v.validTime).split('/');
      const t = Date.parse(start);
      const ms = isoDurationMs(dur);
      if (!Number.isFinite(t) || typeof v.value !== 'number') return null;
      return { t, endT: ms != null ? t + ms : null, ft: toFt(v.value), source: 'official' };
    })
    .filter(Boolean)
    .sort((a, b) => a.t - b.t);
}

/** Value of an interval/point series at time t (interval covering t, else nearest ≤ 90 min). */
export function valueAt(series, t) {
  let best = null;
  let bestD = Infinity;
  for (const s of series) {
    if (s.ft == null) continue;
    if (s.endT != null && t >= s.t && t < s.endT) return s;
    const d = Math.abs(s.t - t);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return bestD <= 90 * 60_000 ? best : null;
}

/**
 * VALIDATION ONLY — never rendered. Official and derived side by side at the
 * official interval starts, for checking the wet-bulb solver against NWS in
 * tests. The UI shows mergeSnowLevels(), where the two are never peers.
 * @returns Array<{ t, officialFt, derivedFt, diffFt, derivedBound }>
 */
export function compareSnowLevels(official, derived, { from = -Infinity, to = Infinity } = {}) {
  return official
    .filter((o) => o.t >= from && o.t < to)
    .map((o) => {
      const d = valueAt(derived, o.t);
      return {
        t: o.t,
        officialFt: o.ft,
        derivedFt: d?.ft ?? null,
        diffFt: d?.ft != null ? d.ft - o.ft : null,
        derivedBound: d?.bound ?? null,
      };
    });
}

// ---------------------------------------------------------------------------
// The one snow-level series the UI shows
// ---------------------------------------------------------------------------

// Derived values are only worth showing when something is falling through the
// column: a wet-bulb-zero height on a dry day describes no rain/snow line.
export const DERIVED_PRECIP_WINDOW_H = 3;

/** The official interval covering t (no nearest-neighbour slack — "missing" means missing). */
const officialAt = (official, t) => official.find((o) => o.ft != null && t >= o.t && t < (o.endT ?? o.t + 3600_000)) || null;

/**
 * Merge official and derived into ONE hourly series. Official is the value
 * wherever NWS publishes one; derived only fills hours official does not
 * cover, and only when precipitation falls within ±3 h. The two are never
 * returned side by side for the same hour, so no view can present them as
 * peers.
 *
 * @param {Array} official  officialSnowLevels(...)
 * @param {Array} derived   derivedSnowLevels(...)
 * @param {object} o
 * @param {number[]} o.times      hourly axis (epoch ms)
 * @param {(t:number)=>boolean} o.wetAt  is there precipitation at hour t?
 * @returns Array<{ t, ft, source:'official'|'derived'|null, bound?, reason? }>
 *   ft null → reason says why ('no precipitation within ±3 h' | 'no official value; derived unavailable').
 */
export function mergeSnowLevels(official, derived, { times, wetAt }) {
  const win = DERIVED_PRECIP_WINDOW_H * 3600_000;
  const dByT = new Map((derived || []).map((d) => [d.t, d]));
  return times.map((t) => {
    const o = officialAt(official || [], t);
    if (o) return { t, ft: o.ft, source: 'official' };
    const d = dByT.get(t);
    if (!d || d.ft == null) return { t, ft: null, source: null, reason: 'no official value; derived unavailable' };
    let wet = false;
    for (let k = -win; k <= win && !wet; k += 3600_000) wet = wetAt(t + k);
    if (!wet) return { t, ft: null, source: 'derived', reason: `no precipitation within ±${DERIVED_PRECIP_WINDOW_H} h` };
    return { t, ft: d.ft, source: 'derived', bound: d.bound };
  });
}

// ---------------------------------------------------------------------------
// Crossing ("echo") helper
// ---------------------------------------------------------------------------

/**
 * First time the snow level is below `elevationFt`, scanning from `from`.
 * @returns {{ t:number, ft:number, alreadyBelow:boolean } | null}
 *   alreadyBelow — the first valid point in the window is already below (the
 *   snow level is not "falling to" the elevation; it is there now).
 *   null — it never gets below in the series.
 */
export function firstBelow(series, elevationFt, { from = -Infinity } = {}) {
  const pts = series.filter((s) => s.ft != null && (s.endT ?? s.t) > from).sort((a, b) => a.t - b.t);
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].ft < elevationFt) return { t: pts[i].t, ft: pts[i].ft, alreadyBelow: i === 0 };
  }
  return null;
}

/**
 * firstBelow for each pass — reference elevations come from passes.js and
 * nowhere else. Ordered low → high (the order a falling snow level meets them).
 * @param {Array} [passes] defaults to every pass; pass passesNear(lat, lon) for
 *                         the ones relevant to the picked location.
 */
export function passCrossings(series, opts, passes = passesByElevation()) {
  return passes.map((p) => ({
    id: p.id,
    name: p.displayName,
    route: p.route,
    elevationFt: p.elevationFt,
    distanceMi: p.distanceMi ?? null,
    crossing: firstBelow(series, p.elevationFt, opts),
  }));
}

// ---------------------------------------------------------------------------
// Dormant
// ---------------------------------------------------------------------------

/**
 * Nothing snow-related worth showing for the next 48 h?
 *
 * Dormant iff BOTH hold over [now, now + 48 h):
 *   1. the LOWEST snow level stays > location elevation + 3,000 ft, and
 *   2. NO model in the suite totals measurable precipitation (≥ 0.01 in).
 * The precip test is "no model", not "the best model": one model producing a
 * storm is enough to keep the snow layer awake.
 *
 * @param {object} a
 * @param {Array}  a.snowLevels   official preferred, else derived ({t, ft, endT?})
 * @param {Array}  a.suiteModels  normalizeSuite(...).models
 * @param {number} a.locationFt
 * @param {number} a.now
 * @returns {{ dormant:boolean, summary:string, minSnowLevelFt:number|null, maxPrecipMm:number|null, wetModel?:string }}
 */
export function dormantCheck({ snowLevels, suiteModels, locationFt, now }) {
  const end = now + DORMANT_WINDOW_H * 3600_000;
  const inWin = (s) => (s.endT ?? s.t + 1) > now && s.t < end;
  const levels = (snowLevels || []).filter((s) => s.ft != null && inWin(s));
  const minSnowLevelFt = levels.length ? Math.min(...levels.map((s) => s.ft)) : null;

  let maxPrecipMm = null;
  let wetModel;
  for (const m of suiteModels || []) {
    const hrs = m.hours.filter((h) => h.t >= now && h.t < end && h.precip != null);
    if (!hrs.length) continue;
    const tot = hrs.reduce((a, h) => a + h.precip, 0);
    if (maxPrecipMm == null || tot > maxPrecipMm) {
      maxPrecipMm = tot;
      wetModel = m.model;
    }
  }

  const fmtFt = (v) => `${Math.round(v / 100) * 100}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (minSnowLevelFt == null || maxPrecipMm == null) {
    return { dormant: false, summary: 'Cannot assess — snow-level or precipitation data unavailable.', minSnowLevelFt, maxPrecipMm };
  }
  const highEnough = minSnowLevelFt > locationFt + DORMANT_MARGIN_FT;
  const dry = maxPrecipMm < MEASURABLE_MM;
  if (highEnough && dry) {
    return {
      dormant: true,
      summary:
        `Quiet: the snow level stays at or above ${fmtFt(minSnowLevelFt)} ft ` +
        `(${fmtFt(minSnowLevelFt - locationFt)} ft above here) and no model shows measurable precipitation in the next 48 h.`,
      minSnowLevelFt,
      maxPrecipMm,
    };
  }
  const why = [];
  if (!highEnough) {
    why.push(
      minSnowLevelFt <= locationFt
        ? `snow level falls to ${fmtFt(minSnowLevelFt)} ft, below this location (${fmtFt(locationFt)} ft)`
        : `snow level falls to ${fmtFt(minSnowLevelFt)} ft, only ${fmtFt(minSnowLevelFt - locationFt)} ft above this location ` +
            `(quiet needs > ${fmtFt(DORMANT_MARGIN_FT)})`,
    );
  }
  if (!dry) why.push(`${wetModel} totals ${(maxPrecipMm / 25.4).toFixed(2)} in of precipitation in 48 h`);
  return { dormant: false, summary: `Active: ${why.join('; ')}.`, minSnowLevelFt, maxPrecipMm, wetModel };
}
