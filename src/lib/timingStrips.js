// Daily timing strips: for each of 7 local days, eight 3-hour blocks typed
// none | rain | snow | mix, plus a one-line onset/transition/end sentence
// ("Rain 3P → snow by 5P, ending 11P") and the model that supplied each day.
//
// Pure. Input: normalizeSuite(...) output.

import { MEASURABLE_MM } from './snowLevel.js';
import { localDate } from './agreement.js';
import { bestHourly, stepLabel } from './modelSuite.js';

// ---------------------------------------------------------------------------
// Classification thresholds
// ---------------------------------------------------------------------------
// A block is WET when its liquid-equivalent total reaches 0.01 in (0.254 mm),
// the NWS "measurable" line. Below that it is `none`, whatever fell.
export const BLOCK_WET_MM = MEASURABLE_MM;

// Phase comes from the SNOW FRACTION of the liquid:
//   snowFrac = snowfall water equivalent / total precipitation
//   ≥ 0.8 → snow · ≤ 0.2 → rain · otherwise → mix
// The 20 % margins keep a few flakes in a rain block (or a little rain at the
// tail of a snow block) from relabelling it; anything genuinely split is mix.
export const SNOW_FRAC_SNOW = 0.8;
export const SNOW_FRAC_RAIN = 0.2;

// Open-Meteo snowfall is snow DEPTH in cm; its documented liquid equivalent is
// 7 cm of snow per 10 mm of water ("divide by 7" for SWE in cm → ×10/7 in mm).
// Using the provider's own ratio keeps snowFrac consistent with how Open-Meteo
// split `precipitation` into its parts in the first place.
export const SNOW_CM_PER_MM_SWE = 0.7;
export const sweMm = (snowCm) => (snowCm ?? 0) / SNOW_CM_PER_MM_SWE;

// Inside a wet block, an hour counts toward the sentence when it carries at
// least this much (a wet block of 0.254 mm must contain one hour ≥ 0.085).
export const HOUR_TRACE_MM = 0.05;

// Two wet spells separated by at least this many dry hours read as separate
// episodes ("Rain 3A–6A; snow 8P …") rather than one long event.
export const EPISODE_GAP_H = 3;

// Which model supplies each hour: the freshest-run chain in modelSuite.js
// (fresher of HRRR/RRFS → the other → NBM → GFS). Re-exported for callers that
// only know this module.
export { pickHour, bestChain } from './modelSuite.js';

/** Phase for a liquid total + snow depth. */
export function classifyPrecip(precipMm, snowCm) {
  if (precipMm == null || precipMm < BLOCK_WET_MM) return { type: 'none', snowFrac: null };
  const snowFrac = Math.min(1, Math.max(0, sweMm(snowCm) / precipMm));
  const type = snowFrac >= SNOW_FRAC_SNOW ? 'snow' : snowFrac <= SNOW_FRAC_RAIN ? 'rain' : 'mix';
  return { type, snowFrac };
}

// Phase of a single hour — same fraction rule; below the hourly trace → none.
export function hourPhase(precipMm, snowCm) {
  if (precipMm == null || precipMm < HOUR_TRACE_MM) return 'none';
  const f = Math.min(1, sweMm(snowCm) / precipMm);
  return f >= SNOW_FRAC_SNOW ? 'snow' : f <= SNOW_FRAC_RAIN ? 'rain' : 'mix';
}

/**
 * Block type from the hourly phases inside it. Built from the SAME phases the
 * sentence reads, so the strip and the sentence cannot disagree:
 *   any mix hour, or rain hours AND snow hours → mix
 *   only snow hours → snow · only rain hours → rain
 * (The amount gate — is the block wet at all — is applied by the caller.)
 */
export function blockType(phases) {
  const has = (p) => phases.includes(p);
  if (has('mix') || (has('rain') && has('snow'))) return 'mix';
  if (has('snow')) return 'snow';
  if (has('rain')) return 'rain';
  return 'none';
}

// 0 → 12A, 9 → 9A, 12 → 12P, 15 → 3P, 24 → 12A
export const hourLabel = (hr) => {
  const h = ((hr % 24) + 24) % 24;
  return h === 0 ? '12A' : h < 12 ? `${h}A` : h === 12 ? '12P' : `${h - 12}P`;
};

const cap = (s) => s[0].toUpperCase() + s.slice(1);

/**
 * Sentence for one day from its 24 hourly phases (index = local hour).
 * 'none' everywhere → "Dry".
 */
