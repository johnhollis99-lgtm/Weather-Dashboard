// Mountains — the pure half: URL builders (shared with the proxy), the
// per-point model normalizer, and every number a resort card shows. SI inside
// (cm of snow — Open-Meteo's native snowfall unit — mm liquid, m/s, m);
// formatting in the component through units.js.

import { RESORTS, RESORT_POINTS, windHoldRisk } from './resorts.js';
import { LEVELS_HPA, LEVELS_MODEL, LEVEL_VARS, SUITE_MODELS, bestChain, pickHour, roundCoord } from './modelSuite.js';
import { HOUR_TRACE_MM } from './timingStrips.js';
import { obsStation } from './obsStations.js';

const H = 3600_000;
const FT_PER_M = 3.28084;
const MS_TO_MPH = 2.236936;
const CM_PER_IN = 2.54;

// ---------------------------------------------------------------------------
// URL builders — shared with server/index.js
// ---------------------------------------------------------------------------
// ONE multi-location request for every resort point. `elevation=` per point
// (metres) makes Open-Meteo downscale 2 m temperature to the base/summit
// height — which moves the rain/snow split and therefore `snowfall`. (GFS's
// own snowfall field does not respond to it; RRFS/HRRR/NBM/AIGFS do —
// verified 2026-12-03 at Heavenly: RRFS 15.4 cm base vs 19.0 cm summit.)
// past_days=1 → the past-24 h model estimate; forecast_days=4 → the 72 h window.
export const RESORT_VARS = [
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'temperature_2m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'snow_depth',
];

export function resortsUrl(points = RESORT_POINTS) {
  return (
    `https://api.open-meteo.com/v1/gfs?latitude=${points.map((p) => roundCoord(p.lat)).join(',')}` +
    `&longitude=${points.map((p) => roundCoord(p.lon)).join(',')}` +
    `&elevation=${points.map((p) => Math.round(p.elevationFt / FT_PER_M)).join(',')}` +
    `&hourly=${RESORT_VARS.join(',')}&models=${SUITE_MODELS.map((m) => m.id).join(',')}` +
    '&past_days=1&forecast_days=4&timeformat=unixtime&timezone=auto&wind_speed_unit=ms'
  );
}

// RRFS pressure levels at each resort's BASE (snow level is a free-atmosphere
// height; one column per resort is enough). Same derivation as the meteogram
// (snowLevel.js derivedSnowLevels). Response index i ↔ RESORTS[i].
export function resortLevelsUrl(resorts = RESORTS) {
  return (
    `https://api.open-meteo.com/v1/gfs?latitude=${resorts.map((r) => roundCoord(r.base.lat)).join(',')}` +
    `&longitude=${resorts.map((r) => roundCoord(r.base.lon)).join(',')}` +
    `&elevation=${resorts.map((r) => Math.round(r.base.elevationFt / FT_PER_M)).join(',')}` +
    `&hourly=${LEVEL_VARS.join(',')}&models=${LEVELS_MODEL}&forecast_days=4&timeformat=unixtime&timezone=auto`
  );
}
export { LEVELS_HPA };

// SNOTEL — NRCS AWDB, CORS-enabled, one request for every station. Dates are
// station-local standard time (PST for all of ours).
const pstStamp = (ms) => new Date(ms - 8 * H).toISOString().slice(0, 16).replace('T', '%20');
export function awdbUrl(triplets, now = Date.now()) {
  return (
    `https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=${triplets.join(',')}` +
    `&elements=SNWD,WTEQ&duration=HOURLY&beginDate=${pstStamp(now - 50 * H)}&endDate=${pstStamp(now + H)}`
  );
}

// CDEC JSONDataServlet (server-side only — no CORS). Dates are PST days.
const pstDay = (ms) => new Date(ms - 8 * H).toISOString().slice(0, 10);
export function cdecUrl(stationId, { durCode, sensors }, now = Date.now()) {
  return (
    `https://cdec.water.ca.gov/dynamicapp/req/JSONDataServlet?Stations=${stationId}` +
    `&SensorNums=${sensors.join(',')}&dur_code=${durCode}&Start=${pstDay(now - 3 * 86400_000)}&End=${pstDay(now + 86400_000)}`
  );
}

