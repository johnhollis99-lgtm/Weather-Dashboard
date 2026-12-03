// The Read — one headline sentence, up to three bullets, and hazard chips.
//
// Rule-based, no LLM. Built from the model data layer (freshest-run best
// hours, the merged snow level, relevant-pass crossings, ensemble agreement),
// the parsed NWS alerts, and the existing derived 18-h hazard assessment.
// Every wind/temperature/height in the text goes through the units registry.
//
// Pure: everything it needs is passed in, including `now`.

import { HOUR_TRACE_MM, hourPhase, EPISODE_GAP_H } from './timingStrips.js';
import { compass8, display } from './units.js';
import { clockDay, dayNameOfDate } from './localClock.js';

export const READ_WINDOW_H = 48;
// A gust worth a bullet / a chip (m/s): ~20 mph / ~25 mph.
export const GUST_BULLET_MS = 8.94;
export const GUST_CHIP_MS = 11.18;
// RRFS vs HRRR onsets within this many hours "agree".
export const ONSET_AGREE_H = 1;
// "Heaviest" = the contiguous run around the peak at ≥ this share of the peak rate.
export const HEAVIEST_SHARE = 0.5;
// Snow level within this many ft of the location makes it worth a bullet even
// with no pass nearby (same margin as the dormant check).
export const SNOW_RELEVANT_FT = 3000;

const H = 3600_000;
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** First wet episode (≥ trace, split on ≥ 3 dry hours) within hourly rows [{t, precip, snow}]. */
export function firstEpisode(rows) {
  const wet = rows.filter((r) => (r.precip ?? 0) >= HOUR_TRACE_MM);
  if (!wet.length) return null;
  const ep = [wet[0]];
  for (let i = 1; i < wet.length; i++) {
    if ((wet[i].t - ep.at(-1).t) / H - 1 >= EPISODE_GAP_H) break;
    ep.push(wet[i]);
  }
  return ep;
}

const phaseWord = { rain: 'rain', snow: 'snow', mix: 'mixed rain and snow' };

/**
 * @param {object} a
 * @param {Array}  a.best        bestHourly(suite)
 * @param {object} a.suite       normalizeSuite(...)
 * @param {Array}  [a.snowSeries] mergeSnowLevels(...)
 * @param {Array}  [a.crossings]  passCrossings(...) for the relevant passes (null/[] for none)
 * @param {Array}  [a.passes]     passesNear(...) — relevant passes (none for coastal places)
 * @param {number} [a.locationFt] terrain elevation of the picked point
 * @param {object} [a.agreement]  combinedAgreement(...)
 * @param {Array}  [a.alerts]     parseAlerts(...)
 * @param {Array}  [a.hazards]    assessHazards(...)
 * @param {Array}  [a.strips]     dailyStrips(...)
 * @param {number} a.now
 * @param {string} [a.system]
 * @returns {{ headline: Array<{text, em?}>, bullets: string[], chips: Array<{label, kind, tier?, title?}> }}
 */
