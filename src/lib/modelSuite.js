// Multi-model hourly suite, 15-min nowcast, and model-run chips.
//
// Pure: URL builders (shared with server/index.js, so the proxy and the client
// can never disagree about what is requested), response normalizers, and the
// run-freshness classifier. No fetching here — see src/api/modelData.js.
//
// Units are SI throughout, per the project units policy: °C, mm (liquid),
// cm (snow depth, Open-Meteo's native snowfall unit), m/s, degrees, J/kg, m.
// Formatting belongs to src/lib/units.js.

// ---------------------------------------------------------------------------
// Model registry
// ---------------------------------------------------------------------------
// id      — the Open-Meteo `models=` value
// metaId  — the dataset under api.open-meteo.com/data/<metaId>/static/meta.json
//           that carries this model's init time. Not always the same string:
//           `gfs_global` is served from the `ncep_gfs025`/`ncep_gfs013` datasets
//           (both carry the same init; verified 2026-12-03).
// cycleMin — how often the model's run advances on Open-Meteo (meta.json
//           update_interval_seconds, 2026-12-03).
// lagMin  — init → available-on-Open-Meteo delay, observed 2026-12-03 from
//           meta.json (last_run_availability_time − last_run_initialisation_time),
//           rounded UP to the next 30 min. See staleAfterMin below.
//
// GFS id: the suite uses `gfs_global`, NOT `gfs_seamless` (which is what the
// app's existing /v1/gfs call gets by default). Verified 2026-12-03: for the
// first ~2 days `gfs_seamless` returns HRRR values bit-for-bit, so a "GFS"
// column built from it would silently duplicate the HRRR column. `gfs_global`
// is the GFS itself. Switch here if that trade ever needs revisiting.
export const SUITE_MODELS = [
  { id: 'ncep_rrfs_conus', label: 'RRFS', metaId: 'ncep_rrfs_conus', cycleMin: 360, lagMin: 570, maxLeadH: 84 },
  { id: 'ncep_hrrr_conus', label: 'HRRR', metaId: 'ncep_hrrr_conus', cycleMin: 60, lagMin: 120, maxLeadH: 48 },
  { id: 'ncep_nbm_conus', label: 'NBM', metaId: 'ncep_nbm_conus', cycleMin: 60, lagMin: 90, maxLeadH: 264 },
  { id: 'ncep_aigfs025', label: 'AIGFS', metaId: 'ncep_aigfs025', cycleMin: 360, lagMin: 360, maxLeadH: 384 },
  { id: 'gfs_global', label: 'GFS', metaId: 'ncep_gfs025', cycleMin: 360, lagMin: 390, maxLeadH: 384 },
];

// Native 15-minute output (not hourly interpolated to 15 min — the plain
// ncep_*_conus ids also answer minutely_15 requests, but by interpolation).
export const NOWCAST_MODELS = [
  { id: 'ncep_rrfs_conus_15min', label: 'RRFS-15', metaId: 'ncep_rrfs_conus_15min', cycleMin: 60, lagMin: 180, maxLeadH: 18 },
  { id: 'ncep_hrrr_conus_15min', label: 'HRRR-15', metaId: 'ncep_hrrr_conus_15min', cycleMin: 60, lagMin: 120, maxLeadH: 18 },
];

export const ALL_MODELS = [...SUITE_MODELS, ...NOWCAST_MODELS];
export const modelById = (id) => ALL_MODELS.find((m) => m.id === id) || null;