// ---------------------------------------------------------------------------
// Model normalizer (one location of the multi-location response)
// ---------------------------------------------------------------------------
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sumN = (a, b) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

/**
 * @returns {{ elevationM, cellLat, cellLon, utcOffsetSec, models:[{model,id,init,present,hours}] }}
 * hours[i] = { t, precip (mm), rain (mm, rain+showers), snow (cm), T (°C), gust (m/s), wdir, depthM }
 */
export function normalizeResortPoint(loc, inits = {}) {
  const h = loc?.hourly;
  if (!h?.time?.length) throw new Error('resort response has no hourly data');
  const t = h.time.map((s) => s * 1000);
  const models = SUITE_MODELS.map((m) => {
    const g = (v) => h[`${v}_${m.id}`] || [];
    const [P, R, SH, S, T, GU, WD, SD] = RESORT_VARS.map(g);
    return {
      model: m.label,
      id: m.id,
      init: inits[m.id] ?? null,
      present: RESORT_VARS.some((v) => Array.isArray(h[`${v}_${m.id}`])),
      hours: t.map((ti, i) => ({
        t: ti,
        precip: num(P[i]),
        rain: sumN(num(R[i]), num(SH[i])),
        snow: num(S[i]),
        T: num(T[i]),
        gust: num(GU[i]),
        wdir: num(WD[i]),
        depthM: num(SD[i]),
      })),
    };
  });
  return { elevationM: num(loc.elevation), cellLat: loc.latitude, cellLon: loc.longitude, utcOffsetSec: loc.utc_offset_seconds ?? 0, models };
}

/** Best-available pick for every hour (freshest of HRRR/RRFS → the other → NBM → GFS). */
export function bestRows(point) {
  const byId = Object.fromEntries(point.models.map((m) => [m.id, m]));
  const chain = bestChain(byId);
  const axis = point.models[0]?.hours.map((x) => x.t) ?? [];
  return axis.map((t, i) => ({ t, pick: pickHour(byId, t, i, chain) }));
}

// ---------------------------------------------------------------------------
// Snow totals
// ---------------------------------------------------------------------------
// best   — the freshest-run chain, hour by hour (pickHour)
// min/max — across every model that covers the WHOLE window (HRRR drops out
//           of 72 h; a partly-covered model would read low and fake a range)
export const SNOW_TRACE_CM = 0.25; // ≈ 0.1 in — below this, "no snow"

export function snowTotals(point, best, t0, t1) {
  const inWin = (x) => x.t >= t0 && x.t < t1;
  const bestHrs = best.filter(inWin);
  const bestCm = bestHrs.length && bestHrs.every((b) => b.pick?.h.snow != null) ? bestHrs.reduce((a, b) => a + b.pick.h.snow, 0) : null;
  const byModel = point.models
    .map((m) => {
      const hrs = m.hours.filter(inWin);
      const full = hrs.length > 0 && hrs.every((x) => x.snow != null);
      return { model: m.model, cm: full ? hrs.reduce((a, x) => a + x.snow, 0) : null };
    })
    .filter((m) => m.cm != null);
  const vals = byModel.map((m) => m.cm);
  return {
    bestCm,
    bestModels: [...new Set(bestHrs.map((b) => b.pick?.model).filter(Boolean))],
    minCm: vals.length ? Math.min(...vals) : null,
    maxCm: vals.length ? Math.max(...vals) : null,
    byModel,
  };
}

/** Peak best-chain gust in [t0, t1): { ms, mph, dirFrom, t, model, risk } or null. */
export function gustPeak(best, t0, t1) {
  let pk = null;
  for (const b of best) {
    if (b.t < t0 || b.t >= t1) continue;
    const g = b.pick?.h.gust;
    if (g == null) continue;
    if (!pk || g > pk.ms) pk = { ms: g, dirFrom: b.pick.h.wdir, t: b.t, model: b.pick.model };
  }
  if (!pk) return null;
  // Judged on the whole-mph number the card SHOWS, so a 34.9 mph gust never
  // reads "35 mph · LOW" beside a 35 mph threshold.
  const mph = Math.round(pk.ms * MS_TO_MPH);
  return { ...pk, mph, risk: windHoldRisk(mph) };
}