export function buildRead({ best, suite, snowSeries = [], crossings = [], passes = [], locationFt = null, agreement = null, alerts = [], hazards = [], strips = [], now, system = 'imperial' }) {
  const off = suite?.utcOffsetSec ?? 0;
  const t0 = Math.floor(now / H) * H;
  const t1 = t0 + READ_WINDOW_H * H;
  const when = (t) => clockDay(t, off, now);
  const rows = (best || [])
    .filter((b) => b.t >= t0 && b.t < t1 && b.pick)
    .map((b) => ({ t: b.t, model: b.pick.model, ...b.pick.h }));

  const headline = [];
  const bullets = [];
  const ep = firstEpisode(rows);

  // ---- Headline -----------------------------------------------------------
  if (!ep) {
    const nextWet = (strips || []).find((d) => d.date > localDate(t1 - H, off) && d.sentence !== 'Dry');
    headline.push({ text: `Dry for the next ${READ_WINDOW_H} hours` });
    if (nextWet) {
      const lvl = agreement?.days?.find((d) => d.date === nextWet.date)?.level;
      const kind = nextWet.blocks.find((b) => b.type !== 'none')?.type ?? 'precipitation';
      headline.push({ text: `; ${phaseWord[kind] ?? kind} returns ` }, { text: dayNameOfDate(nextWet.date), em: true });
      headline.push({ text: lvl ? ` (${lvl === 'med' ? 'medium' : lvl} model agreement).` : '.' });
    } else headline.push({ text: '.' });
  } else {
    const phases = ep.map((r) => hourPhase(r.precip, r.snow)).filter((p) => p !== 'none');
    const first = phases[0] ?? 'rain';
    const change = phases.find((p) => p !== first && p !== 'mix' && first !== 'mix') ?? (first === 'mix' ? phases.find((p) => p !== 'mix') : null);
    const changeAt = change ? ep.find((r) => hourPhase(r.precip, r.snow) === change)?.t : null;
    const ongoing = ep[0].t <= t0;
    // Fell within the last few hours and comes back after a lull → "resumes",
    // never "arrives" (it has been falling).
    const recent = (best || []).some((b) => b.t >= t0 - EPISODE_GAP_H * H && b.t < t0 && (b.pick?.h.precip ?? 0) >= HOUR_TRACE_MM);
    const endT = ep.at(-1).t + H;
    const runsOut = endT >= t1;

    // Onset: the fresher-run best hour, widened to the RRFS–HRRR range when both see it.
    const onsets = onsetByModel(suite, t0, t1);
    const range = [ep[0].t, ...Object.values(onsets).filter(Boolean)];
    const lo = Math.min(...range);
    const hi = Math.max(...range);

    if (ongoing) {
      headline.push({ text: `${cap(phaseWord[first])} now` });
    } else {
      headline.push({ text: `${cap(phaseWord[first])} ${recent ? 'resumes' : 'arrives'} ` });
      headline.push({ text: hi - lo >= H ? `${when(lo)}–${clockDay(hi, off, lo)}` : `~${when(ep[0].t)}`, em: true });
    }
    if (change && changeAt) headline.push({ text: `, turning to ${change} by ` }, { text: when(changeAt), em: true });

    // Heaviest stretch.
    const peak = ep.reduce((m, r) => (r.precip > m.precip ? r : m), ep[0]);
    let a = ep.indexOf(peak);
    let b = a;
    while (a > 0 && ep[a - 1].precip >= peak.precip * HEAVIEST_SHARE && ep[a].t - ep[a - 1].t === H) a--;
    while (b < ep.length - 1 && ep[b + 1].precip >= peak.precip * HEAVIEST_SHARE && ep[b + 1].t - ep[b].t === H) b++;
    if (ep.length >= 3) {
      headline.push({ text: ', heaviest ' });
      headline.push({ text: b > a ? `${when(ep[a].t)}–${clockDay(ep[b].t + H, off, ep[a].t)}` : `near ${when(peak.t)}`, em: true });
    }
    headline.push({ text: runsOut ? `, continuing past ${when(t1)}.` : `, ending ~${when(endT)}.` });

    // First relevant pass the snow level drops below during the episode.
    const fall = (crossings || [])
      .filter((c) => c.crossing && !c.crossing.alreadyBelow && c.crossing.t < t1)
      .sort((x, y) => x.crossing.t - y.crossing.t)[0];
    if (fall) headline.push({ text: ` Snow level below ${fall.name} by ~${when(fall.crossing.t)}.` });
  }

  // ---- Bullets (priority order, max 3) -----------------------------------
  const candidates = [];

  // 1. Snow level — only while something is falling, over the episode itself,
  //    and only where it matters: relevant passes, or a level within
  //    SNOW_RELEVANT_FT of the location (not a 4,500 ft level over a beach).
  if (ep) {
    const epEnd = Math.min(ep.at(-1).t + H, t1);
    const sl = (snowSeries || []).filter((p) => p.ft != null && p.t >= Math.max(t0, ep[0].t - H) && p.t < epEnd);
    const minFt = sl.length ? Math.min(...sl.map((p) => p.ft)) : null;
    const matters = (passes || []).length > 0 || (locationFt != null && minFt != null && minFt < locationFt + SNOW_RELEVANT_FT);
    if (sl.length >= 2 && matters) {
      const start = sl[0];
      const min = sl.reduce((m, p) => (p.ft < m.ft ? p : m), sl[0]);
      const ftM = (ft) => display('height', ft / 3.28084, system);
      const derived = sl.some((p) => p.source === 'derived') ? ' (derived where NWS has no value)' : '';
      if (start.ft - min.ft >= 300) candidates.push(`Snow level ${ftM(start.ft)} → ${ftM(min.ft)} by ${when(min.t)}${derived}.`);
      else candidates.push(`Snow level near ${ftM(start.ft)}${derived}.`);
      const below = (crossings || []).filter((c) => c.crossing && c.crossing.t < epEnd);
      if (below.length) {
        const alreadyC = below.filter((c) => c.crossing.alreadyBelow);
        const already =
          alreadyC.length > 2 && alreadyC.length === (crossings || []).length
            ? [`all ${alreadyC.length} nearby passes (lowest ${alreadyC[0].name}, ${display('elevation', alreadyC[0].elevationFt / 3.28084, system)})`]
            : alreadyC.map((c) => c.name);
        const later = below.filter((c) => !c.crossing.alreadyBelow).sort((x, y) => x.crossing.t - y.crossing.t);
        const parts = [];
        if (already.length) parts.push(`already below ${listOf(already)}`);
        if (later.length) parts.push(`below ${listOf(later.map((c) => `${c.name} ~${when(c.crossing.t)}`))}`);
        candidates.push(`Passes: snow level ${parts.join('; ')}.`);
      }
    }
  }

  // 2. RRFS vs HRRR timing.
  if (ep && !(ep[0].t <= t0)) {
    const o = onsetByModel(suite, t0, t1);
    if (o.RRFS && o.HRRR) {
      const d = Math.abs(o.RRFS - o.HRRR) / H;
      candidates.push(
        d <= ONSET_AGREE_H
          ? `RRFS and HRRR agree on onset within ${ONSET_AGREE_H} h.`
          : `RRFS brings it in at ${when(o.RRFS)}, HRRR at ${when(o.HRRR)} — ${Math.round(d)} h apart.`,
      );
    } else if (o.RRFS || o.HRRR) {
      candidates.push(`Only ${o.RRFS ? 'RRFS' : 'HRRR'} shows the onset in its range; timing is single-model.`);
    }
  }

  // 3. Peak gust.
  const g = rows.filter((r) => r.gust != null).reduce((m, r) => (!m || r.gust > m.gust ? r : m), null);
  if (g && g.gust >= GUST_BULLET_MS) {
    candidates.push(`Gusts to ${display('windSurface', g.gust, system)} from the ${compass8(g.wdir)}, ${when(g.t)} (${g.model}).`);
  }

  // 4. Ensemble agreement, 7 days.
  const agr = agreementLine(agreement);
  if (agr) candidates.push(agr);

  bullets.push(...candidates.slice(0, 3));

  // ---- Chips --------------------------------------------------------------
  const chips = [];
  for (const al of alerts || []) {
    chips.push({
      label: al.event,
      kind: 'official',
      tier: al.tier,
      title: [al.headline, al.qualifier?.text].filter(Boolean).join(' — '),
    });
  }
  for (const h of hazards || []) {
    if (h.level !== 'Moderate' && h.level !== 'High') continue;
    chips.push({ label: `${h.hazard}: ${h.level}`, kind: 'derived', title: `${h.reason} (rule-based, ~${h.pct}%, not an official probability)` });
  }
  if (g && g.gust >= GUST_CHIP_MS) {
    chips.push({
      label: `Gusts ${display('windSurface', g.gust, system)} ${compass8(g.wdir)}`,
      kind: 'derived',
      title: `Peak ${g.model} gust in the next ${READ_WINDOW_H} h, ${when(g.t)}.`,
    });
  }
  if (!chips.length) chips.push({ label: 'No elevated hazards', kind: 'derived', title: 'No NWS alerts and no derived hazard at Moderate or above.' });

  return { headline, bullets, chips };
}

