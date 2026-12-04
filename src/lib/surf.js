// Surf — the pure half of the Coast section: URL builders (shared with the
// proxy), the breaking-height model, exposure, wind-vs-beach classification,
// and the buoy / tide / marine normalizers. SI inside (m, s, m/s, °C);
// formatting happens in the component through units.js.

import { OFFSHORE_IDS, OFFSHORE_POINTS, SURF_SPOTS } from './surfSpots.js';
import { roundCoord } from './modelSuite.js';

const G = 9.81;
const M_TO_FT = 3.28084;
const MS_TO_MPH = 2.236936;

// ---------------------------------------------------------------------------
// Breaking height — DERIVED
// ---------------------------------------------------------------------------
// Komar & Gaughan (1972):  Hb = 0.39 · g^0.2 · (T · H0²)^0.4      (SI: m, s)
//   H0 — deep-water wave height: Open-Meteo Marine's swell component height
//        at the spot's OFFSHORE point (unshadowed open ocean, surfSpots.js).
//        Never a nearshore cell or a nearshore buoy: those are already
//        shadowed, and the island shadow is applied here, once.
//   T  — that component's period.
// It assumes a straight, plane beach and no refraction, so it is multiplied by
// an EXPOSURE factor for the spot's geometry (below). Point/reef breaks
// (Malibu, Ventura) focus or spread energy in ways no plane-beach formula
// captures — read the result as "about this size", not a call.
//
// The RANGE: the upper bound uses H0 = Hs (significant height, the swell's
// own number); the lower bound uses the MEAN wave height of a Rayleigh sea,
// 0.64·Hs. Hb ∝ H0^0.8, so low = high × 0.64^0.8 ≈ 0.70 × high: "most waves
// … the bigger sets". Both constants tunable.
export const KG_COEFF = 0.39;
export const MEAN_TO_SIG = 0.64;

/** Komar–Gaughan breaker height (m) for deep-water height H0 (m) and period T (s). */
export function komarGaughan(H0, T) {
  if (!(H0 > 0) || !(T > 0)) return 0;
  return KG_COEFF * G ** 0.2 * (T * H0 * H0) ** 0.4;
}

// ---------------------------------------------------------------------------
// Exposure — how much of a swell reaches the spot
// ---------------------------------------------------------------------------
// Applied ONCE, to OFFSHORE (unshadowed) swell — see `offshore` in surfSpots.js.
// For one exact direction (pointExposure):
//   land     1 inside the spot's swellWindow. Beyond a headland edge the
//            swell still bends in (refraction + diffraction), fading linearly
//            to 0 over EDGE_SOFT_DEG of OFFSHORE direction. 30° is measured,
//            not guessed: on 2026-12-03 the offshore swell came from 282° and
//            the Santa Monica Bay buoy (46221), inside Point Dume's straight-
//            line shadow, recorded it arriving from 253° — turned 29°.
//            Swell travelling away from the beach (θ ≥ 90°) is always 0.
//   islands  × the transmission of the most-blocking island arc containing it:
//            ISLAND_K_NEAR within ISLAND_NEAR_MI, ISLAND_K_FAR beyond (a far
//            island's shadow is narrower than its arc and fills in by
//            diffraction). Overlaps take the minimum, never the product.
//   angle    × cos(θ)^EXPOSURE_POWER, θ = angle between the swell's FROM
//            direction and the beach's seaward normal. 0.5 = the straight-
//            contour refraction coefficient √cos θ0 (Snell; wave nearly
//            shore-normal at breaking); 1 = plain cosine (no refraction).
// A real swell is not one ray: exposureFactor averages pointExposure over
// ±SPREAD_DEG around the mean direction with triangular weights, so a swell
// near an island edge or headland is partly in, partly out — no cliffs.
// All constants hand-set, tunable.
export const EXPOSURE_POWER = 0.5;
export const SPREAD_DEG = 20;
export const ISLAND_NEAR_MI = 80;
export const ISLAND_K_NEAR = 0.3;
export const ISLAND_K_FAR = 0.6;
export const EDGE_SOFT_DEG = 30;

/** Degrees by which a direction lies outside a clockwise [from, to] window (0 inside). */
export function beyondWindow(dir, win) {
  if (inWindow(dir, win)) return 0;
  return Math.min(angleDiff(dir, win[0]), angleDiff(dir, win[1]));
}