/**
 * Rain at the base: any hour in [t0, t1) where the base is WET (best-chain
 * precip ≥ the hourly trace) and the snow level stands ABOVE the base.
 * @param {Array} snowLevels derived series [{t, ft}] (RRFS wet-bulb-zero − 1,000 ft)
 * @returns {{ flag:boolean|null, firstT?, hours, maxSnowLevelFt?, reason }}
 *   flag null → could not judge (no snow-level data for the wet hours).
 */
export function rainAtBase(baseBest, snowLevels, baseFt, t0, t1) {
  const lv = new Map((snowLevels || []).filter((s) => s.ft != null).map((s) => [s.t, s.ft]));
  const wet = baseBest.filter((b) => b.t >= t0 && b.t < t1 && (b.pick?.h.precip ?? 0) >= HOUR_TRACE_MM);
  if (!wet.length) return { flag: false, hours: 0, reason: 'no precipitation at the base' };
  const judged = wet.filter((b) => lv.has(b.t));
  if (!judged.length) return { flag: null, hours: 0, reason: 'snow level unavailable for the wet hours' };
  const rainy = judged.filter((b) => lv.get(b.t) > baseFt);
  if (!rainy.length) return { flag: false, hours: 0, reason: 'snow level stays below the base while it is wet' };
  return {
    flag: true,
    firstT: rainy[0].t,
    hours: rainy.length,
    maxSnowLevelFt: Math.max(...rainy.map((b) => lv.get(b.t))),
    reason: `snow level above the base in ${rainy.length} wet hour${rainy.length === 1 ? '' : 's'}`,
  };
}

/** Cumulative best-chain snowfall (cm) per hour over [t0, t1) — the 72 h sparkline. */
export function cumulativeSnow(best, t0, t1) {
  let acc = 0;
  return best
    .filter((b) => b.t >= t0 && b.t < t1)
    .map((b) => {
      acc += b.pick?.h.snow ?? 0;
      return acc;
    });
}

/** Best-chain model snow depth (cm) at the hour containing `now`, or null. */
export function modelDepthCm(best, now) {
  let d = null;
  for (const b of best) if (b.t <= now && b.pick?.h.depthM != null) d = b.pick.h.depthM * 100;
  return d;
}

// ---------------------------------------------------------------------------
// Off-season
// ---------------------------------------------------------------------------
// Compact "off-season / no snow" card when the ground is bare AND no model
// snows at the summit in the next 72 h. Depth prefers the observation; with
// no station it falls back to model snow depth (labelled). Unknown depth is
// never treated as zero.
export const BARE_DEPTH_CM = 0.5;

export function isOffSeason({ obsDepthCm = null, modelDepthCm: md = null, next72MaxCm = null }) {
  const depth = obsDepthCm ?? md;
  if (depth == null || next72MaxCm == null) return false;
  return depth < BARE_DEPTH_CM && next72MaxCm < SNOW_TRACE_CM;
}

// ---------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------
const pstParse = (s) => {
  // "2026-12-02 14:00" (AWDB) or "2026-12-3 14:00" (CDEC) — Pacific STANDARD time.
  const m = String(s).match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + 8 * H;
};

// Latest valid value and its change over the prior 24 h (nearest reading
// within ±2 h of latest − 24 h). Series [{t, v}] in any order.
function latestAnd24h(series) {
  const s = series.filter((x) => Number.isFinite(x.t) && x.v != null).sort((a, b) => a.t - b.t);
  if (!s.length) return null;
  const last = s.at(-1);
  const target = last.t - 24 * H;
  let prev = null;
  for (const x of s) if (Math.abs(x.t - target) <= 2 * H && (!prev || Math.abs(x.t - target) < Math.abs(prev.t - target))) prev = x;
  return { v: last.v, t: last.t, change24: prev ? last.v - prev.v : null };
}

// A reading older than this is not current.
export const OBS_MAX_AGE_H = 36;

/**
 * AWDB data response → { [triplet]: obs }.
 * obs = { kind:'depth'|'swe', cm, change24Cm, asOf, sweCm? } (inches → cm)
 */