// ---------------------------------------------------------------------------
// Native temporal resolution
// ---------------------------------------------------------------------------
// Open-Meteo hands back EVERY model at 1 h (and the nowcast at 15 min), but a
// model whose native step is coarser has been interpolated to get there. A
// timing statement ("snow by 2P") is only as precise as the native step, so the
// strips and meteogram report that step, never the interpolated 1 h.
//
// Verified 2026-12-03, two ways:
//  1. Open-Meteo "GFS & RRFS API" docs model table (temporal resolution column).
//  2. The recorded fixture (src/lib/__fixtures__/2026-12-03): a coarse step's
//     precipitation is spread evenly over its hours, so it appears as runs of
//     identical hourly values. RRFS/HRRR/GFS(≤120 h) precip never repeats;
//     AIGFS precip comes in runs of exactly 6; NBM precip past 36 h in runs of 6.
//
//   model   native step by lead time                         precip (QPF) step
//   RRFS    1 h to 84 h                                       same
//   HRRR    1 h to 18 h (48 h for the 00/06/12/18Z runs)      same
//   NBM     1 h to 36 h · 3 h to 192 h · 6 h to 264 h         1 h to 36 h · 6 h after
//   GFS     1 h to 120 h · 3 h to 384 h                       same
//   AIGFS   6 h throughout (to 384 h)                         same
//   *-15    15 min to 18 h                                    same
//
// HRRR note: a non-synoptic HRRR run (e.g. 20Z) only reaches 18 h, yet the
// column runs to ~46 h — Open-Meteo fills hours 18–48 from the latest 48-h run
// (the preceding 00/06/12/18Z). Its run chip shows the newest init.
const STEPS = {
  ncep_rrfs_conus: { all: [[84, 1]] },
  ncep_hrrr_conus: { all: [[48, 1]] },
  ncep_nbm_conus: { all: [[36, 1], [192, 3], [264, 6]], precip: [[36, 1], [264, 6]] },
  gfs_global: { all: [[120, 1], [384, 3]] },
  ncep_aigfs025: { all: [[384, 6]] },
  ncep_rrfs_conus_15min: { all: [[18, 0.25]] },
  ncep_hrrr_conus_15min: { all: [[18, 0.25]] },
};

/**
 * Native output step (hours) of a model at a lead time.
 * @param {string} modelId
 * @param {number} leadH   hours after init (negative → analysis hours → first step)
 * @param {object} [o]     { precip: true } → the QPF step where it differs (NBM)
 * @returns {number|null}  null for an unknown model or a lead past its reach
 */
export function nativeStepH(modelId, leadH, { precip = false } = {}) {
  const s = STEPS[modelId];
  if (!s) return null;
  const table = (precip && s.precip) || s.all;
  for (const [toH, h] of table) if (leadH <= toH) return h;
  return null;
}

/** "15 min" · "1 h" · "1–6 h" for a set of native steps. */
export function stepLabel(steps) {
  const xs = [...new Set(steps.filter((v) => v != null))].sort((a, b) => a - b);
  if (!xs.length) return '';
  const f = (h) => (h < 1 ? `${Math.round(h * 60)} min` : `${h} h`);
  if (xs.length === 1) return f(xs[0]);
  const lo = xs[0];
  const hi = xs.at(-1);
  return lo < 1 ? `${f(lo)}–${f(hi)}` : `${lo}–${hi} h`;
}

// ---------------------------------------------------------------------------
// Best-available hour — the freshest-run rule
// ---------------------------------------------------------------------------
// Where RRFS and HRRR both cover a lead time, the one with the NEWER init wins
// (RRFS lands ~9 h after init on Open-Meteo, so HRRR is usually fresher).
// Beyond HRRR's reach → RRFS → NBM → GFS. AIGFS never supplies the "best" hour:
// its 6-h step is too coarse to time anything, so it is shown, not chosen.
export const BEST_TAIL = ['ncep_nbm_conus', 'gfs_global'];
export const BEST_HEAD = ['ncep_hrrr_conus', 'ncep_rrfs_conus'];

const initMs = (m) => (m?.init ? Date.parse(m.init) : null);

/** Chain order for this suite: the fresher of HRRR/RRFS first, then the other, then NBM, GFS. */
export function bestChain(byId) {
  const head = [...BEST_HEAD].sort((a, b) => (initMs(byId[b]) ?? -Infinity) - (initMs(byId[a]) ?? -Infinity));
  return [...head, ...BEST_TAIL];
}

/**
 * The best-available model hour for axis index i (time t).
 * @returns {{ model, id, h, leadH, stepH, precipStepH } | null}
 */
