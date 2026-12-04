// Surf — the pure half of the Coast section: URL builders (shared with the
// proxy), the breaking-height model, exposure, wind-vs-beach classification,
// and the buoy / tide / marine normalizers. SI inside (m, s, m/s, °C);
// formatting happens in the component through units.js.

import { OFFSHORE_IDS, OFFSHORE_POINTS, SURF_SPOTS } from './surfSpots.js';
import { roundCoord } from './modelSuite.js';
import { officialPeak } from './srf.js';
import { compass8 as dir8 } from './units.js';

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
// Card hierarchy — NWS official is the anchor
// ---------------------------------------------------------------------------
// While the NWS Surf Zone Forecast (srf.js) has a number for a period, that
// number is the headline and the derived model says only WHICH WAY it is
// heading (trend + sparkline). Past the SRF's last period, the derived range
// is shown CALIBRATED to NWS: × (official midpoint ÷ derived midpoint) for
// the latest period both cover, factor clipped to [CALIB_MIN, CALIB_MAX]. Both
// sides describe the period's upper end: officialPeak (srf.js) for NWS, the
// CALIB_QUANTILE (P75) of the hourly derived midpoints inside the window for
// the model — NOT the single peak hour: MFWAM's secondary-swell slot swaps
// between systems and the hourly interpolation sweeps its direction through
// angles no swell has (2026-12-05 live: 338° → 5° → 63° → 121° → 179° in four
// hours), so one hour can spike a sheltered spot for no reason. A quantile
// ignores spikes and dropouts shorter than a quarter of the window. Past the
// horizon, each local day's range is the same quantile of its hourly lows/highs.
// GUARDS — calibration is withheld (no ft number; trend arrow + "Model
// unreliable here for this swell; see NWS when issued.") when:
//   • the RAW factor falls outside [CALIB_RAW_MIN, CALIB_RAW_MAX]: a model
//     that is off by more than ×2 at this spot does not know the spot for this
//     swell, and multiplying its numbers does not make them right (2026-12-03:
//     Santa Monica raw ×4.3, Ventura ×5.4 — both on a W–NW swell the plane-beach
//     exposure barely sees);
//   • the swell REGIME changes: a day past the horizon whose primary swell comes
//     from more than REGIME_DEG away from the calibration period's (circular
//     means of the hourly primary-swell direction). A factor learnt on a W swell
//     says nothing about a S swell at the same beach.
// The [CALIB_MIN, CALIB_MAX] clip stays as a last safety net; inside the raw
// band it can no longer bind.
// A derived midpoint under CALIB_FLOOR_FT means the model barely sees surf at
// the spot (Malibu on a W swell): a ratio off that is noise, so no calibration
// — the card shows the spot's exposure note instead. All constants tunable.
export const CALIB_MIN = 0.5;
export const CALIB_MAX = 3;
export const CALIB_FLOOR_FT = 0.5;
export const CALIB_QUANTILE = 0.75;
export const CALIB_RAW_MIN = 0.5;
export const CALIB_RAW_MAX = 2.0;
export const REGIME_DEG = 30;
export const UNRELIABLE_NOTE = 'Model unreliable here for this swell; see NWS when issued.';
// Trend: mean derived midpoint over the next TREND_NOW_H hours vs the same
// span a day later. building ≥ ×TREND_RATIO and +TREND_MIN_FT; fading the
// mirror; else steady. The whole 72 h under FLAT_FT → 'flat'.
export const TREND_NOW_H = 12;
export const TREND_AHEAD_H = 24;
export const TREND_RATIO = 1.25;
export const TREND_MIN_FT = 0.5;
export const FLAT_FT = 0.5;
// Exposure note: the arc of offshore directions whose exposure is at least
// NOTE_ARC_FRAC of the spot's best; a swell is "mostly blocked" under
// NOTE_BLOCKED, "partly blocked" under NOTE_PARTLY.
export const NOTE_ARC_FRAC = 0.6;
export const NOTE_BLOCKED = 0.25;
export const NOTE_PARTLY = 0.6;

/** Hourly derived breaking range over the marine series → [{ t, lowFt, highFt, midFt, dirFrom (primary swell) }]. */
export function breakSeries(hours, spot) {
  return (hours || []).map((h) => {
    const b = breakingRange([h.primary, h.secondary], spot);
    const lowFt = b.lowFt ?? 0;
    const highFt = b.highFt ?? 0;
    return { t: h.t, lowFt, highFt, midFt: (lowFt + highFt) / 2, dirFrom: h.primary?.dirFrom ?? null };
  });
}