export function parseAwdb(json, now = Date.now()) {
  const out = {};
  for (const st of json || []) {
    const el = Object.fromEntries((st.data || []).map((d) => [d.stationElement?.elementCode, d.values || []]));
    const ser = (code) =>
      (el[code] || []).map((v) => ({ t: pstParse(v.date), v: typeof v.value === 'number' && v.value >= 0 ? v.value * CM_PER_IN : null }));
    out[st.stationTriplet] = pickObs(latestAnd24h(ser('SNWD')), latestAnd24h(ser('WTEQ')), now);
  }
  return out;
}

/** CDEC JSONDataServlet rows → obs (same shape). −9999 and negative depths are invalid. */
export function parseCdec(rows, now = Date.now()) {
  const ser = (sensor) =>
    (rows || [])
      .filter((r) => r.SENSOR_NUM === sensor)
      .map((r) => ({ t: pstParse(r.obsDate || r.date), v: typeof r.value === 'number' && r.value >= 0 ? r.value * CM_PER_IN : null }));
  return pickObs(latestAnd24h(ser(18)), latestAnd24h(ser(3)), now);
}

function pickObs(depth, swe, now) {
  const fresh = (x) => x && now - x.t <= OBS_MAX_AGE_H * H;
  if (fresh(depth)) return { kind: 'depth', cm: depth.v, change24Cm: depth.change24, asOf: depth.t, sweCm: fresh(swe) ? swe.v : null };
  if (fresh(swe)) return { kind: 'swe', cm: swe.v, change24Cm: swe.change24, asOf: swe.t, note: 'snow-depth sensor not reporting — showing snow water equivalent' };
  return { kind: null, cm: null, change24Cm: null, asOf: depth?.t ?? swe?.t ?? null, note: 'no current reading' };
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------
const hv = (a, b, c, d) => {
  const r = (x) => (x * Math.PI) / 180;
  const q = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(q));
};

// A station farther than this from the nearer of base/summit is "weak": its
// depth is not the resort's depth, and the card says so.
export const OBS_WEAK_MI = 3;

/** Station metadata relative to a resort: distance to the nearer of base/summit, weak flag. */
export function stationFor(resort) {
  const s = obsStation(resort.obsStationId);
  if (!s) return null;
  const distanceMi = Math.min(hv(s.lat, s.lon, resort.base.lat, resort.base.lon), hv(s.lat, s.lon, resort.summit.lat, resort.summit.lon));
  return { ...s, distanceMi, weak: distanceMi > OBS_WEAK_MI };
}

/**
 * Everything one card shows, from normalized inputs.
 * @param {object} a { resort, base, summit (normalizeResortPoint), snowLevels, obs, now }
 */
export function resortCard({ resort, base, summit, snowLevels = [], obs = null, now }) {
  const hourStart = Math.floor(now / H) * H;
  const bBest = base ? bestRows(base) : [];
  const sBest = summit ? bestRows(summit) : [];
  const win = (h) => [hourStart, hourStart + h * H];
  const pt = (point, best) =>
    point
      ? {
          next24: snowTotals(point, best, ...win(24)),
          next72: snowTotals(point, best, ...win(72)),
          past24: snowTotals(point, best, hourStart - 24 * H, hourStart),
        }
      : null;
  const station = stationFor(resort);
  const mDepth = modelDepthCm(sBest, now);
  const summitSnow = pt(summit, sBest);
  const baseSnow = pt(base, bBest);
  const next72MaxCm = summitSnow?.next72.maxCm ?? summitSnow?.next72.bestCm ?? null;
  return {
    resort,
    station,
    obs,
    base: baseSnow,
    summit: summitSnow,
    gust: gustPeak(sBest, ...win(24)),
    rainAtBase: rainAtBase(bBest, snowLevels, resort.base.elevationFt, ...win(72)),
    spark: cumulativeSnow(sBest, ...win(72)),
    modelDepthCm: mDepth,
    // Location-local clock for time labels (Open-Meteo timezone=auto, so DST is right).
    utcOffsetSec: summit?.utcOffsetSec ?? base?.utcOffsetSec ?? -8 * 3600,
    offSeason: isOffSeason({ obsDepthCm: obs?.kind === 'depth' ? obs.cm : null, modelDepthCm: station ? null : mDepth, next72MaxCm }),
  };
}