export function daySentence(phases) {
  const wet = phases.map((p, hr) => ({ p, hr })).filter((x) => x.p !== 'none');
  if (!wet.length) return 'Dry';

  // Split into episodes on dry gaps ≥ EPISODE_GAP_H.
  const episodes = [];
  let cur = [wet[0]];
  for (let i = 1; i < wet.length; i++) {
    if (wet[i].hr - wet[i - 1].hr - 1 >= EPISODE_GAP_H) {
      episodes.push(cur);
      cur = [];
    }
    cur.push(wet[i]);
  }
  episodes.push(cur);

  const describe = (ep, first) => {
    const start = ep[0].hr;
    const end = ep.at(-1).hr + 1;
    // Phase runs, collapsing repeats.
    const runs = [];
    for (const x of ep) if (!runs.length || runs.at(-1).p !== x.p) runs.push({ p: x.p, hr: x.hr });
    let s = `${first ? cap(runs[0].p) : runs[0].p} ${hourLabel(start)}`;
    for (const r of runs.slice(1)) s += ` → ${r.p} by ${hourLabel(r.hr)}`;
    s += end >= 24 ? ', through midnight' : `, ending ${hourLabel(end)}`;
    return s;
  };

  const shown = episodes.slice(0, 2).map((ep, i) => describe(ep, i === 0));
  const more = episodes.length > 2 ? `; +${episodes.length - 2} more` : '';
  return shown.join('; ') + more;
}

/**
 * @param {object} suite  normalizeSuite(...) output
 * @param {object} [opts] { days = 7 }
 * @returns Array<{ date, blocks: Array<{startHr, type, precipMm, snowCm, snowFrac, model, stepH}>,
 *                  phases (24 local-hour phases the sentence is built from), sentence, models: string[], stepH, stepLabel, source }>
 *   stepH — the COARSEST native precipitation step among the hours that built
 *   the day (1 h for RRFS/HRRR; 6 h for NBM QPF past 36 h). It bounds how
 *   precise the day's timing can be; the interpolated 1 h is never reported.
 */
export function dailyStrips(suite, { days = 7 } = {}) {
  const best = bestHourly(suite);
  const off = suite.utcOffsetSec ?? 0;

  // Bucket the hourly axis by local date → local hour.
  const byDate = new Map();
  best.forEach(({ t, pick }) => {
    const date = localDate(t, off);
    const hr = new Date(t + off * 1000).getUTCHours();
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push({ hr, pick });
  });

  return [...byDate.entries()].slice(0, days).map(([date, slots]) => {
    const picked = new Array(24).fill(null);
    for (const s of slots) picked[s.hr] = s.pick;
    const rawPhase = picked.map((x) => (x ? hourPhase(x.h.precip, x.h.snow) : 'none'));

    const blocks = [];
    for (let b = 0; b < 8; b++) {
      const hrs = picked.slice(b * 3, b * 3 + 3).filter(Boolean);
      if (!hrs.length) {
        blocks.push({ startHr: b * 3, type: 'none', precipMm: null, snowCm: null, snowFrac: null, model: null, stepH: null, missing: true });
        continue;
      }
      const precipMm = hrs.reduce((a, x) => a + x.h.precip, 0);
      const snowCm = hrs.reduce((a, x) => a + (x.h.snow ?? 0), 0);
      const { snowFrac } = classifyPrecip(precipMm, snowCm);
      // Amount gate on the block total; phase from its hours.
      const type = precipMm < BLOCK_WET_MM ? 'none' : blockType(rawPhase.slice(b * 3, b * 3 + 3));
      const models = [...new Set(hrs.map((x) => x.model))];
      blocks.push({
        startHr: b * 3,
        type,
        precipMm,
        snowCm,
        snowFrac,
        model: models.join('→'),
        stepH: Math.max(...hrs.map((x) => x.precipStepH ?? 1)),
      });
    }

    // Sentence phases: only hours inside wet blocks, so a sub-measurable block
    // can't put words in the sentence that the strip doesn't show.
    const phases = rawPhase.map((p, hr) => (blocks[Math.floor(hr / 3)].type === 'none' ? 'none' : p));

    const used = picked.filter(Boolean);
    const models = [...new Set(used.map((x) => x.model))];
    const stepH = used.length ? Math.max(...used.map((x) => x.precipStepH ?? 1)) : null;
    const label = stepLabel(used.map((x) => x.precipStepH));
    return {
      date,
      blocks,
      phases,
      sentence: daySentence(phases),
      models,
      stepH,
      stepLabel: label,
      source: models.length ? `${models.join('→')} · ${label}` : 'no data',
    };
  });
}