const localDate = (t, off) => new Date(t + off * 1000).toISOString().slice(0, 10);

function listOf(xs) {
  if (xs.length <= 2) return xs.join(' and ');
  return `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
}

/** First wet hour in [t0, t1) for RRFS and HRRR individually. */
export function onsetByModel(suite, t0, t1) {
  const out = {};
  for (const label of ['RRFS', 'HRRR']) {
    const m = suite?.models?.find((x) => x.model === label);
    const hit = m?.hours.find((h) => h.t >= t0 && h.t < t1 && (h.precip ?? 0) >= HOUR_TRACE_MM);
    out[label] = hit ? hit.t : null;
  }
  return out;
}

/** "Model agreement high Thu–Sat, low Tue–Wed (GEFS vs AIGEFS split)." */
export function agreementLine(agreement) {
  const days = (agreement?.days || []).filter((d) => d.level);
  if (!days.length) return null;
  const runs = [];
  for (const d of days) {
    const last = runs.at(-1);
    if (last && last.level === d.level) last.to = d;
    else runs.push({ level: d.level, from: d, to: d, split: false });
    if (d.split) runs.at(-1).split = true;
  }
  const word = { high: 'high', med: 'medium', low: 'low' };
  const span = (r) => (r.from === r.to ? dayNameOfDate(r.from.date) : `${dayNameOfDate(r.from.date)}–${dayNameOfDate(r.to.date)}`);
  const parts = runs.map((r) => `${word[r.level]} ${span(r)}${r.split ? ' (GEFS vs AIGEFS split)' : ''}`);
  return `Ensemble agreement: ${parts.join(', ')}.`;
}