export function pickHour(byId, t, i, chain = bestChain(byId)) {
  for (const id of chain) {
    const m = byId[id];
    const h = m?.hours[i];
    if (!h || h.precip == null) continue;
    const def = modelById(id);
    const im = initMs(m);
    const leadH = im != null ? (t - im) / 3600_000 : null;
    if (leadH != null && def && leadH > def.maxLeadH) continue;
    return {
      model: m.model,
      id,
      h,
      leadH,
      stepH: nativeStepH(id, leadH ?? 0),
      precipStepH: nativeStepH(id, leadH ?? 0, { precip: true }),
    };
  }
  return null;
}

/** pickHour for every hour of the suite axis (index-aligned with suite hours). */
export function bestHourly(suite) {
  const byId = Object.fromEntries(suite.models.map((m) => [m.id, m]));
  const chain = bestChain(byId);
  const axis = suite.models[0]?.hours.map((h) => h.t) ?? [];
  return axis.map((t, i) => ({ t, pick: pickHour(byId, t, i, chain) }));
}

// Grace on top of cycle + lag before a run is called stale.
export const STALE_GRACE_MIN = 60;

// A run is STALE once it is older than: one cycle (the next run is due) + the
// usual init→availability lag (it takes that long to show up) + a 60-min grace.
// Under normal operation the newest run's age oscillates between lagMin and
// cycleMin + lagMin, so this threshold only trips when a cycle was genuinely
// missed. Resulting thresholds (2026-12-03):
//   RRFS 16.5 h · HRRR 4 h · NBM 3.5 h · AIGFS 13 h · GFS 13.5 h
//   RRFS-15 5 h · HRRR-15 4 h
// The lags are measured, not documented by Open-Meteo; RRFS's 9.2 h lag (vs
// 2.5 h for its own 15-min product) is the one most likely to drift.
export const staleAfterMin = (m) => m.cycleMin + m.lagMin + STALE_GRACE_MIN;

// ---------------------------------------------------------------------------
// Request vocabulary
// ---------------------------------------------------------------------------
export const SUITE_VARS = [
  'temperature_2m',
  'dew_point_2m',
  'precipitation',
  'rain',
  'snowfall',
  'showers',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'cape',
  'freezing_level_height',
  'weather_code',
];
export const NOWCAST_VARS = ['precipitation', 'snowfall', 'temperature_2m', 'wind_gusts_10m'];