/** Linear-interpolated quantile q ∈ [0, 1] of finite values; null when empty. */
export function quantile(values, q) {
  const xs = (values || []).filter(Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return null;
  const i = (xs.length - 1) * q;
  const lo = Math.floor(i);
  return xs[lo] + (xs[Math.min(lo + 1, xs.length - 1)] - xs[lo]) * (i - lo);
}

/** Circular mean of FROM-directions (degrees), null when none. */
export function meanDir(dirs) {
  let x = 0;
  let y = 0;
  let n = 0;
  for (const d of dirs || []) {
    if (d == null || !Number.isFinite(d)) continue;
    x += Math.cos((d * Math.PI) / 180);
    y += Math.sin((d * Math.PI) / 180);
    n++;
  }
  if (!n || Math.hypot(x, y) < 1e-9) return null;
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** 'building' | 'fading' | 'steady' for a change from a to b (ft), or null. */
export function classifyChange(a, b) {
  if (a == null || b == null) return null;
  if (b >= a * TREND_RATIO && b - a >= TREND_MIN_FT) return 'building';
  if (b <= a / TREND_RATIO && a - b >= TREND_MIN_FT) return 'fading';
  return 'steady';
}

const meanMid = (series, t0, t1) => {
  const xs = series.filter((p) => p.t >= t0 && p.t < t1).map((p) => p.midFt);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
};

/** 'building' | 'steady' | 'fading' | 'flat' | null — from the derived series, starting at `now`. */
export function classifyTrend(series, now) {
  const H = 3600_000;
  const t0 = Math.floor(now / H) * H;
  const win = (series || []).filter((p) => p.t >= t0 && p.t < t0 + 72 * H);
  if (!win.length) return null;
  if (Math.max(...win.map((p) => p.highFt)) < FLAT_FT) return 'flat';
  const a = meanMid(win, t0, t0 + TREND_NOW_H * H);
  const b = meanMid(win, t0 + TREND_AHEAD_H * H, t0 + (TREND_AHEAD_H + TREND_NOW_H) * H);
  return classifyChange(a, b);
}

/**
 * Calibration factor official ÷ derived (midpoints, ft).
 * @returns {{ ok:true, raw, factor, clipped } | { ok:false, reason:'below-floor'|'no-data' } | { ok:false, reason:'out-of-range', raw }}
 */
export function calibrationFactor(officialMidFt, derivedMidFt) {
  if (!Number.isFinite(officialMidFt) || !Number.isFinite(derivedMidFt)) return { ok: false, reason: 'no-data' };
  if (derivedMidFt < CALIB_FLOOR_FT) return { ok: false, reason: 'below-floor' };
  const raw = officialMidFt / derivedMidFt;
  if (raw < CALIB_RAW_MIN || raw > CALIB_RAW_MAX) return { ok: false, reason: 'out-of-range', raw };
  const factor = Math.min(CALIB_MAX, Math.max(CALIB_MIN, raw));
  return { ok: true, raw, factor, clipped: factor !== raw };
}

/**
 * Official-anchored outlook for one spot.
 * @param {Array} series      breakSeries(...)
 * @param {Array} periods     srfForZone(...).periods — { name, height, window }
 * @param {number} utcOffsetSec  for local-day bucketing past the horizon
 * @returns {{
 *   current: period | null,          the SRF period covering now (else the first upcoming)
 *   horizon: number | null,          end of the last SRF period that has a number
 *   calib: { ok, raw, factor, clipped, period, officialMidFt, derivedMidFt, dirFrom } | { ok:false, reason, period?, raw? },
 *   beyond: [{ dayStart, calibrated, reason, lowFt, highFt, rawLowFt, rawHighFt, dirFrom, trend }]
 *     local days past the horizon. calibrated:true → lowFt/highFt are calibrated ft.
 *     calibrated:false, reason 'out-of-range' | 'regime' | 'below-floor' → NO ft to show (lowFt/highFt null):
 *     trend + UNRELIABLE_NOTE (below-floor: the exposure note). reason 'no-overlap' → lowFt/highFt are raw derived.
 *     trend: the day's derived P75 midpoint vs the 24 h before it.
 * }}
 */
export function surfOutlook({ series, periods, now, utcOffsetSec }) {
  const H = 3600_000;
  const numbered = (periods || []).filter((p) => p.height && p.window);
  const current = numbered.find((p) => p.window.start <= now && now < p.window.end) || numbered.find((p) => p.window.start > now) || null;
  const horizon = numbered.length ? Math.max(...numbered.map((p) => p.window.end)) : null;
  const s = series || [];
  // Latest numbered period that the derived series overlaps by at least one hour.
  const overlapping = numbered.filter((p) => s.some((q) => q.t >= p.window.start && q.t < p.window.end));
  const period = overlapping.sort((a, b) => b.window.start - a.window.start)[0] || null;
  let calib;
  if (!period) calib = { ok: false, reason: 'no-overlap' };
  else {
    const pk = officialPeak(period.height);
    const officialMidFt = (pk.lo + pk.hi) / 2;
    const derivedMidFt = quantile(s.filter((q) => q.t >= period.window.start && q.t < period.window.end).map((q) => q.midFt), CALIB_QUANTILE);
    const inPeriod = s.filter((q) => q.t >= period.window.start && q.t < period.window.end);
    calib = { ...calibrationFactor(officialMidFt, derivedMidFt), period, officialMidFt, derivedMidFt, dirFrom: meanDir(inPeriod.map((q) => q.dirFrom)) };
  }
  const beyond = [];
  if (horizon != null) {
    const off = (utcOffsetSec ?? 0) * 1000;
    const byDay = new Map();
    for (const q of s) {
      if (q.t < horizon || q.t < now) continue;
      const d = Math.floor((q.t + off) / (24 * H)) * 24 * H - off;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(q);
    }
    for (const [dayStart, qs] of byDay) {
      if (qs.length < 6) continue; // a sliver of a day is not a day's outlook
      const lo = quantile(qs.map((q) => q.lowFt), CALIB_QUANTILE);
      const hi = quantile(qs.map((q) => q.highFt), CALIB_QUANTILE);
      const dirFrom = meanDir(qs.map((q) => q.dirFrom));
      const prior = quantile(s.filter((q) => q.t >= dayStart - 24 * H && q.t < dayStart).map((q) => q.midFt), CALIB_QUANTILE);
      const day = { dayStart, rawLowFt: lo, rawHighFt: hi, dirFrom, trend: classifyChange(prior, quantile(qs.map((q) => q.midFt), CALIB_QUANTILE)) };
      if (calib.ok) {
        const regimeOk = dirFrom != null && calib.dirFrom != null && angleDiff(dirFrom, calib.dirFrom) <= REGIME_DEG;
        beyond.push(
          regimeOk
            ? { ...day, calibrated: true, reason: null, lowFt: lo * calib.factor, highFt: hi * calib.factor }
            : { ...day, calibrated: false, reason: 'regime', lowFt: null, highFt: null },
        );
      } else if (calib.reason === 'no-overlap' || calib.reason === 'no-data') {
        beyond.push({ ...day, calibrated: false, reason: calib.reason, lowFt: lo, highFt: hi });
      } else {
        beyond.push({ ...day, calibrated: false, reason: calib.reason, lowFt: null, highFt: null });
      }
    }
  }
  return { current, horizon, calib, beyond };
}

/** The spot's best-exposed arc of offshore directions → { from, to, best } (degrees). */
export function exposureArc(spot) {
  const e = Array.from({ length: 360 }, (_, d) => exposureFactor(d, spot));
  const max = Math.max(...e);
  const best = e.indexOf(max);
  let a = best;
  let b = best;
  for (let n = 0; n < 359 && e[(a + 359) % 360] >= NOTE_ARC_FRAC * max; n++) a = (a + 359) % 360;
  for (let n = 0; n < 359 && e[(b + 1) % 360] >= NOTE_ARC_FRAC * max; n++) b = (b + 1) % 360;
  return { from: a, to: b, best };
}

/**
 * Plain-words exposure note, generated from the registry geometry (never
 * hand-written per spot): "Needs S–SW swell; NW swell mostly blocked."
 * A spot's registry `wraps` arc (a point break that the plane-beach formula
 * undersells) is honoured: a swell from inside it is never called blocked.
 * @param {number|null} swellDirFrom  the biggest offshore swell's FROM direction now
 */
export function exposureNote(spot, swellDirFrom) {
  const arc = exposureArc(spot);
  const lo = dir8(arc.from);
  const hi = dir8(arc.to);
  const needs = `Needs ${lo === hi ? lo : `${lo}–${hi}`} swell`;
  if (swellDirFrom == null || !Number.isFinite(swellDirFrom)) return `${needs}.`;
  const e = exposureFactor(swellDirFrom, spot);
  const d = dir8(swellDirFrom);
  if (spot.wraps && inWindow(swellDirFrom, spot.wraps)) return `${needs}; ${d} swell wraps the point — the model undersells it.`;
  if (e < NOTE_BLOCKED) return `${needs}; ${d} swell mostly blocked.`;
  if (e < NOTE_PARTLY) return `${needs}; ${d} swell partly blocked.`;
  return `${needs}; the ${d} swell now is too small to break here.`;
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

// PERIOD = PEAK period (the spectral peak, what a buoy reports as DPD), not
// the mean: Komar–Gaughan wants the period of the waves that break, and a
// mean period is dragged down by the wind-sea tail. Which model publishes it
// (probed live 2026-12-03 at the socal-outer point, field by field):
//   swell_wave_peak_period    only dwd_gwam                 (12.2 s; buoys 46219/46047 DPD 11–13 s)
//   wave_peak_period          only ecmwf_wam / ecmwf_wam025 (TOTAL sea, not a swell partition)
//   meteofrance_wave (= best_match) · ncep_gfswave025/016   neither field (all null)
//   secondary_swell_wave_peak_period                        not a valid variable (HTTP 400)
// So the primary swell is DWD GWAM's swell partition — height, PEAK period and
// direction from one model. The secondary swell is MeteoFrance MFWAM's (GWAM
// has no secondary partition); no model publishes its peak period, so it keeps
// its mean period, flagged periodKind:'mean'. The two partitions can describe
// overlapping energy — harmless, because breakingRange takes the biggest
// component and never sums. If GWAM is missing for an hour, MFWAM's primary
// swell (mean period, flagged) stands in.
export const MARINE_PEAK_MODEL = 'dwd_gwam';
export const MARINE_PARTITION_MODEL = 'meteofrance_wave';
export const MARINE_VARS = [
  'swell_wave_height',
  'swell_wave_period',
  'swell_wave_peak_period',
  'swell_wave_direction',
  'secondary_swell_wave_height',
  'secondary_swell_wave_period',
  'secondary_swell_wave_direction',
  'sea_surface_temperature',
];
// 5 days: the NWS SRF covers ~2–3 days; the derived outlook runs past it.
export const MARINE_FORECAST_DAYS = 5;

/** One Marine request (both models) for the offshore points, in OFFSHORE_IDS order. */
export function marineUrl(points = OFFSHORE_IDS.map((id) => OFFSHORE_POINTS[id])) {
  return (
    `https://marine-api.open-meteo.com/v1/marine?latitude=${latList(points)}&longitude=${lonList(points)}` +
    `&hourly=${MARINE_VARS.join(',')}&models=${MARINE_PARTITION_MODEL},${MARINE_PEAK_MODEL}` +
    `&forecast_days=${MARINE_FORECAST_DAYS}&timeformat=unixtime&timezone=America%2FLos_Angeles&cell_selection=sea`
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
 * One location of the two-model Marine response → hourly swell components.
 * Keys come back suffixed by model (`swell_wave_peak_period_dwd_gwam`); an
 * unsuffixed key is accepted too (single-model response).
 * hours[i] = { t, primary:{heightM, periodS, periodKind, meanPeriodS, dirFrom, model}, secondary:{…}, sstC }
 * periodS is what Komar–Gaughan uses: PEAK where published, else mean (periodKind says which).
 */
export function normalizeMarine(loc) {
  const h = loc?.hourly;
  if (!h?.time?.length) throw new Error('marine response has no hourly data');
  const g = (k, model, i) => num((h[`${k}_${model}`] ?? h[k])?.[i]);
  const P = MARINE_PEAK_MODEL;
  const F = MARINE_PARTITION_MODEL;
  return {
    cellLat: loc.latitude,
    cellLon: loc.longitude,
    utcOffsetSec: loc.utc_offset_seconds ?? 0,
    hours: h.time.map((s, i) => {
      const gwam = { heightM: g('swell_wave_height', P, i), peak: g('swell_wave_peak_period', P, i), mean: g('swell_wave_period', P, i), dirFrom: g('swell_wave_direction', P, i) };
      const primary =
        gwam.heightM != null && gwam.peak != null
          ? { heightM: gwam.heightM, periodS: gwam.peak, periodKind: 'peak', meanPeriodS: gwam.mean, dirFrom: gwam.dirFrom, model: P }
          : { heightM: g('swell_wave_height', F, i), periodS: g('swell_wave_period', F, i), periodKind: 'mean', meanPeriodS: g('swell_wave_period', F, i), dirFrom: g('swell_wave_direction', F, i), model: F };
      const secMean = g('secondary_swell_wave_period', F, i);
      return {
        t: s * 1000,
        primary,
        secondary: { heightM: g('secondary_swell_wave_height', F, i), periodS: secMean, periodKind: 'mean', meanPeriodS: secMean, dirFrom: g('secondary_swell_wave_direction', F, i), model: F },
        sstC: g('sea_surface_temperature', F, i),
      };
    }),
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