/** Smallest absolute angle between two bearings, 0–180. */
export function angleDiff(a, b) {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

/** Is a FROM-direction inside a clockwise [from, to] window (inclusive)? Handles wrap through north. */
export function inWindow(dir, [from, to]) {
  const d = ((dir % 360) + 360) % 360;
  return from <= to ? d >= from && d <= to : d >= from || d <= to;
}

/** Island transmission for one exact direction: 1 = clear, min k of the arcs containing it. */
export function islandTransmission(dir, spot) {
  let k = 1;
  for (const a of spot.shadows || []) {
    if (inWindow(dir, [a.from, a.to])) k = Math.min(k, a.mi <= ISLAND_NEAR_MI ? ISLAND_K_NEAR : ISLAND_K_FAR);
  }
  return k;
}

/** Exposure for ONE exact direction (land edge × islands × refraction falloff). */
export function pointExposure(dirFrom, spot) {
  if (dirFrom == null || !Number.isFinite(dirFrom)) return 0;
  const land = Math.max(0, 1 - beyondWindow(dirFrom, spot.swellWindow) / EDGE_SOFT_DEG);
  if (land === 0) return 0;
  const c = Math.cos((angleDiff(dirFrom, spot.beachAzimuth) * Math.PI) / 180);
  if (c <= 0) return 0;
  return land * c ** EXPOSURE_POWER * islandTransmission(dirFrom, spot);
}

/** Exposure of a swell with mean FROM-direction dirFrom: pointExposure averaged over ±SPREAD_DEG (triangular). */
export function exposureFactor(dirFrom, spot) {
  if (dirFrom == null || !Number.isFinite(dirFrom)) return 0;
  let sum = 0;
  let wsum = 0;
  for (let d = -SPREAD_DEG; d <= SPREAD_DEG; d++) {
    const w = SPREAD_DEG + 1 - Math.abs(d);
    sum += w * pointExposure((((dirFrom + d) % 360) + 360) % 360, spot);
    wsum += w;
  }
  return sum / wsum;
}

/**
 * Breaking-height range at a spot from its swell components.
 * @param {Array<{heightM, periodS, dirFrom}>} components  primary, secondary…
 * @returns {{ lowFt, highFt, flat, governing, parts: Array<{…, exposure, highFt}> }}
 * The range is set by the component that breaks biggest after exposure;
 * components are not summed (different periods/directions arrive as separate
 * sets, not one bigger wave).
 */
export function breakingRange(components, spot) {
  const parts = (components || [])
    .filter((c) => c && c.heightM != null && c.periodS != null)
    .map((c) => {
      const exposure = exposureFactor(c.dirFrom, spot);
      const highM = komarGaughan(c.heightM, c.periodS) * exposure;
      const lowM = komarGaughan(MEAN_TO_SIG * c.heightM, c.periodS) * exposure;
      return { ...c, exposure, highFt: highM * M_TO_FT, lowFt: lowM * M_TO_FT };
    });
  if (!parts.length) return { lowFt: null, highFt: null, flat: false, governing: null, parts };
  const gov = parts.reduce((a, b) => (b.highFt > a.highFt ? b : a));
  return { lowFt: gov.lowFt, highFt: gov.highFt, flat: gov.highFt < 0.5, governing: gov, parts };
}

// ---------------------------------------------------------------------------
// Wind relative to the beach
// ---------------------------------------------------------------------------
// Offshore = blowing from land to sea, i.e. FROM the direction opposite the
// beach's seaward normal. δ = angle between the wind's FROM direction and
// (azimuth + 180°):
//   δ ≤ 45°        offshore   (inclusive)
//   δ ≥ 135°       onshore    (inclusive)
//   otherwise      cross
// Any direction under GLASSY_MPH is "glassy" — too light to texture the face.
export const GLASSY_MPH = 5;
export const OFFSHORE_MAX_DEG = 45;
export const ONSHORE_MIN_DEG = 135;

/** 'glassy' | 'offshore' | 'cross' | 'onshore' | null */
export function classifyWind(dirFrom, speedMs, beachAzimuth) {
  if (speedMs == null || !Number.isFinite(speedMs)) return null;
  if (speedMs * MS_TO_MPH < GLASSY_MPH) return 'glassy';
  if (dirFrom == null || !Number.isFinite(dirFrom)) return null;
  const d = angleDiff(dirFrom, (beachAzimuth + 180) % 360);
  if (d <= OFFSHORE_MAX_DEG) return 'offshore';
  if (d >= ONSHORE_MIN_DEG) return 'onshore';
  return 'cross';
}

// ---------------------------------------------------------------------------
// URL builders — shared with server/index.js
// ---------------------------------------------------------------------------
const latList = (pts) => pts.map((p) => roundCoord(p.lat)).join(',');
const lonList = (pts) => pts.map((p) => roundCoord(p.lon)).join(',');

export const MARINE_VARS = [
  'swell_wave_height',
  'swell_wave_period',
  'swell_wave_direction',
  'secondary_swell_wave_height',
  'secondary_swell_wave_period',
  'secondary_swell_wave_direction',
  'sea_surface_temperature',
];

/** One Marine request for the offshore points, in OFFSHORE_IDS order. */
export function marineUrl(points = OFFSHORE_IDS.map((id) => OFFSHORE_POINTS[id])) {
  return (
    `https://marine-api.open-meteo.com/v1/marine?latitude=${latList(points)}&longitude=${lonList(points)}` +
    `&hourly=${MARINE_VARS.join(',')}&forecast_days=4&timeformat=unixtime&timezone=America%2FLos_Angeles&cell_selection=sea`
  );
}

// Spot wind from RRFS (the CONUS 3 km model the rest of the app leads with).
export const SPOT_WIND_MODEL = 'ncep_rrfs_conus';
export function spotWindUrl(spots = SURF_SPOTS) {
  return (
    `https://api.open-meteo.com/v1/gfs?latitude=${latList(spots)}&longitude=${lonList(spots)}` +
    `&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&models=${SPOT_WIND_MODEL}` +
    `&forecast_days=4&timeformat=unixtime&timezone=auto&wind_speed_unit=ms`
  );
}

// CO-OPS: GMT so parsing never depends on the browser's zone.
const COOPS = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
export function tideUrl(stationId, interval, now = Date.now()) {
  return (
    `${COOPS}?station=${stationId}&product=predictions&datum=MLLW&interval=${interval}` +
    `&units=metric&time_zone=gmt&format=json&application=wx-dashboard` +
    `&begin_date=${ymd(now - 86400_000)}&end_date=${ymd(now + 2 * 86400_000)}`
  );
}

export const ndbcUrl = (buoyId) => `https://www.ndbc.noaa.gov/data/realtime2/${buoyId}.txt`;

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * One location of the Marine response → hourly swell components.
 * hours[i] = { t, primary:{heightM,periodS,dirFrom}, secondary:{…}, sstC }
 */
export function normalizeMarine(loc) {
  const h = loc?.hourly;
  if (!h?.time?.length) throw new Error('marine response has no hourly data');
  const g = (k, i) => num(h[k]?.[i]);
  return {
    cellLat: loc.latitude,
    cellLon: loc.longitude,
    utcOffsetSec: loc.utc_offset_seconds ?? 0,
    hours: h.time.map((s, i) => ({
      t: s * 1000,
      primary: { heightM: g('swell_wave_height', i), periodS: g('swell_wave_period', i), dirFrom: g('swell_wave_direction', i) },
      secondary: { heightM: g('secondary_swell_wave_height', i), periodS: g('secondary_swell_wave_period', i), dirFrom: g('secondary_swell_wave_direction', i) },
      sstC: g('sea_surface_temperature', i),
    })),
  };
}

/** The hour containing `now` (or the nearest one), from an array of {t}. */
export function hourAt(hours, now) {
  if (!hours?.length) return null;
  let best = hours[0];
  for (const h of hours) if (h.t <= now) best = h;
  return best;
}

/** One location of the spot-wind response → hourly { t, wspd (m/s), wdir, gust }. */
export function normalizeSpotWind(loc) {
  const h = loc?.hourly;
  if (!h?.time?.length) throw new Error('wind response has no hourly data');
  return h.time.map((s, i) => ({
    t: s * 1000,
    wspd: num(h.wind_speed_10m?.[i]),
    wdir: num(h.wind_direction_10m?.[i]),
    gust: num(h.wind_gusts_10m?.[i]),
  }));
}

// A buoy reading older than this is not "observed now".
export const BUOY_MAX_AGE_H = 3;

/**
 * NDBC realtime2 standard-meteorological text → newest-first rows.
 * Columns are found by header name, never by position; "MM" = missing → null.
 * Times are UTC. Returns [{ t, wvhtM, dpdS, apdS, mwdDeg, wtmpC }].
 */
export function parseNdbc(text) {
  const lines = String(text || '').split(/\r?\n/).filter(Boolean);
  const head = lines.find((l) => l.startsWith('#YY'));
  if (!head) return [];
  const cols = head.replace(/^#/, '').trim().split(/\s+/);
  const ix = (n) => cols.indexOf(n);
  const v = (parts, n) => {
    const k = ix(n);
    if (k < 0) return null;
    const s = parts[k];
    if (s == null || s === 'MM') return null;
    const x = Number(s);
    return Number.isFinite(x) ? x : null;
  };
  return lines
    .filter((l) => !l.startsWith('#'))
    .map((l) => {
      const p = l.trim().split(/\s+/);
      const t = Date.UTC(+p[ix('YY')], +p[ix('MM')] - 1, +p[ix('DD')], +p[ix('hh')], +p[ix('mm')]);
      return { t, wvhtM: v(p, 'WVHT'), dpdS: v(p, 'DPD'), apdS: v(p, 'APD'), mwdDeg: v(p, 'MWD'), wtmpC: v(p, 'WTMP') };
    })
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => b.t - a.t);
}

/**
 * The latest observation for a spot: the first buoy in preference order whose
 * newest valid wave row is ≤ BUOY_MAX_AGE_H old. Water temp comes from the
 * same buoy's newest valid WTMP (it can be missing while waves are not).
 * @param {object} rowsById { [buoyId]: parseNdbc(...) | null }
 * @returns {{ buoyId, t, wvhtM, dpdS, mwdDeg, wtmpC, skipped:Array<{buoyId, reason}> } | { buoyId:null, skipped }}
 */
export function pickBuoy(rowsById, buoyIds, now = Date.now()) {
  const skipped = [];
  for (const id of buoyIds) {
    const rows = rowsById?.[id];
    if (!rows?.length) {
      skipped.push({ buoyId: id, reason: 'no data' });
      continue;
    }
    const wave = rows.find((r) => r.wvhtM != null);
    if (!wave) {
      skipped.push({ buoyId: id, reason: 'wave height missing (MM)' });
      continue;
    }
    if (now - wave.t > BUOY_MAX_AGE_H * 3600_000) {
      skipped.push({ buoyId: id, reason: `latest wave reading ${Math.round((now - wave.t) / 3600_000)} h old` });
      continue;
    }
    const temp = rows.find((r) => r.wtmpC != null && now - r.t <= BUOY_MAX_AGE_H * 3600_000);
    return { buoyId: id, t: wave.t, wvhtM: wave.wvhtM, dpdS: wave.dpdS, apdS: wave.apdS, mwdDeg: wave.mwdDeg, wtmpC: temp?.wtmpC ?? null, skipped };
  }
  return { buoyId: null, skipped };
}

const coopsT = (s) => Date.parse(`${s.replace(' ', 'T')}:00Z`); // "2026-12-03 05:10" GMT

/** CO-OPS hilo predictions → [{ t, m, type:'H'|'L' }]. Throws on a CO-OPS error body. */
export function parseTideEvents(json) {
  if (json?.error) throw new Error(json.error.message || 'CO-OPS error');
  return (json?.predictions || []).map((p) => ({ t: coopsT(p.t), m: Number(p.v), type: p.type })).filter((e) => Number.isFinite(e.t));
}

/** CO-OPS hourly predictions → [{ t, m }]. */
export function parseTideCurve(json) {
  if (json?.error) throw new Error(json.error.message || 'CO-OPS error');
  return (json?.predictions || []).map((p) => ({ t: coopsT(p.t), m: Number(p.v) })).filter((e) => Number.isFinite(e.t) && Number.isFinite(e.m));
}

/** Next high and next low after `now`. */
export function nextTides(events, now = Date.now()) {
  const fut = (events || []).filter((e) => e.t > now).sort((a, b) => a.t - b.t);
  return { high: fut.find((e) => e.type === 'H') || null, low: fut.find((e) => e.type === 'L') || null };
}

/** Values within [t0, t1) — for the 24 h tide and 72 h swell sparklines. */
export const windowed = (rows, t0, t1) => (rows || []).filter((r) => r.t >= t0 && r.t < t1);