// RRFS pressure levels for the derived (wet-bulb-zero) snow level. All 15 are
// published for RRFS on Open-Meteo (verified 2026-12-03); levels below ground
// are dropped per hour in snowLevel.js, not here.
export const LEVELS_HPA = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 400, 300];
export const LEVELS_MODEL = 'ncep_rrfs_conus';
export const LEVEL_VARS = [
  ...LEVELS_HPA.flatMap((p) => [`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `geopotential_height_${p}hPa`]),
  'temperature_2m',
  'relative_humidity_2m',
  'surface_pressure',
];

// Ensembles for the 7-day agreement read. `ncep_gefs_seamless` is the existing
// 31-member GEFS the Confidence panel already uses — that panel requests it by
// its alias `gfs_seamless`, but Open-Meteo answers under the canonical id
// (keys come back suffixed `_ncep_gefs_seamless`, verified 2026-12-03), so the
// canonical id is used here to make request and response keys match. `ncep_aigefs025` is
// NOAA's AI GEFS (31 members, hourly, verified 2026-12-03). HGEFS is NOT
// here: Open-Meteo publishes only `ncep_hgefs025_ensemble_mean` — a single
// mean series, no members — so it cannot vote on member agreement.
export const ENSEMBLE_MODELS = [
  { id: 'ncep_gefs_seamless', label: 'GEFS' },
  { id: 'ncep_aigefs025', label: 'AIGEFS' },
];

const OM = 'https://api.open-meteo.com';
const OM_ENS = 'https://ensemble-api.open-meteo.com';

// Coordinates are rounded to 3 dp (~100 m) so the proxy cache keys collapse
// nearby requests; Open-Meteo's grids are 3 km at best, so nothing is lost.
export const roundCoord = (v) => Math.round(Number(v) * 1000) / 1000;

const common = (lat, lon) =>
  `latitude=${roundCoord(lat)}&longitude=${roundCoord(lon)}&timeformat=unixtime&timezone=auto&wind_speed_unit=ms`;

export function suiteUrl(lat, lon) {
  return (
    `${OM}/v1/gfs?${common(lat, lon)}&hourly=${SUITE_VARS.join(',')}` +
    `&models=${SUITE_MODELS.map((m) => m.id).join(',')}&forecast_days=8`
  );
}

export function nowcastUrl(lat, lon) {
  return (
    `${OM}/v1/gfs?${common(lat, lon)}&minutely_15=${NOWCAST_VARS.join(',')}` +
    `&models=${NOWCAST_MODELS.map((m) => m.id).join(',')}&forecast_minutely_15=72&past_minutely_15=0`
  );
}

export function levelsUrl(lat, lon) {
  // forecast_days=4 covers RRFS's 84 h; a single model, so keys are unsuffixed.
  return `${OM}/v1/gfs?${common(lat, lon)}&hourly=${LEVEL_VARS.join(',')}&models=${LEVELS_MODEL}&forecast_days=4`;
}

export function ensembleUrl(lat, lon) {
  return (
    `${OM_ENS}/v1/ensemble?${common(lat, lon)}&hourly=temperature_2m,precipitation` +
    `&models=${ENSEMBLE_MODELS.map((m) => m.id).join(',')}&forecast_days=8`
  );
}

export const META_IDS = [...new Set(ALL_MODELS.map((m) => m.metaId))];
export const metaUrl = (metaId) => `${OM}/data/${metaId}/static/meta.json`;

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

// Open-Meteo suffixes every key with `_<model>` when several models are
// requested (and leaves keys bare when only one is). The suite and nowcast are
// always multi-model, so only the suffixed form is accepted: a bare key cannot
// be attributed to a model, and crediting it to all of them would fabricate
// agreement. (The single-model levels request is parsed in snowLevel.js.)
function series(block, varName, modelId, n) {
  const arr = block[`${varName}_${modelId}`];
  return Array.isArray(arr) ? arr : new Array(n).fill(null);
}

// Did the response carry ANY key for this model? Open-Meteo sometimes answers
// an alias under a different id (`gfs_seamless` comes back as
// `ncep_gefs_seamless` on the ensemble API), and series() would then quietly
// yield all-null columns that look like a model forecasting nothing. `present`
// makes that failure visible.
const hasModel = (block, vars, modelId) => vars.some((v) => Array.isArray(block[`${v}_${modelId}`]));

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sumNullable = (a, b) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

/**
 * Normalize a multi-model /v1/gfs hourly response.
 * @param {object} json   Open-Meteo response (timeformat=unixtime)
 * @param {object} [inits] { [modelId]: initUTC ISO string } from run chips
 * @returns {{ elevationM, utcOffsetSec, timezone, models: Array<{model, id, init, endT, hours}> }}
 *
 * hours[i] = { t (epoch ms), T, Td (°C), precip, rain (mm), snow (cm),
 *              wspd, gust (m/s), wdir (°), cape (J/kg), frzLvl (m), wcode }
 * `rain` is rain + showers: both are liquid, and the split is a model-internal
 * parameterization detail (grid-scale vs convective) a reader cannot act on.
 * A var the model does not publish is null in every hour (NBM: frzLvl; AIGFS:
 * Td, gust, cape, frzLvl — verified 2026-12-03).
 */
export function normalizeSuite(json, inits = {}) {
  const h = json?.hourly;
  if (!h?.time?.length) throw new Error('suite response has no hourly data');
  const n = h.time.length;
  const t = h.time.map((s) => s * 1000);
  const models = SUITE_MODELS.map((m) => {
    const g = (v) => series(h, v, m.id, n);
    const [T, Td, P, R, S, SH, WS, WG, WD, CAPE, FZ, WC] = SUITE_VARS.map(g);
    const hours = t.map((ti, i) => ({
      t: ti,
      T: num(T[i]),
      Td: num(Td[i]),
      precip: num(P[i]),
      rain: sumNullable(num(R[i]), num(SH[i])),
      snow: num(S[i]),
      wspd: num(WS[i]),
      gust: num(WG[i]),
      wdir: num(WD[i]),
      cape: num(CAPE[i]),
      frzLvl: num(FZ[i]),
      wcode: num(WC[i]),
    }));
    // Last hour the model actually covers (RRFS stops at f084, HRRR at f048).
    let endT = null;
    for (let i = n - 1; i >= 0; i--) {
      if (hours[i].precip != null || hours[i].T != null) {
        endT = hours[i].t;
        break;
      }
    }
    return { model: m.label, id: m.id, present: hasModel(h, SUITE_VARS, m.id), init: inits[m.id] ?? null, endT, hours };
  });
  return { elevationM: num(json.elevation), utcOffsetSec: json.utc_offset_seconds ?? 0, timezone: json.timezone, models };
}

/**
 * Normalize the 15-min nowcast, clipped to [now, now + 18 h).
 * steps[i] = { t (epoch ms), precip (mm/15 min), snow (cm/15 min), T (°C), gust (m/s) }
 */
export function normalizeNowcast(json, inits = {}, now = Date.now()) {
  const m15 = json?.minutely_15;
  if (!m15?.time?.length) throw new Error('nowcast response has no minutely_15 data');
  const n = m15.time.length;
  const end = now + 18 * 3600_000;
  // Keep the slot containing `now` (it starts up to 15 min earlier).
  const keep = m15.time.map((s) => s * 1000).map((t, i) => [t, i]).filter(([t]) => t > now - 15 * 60_000 && t < end);
  return NOWCAST_MODELS.map((m) => {
    const [P, S, T, G] = NOWCAST_VARS.map((v) => series(m15, v, m.id, n));
    const steps = keep.map(([t, i]) => ({ t, precip: num(P[i]), snow: num(S[i]), T: num(T[i]), gust: num(G[i]) }));
    const covered = steps.filter((s) => s.T != null || s.precip != null);
    return {
      model: m.label,
      id: m.id,
      present: hasModel(m15, NOWCAST_VARS, m.id),
      init: inits[m.id] ?? null,
      // How far the native 15-min data actually reaches. Requested 18 h; the
      // latest run is usually 1–3 h old, so real coverage is ~15–17 h.
      coverageH: covered.length ? (covered.at(-1).t + 15 * 60_000 - steps[0].t) / 3600_000 : 0,
      steps,
    };
  });
}

// ---------------------------------------------------------------------------
// Model-run chips
// ---------------------------------------------------------------------------

/**
 * @param {object} metas { [metaId]: meta.json object | { error } }
 * @param {number} now   epoch ms
 * @param {Array}  models defaults to every suite + nowcast model
 * @returns Array<{ model, id, initUTC, availableUTC, ageMin, staleAfterMin, status }>
 *
 * status: 'fresh'   — init age ≤ staleAfterMin
 *         'stale'   — older than that: at least one cycle was missed
 *         'missing' — no meta, no init time, or the dataset's data_end_time is
 *                     already in the past (nothing forward-looking to show)
 */
export function runChips(metas, now = Date.now(), models = ALL_MODELS) {
  return models.map((m) => {
    const meta = metas?.[m.metaId];
    const base = { model: m.label, id: m.id, staleAfterMin: staleAfterMin(m) };
    const init = num(meta?.last_run_initialisation_time);
    if (!meta || meta.error || init == null) {
      return { ...base, initUTC: null, availableUTC: null, ageMin: null, status: 'missing' };
    }
    const initMs = init * 1000;
    const avail = num(meta.last_run_availability_time);
    const end = num(meta.data_end_time);
    const ageMin = Math.round((now - initMs) / 60_000);
    let status = ageMin > base.staleAfterMin ? 'stale' : 'fresh';
    if (end != null && end * 1000 < now) status = 'missing';
    return {
      ...base,
      initUTC: new Date(initMs).toISOString(),
      availableUTC: avail != null ? new Date(avail * 1000).toISOString() : null,
      ageMin,
      status,
    };
  });
}

export const initsFromChips = (chips) => Object.fromEntries(chips.map((c) => [c.id, c.initUTC]));
