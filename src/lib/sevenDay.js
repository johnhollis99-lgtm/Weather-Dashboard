// 7-day rows: official NWS temperatures + icon + wording per day, the 8-block
// timing strip and onset/end sentence, and the ensemble agreement bar.
//
// Pure. Temperatures are carried in °C (SI) for the units registry; NWS sends
// °F by default, so they are converted here once.

import { fToC } from './units.js';
import { dayNameOfDate } from './localClock.js';

// Colours of the agreement bar.
export const AGREEMENT_COLOR = { high: '#2BB673', med: '#E8D23A', low: '#FF6B6B' };
export const AGREEMENT_WORD = { high: 'High', med: 'Medium', low: 'Low' };

const toC = (p) => (p?.temperature == null ? null : p.temperatureUnit === 'C' ? p.temperature : fToC(p.temperature));

/**
 * NWS forecast periods grouped by their LOCAL date (the date written in their
 * own startTime, which carries the forecast office's offset).
 * @returns {Map<date, { day?: period, night?: period }>}
 */
export function periodsByDate(periods) {
  const out = new Map();
  for (const p of periods || []) {
    const date = String(p.startTime).slice(0, 10);
    if (!out.has(date)) out.set(date, {});
    const slot = out.get(date);
    if (p.isDaytime && !slot.day) slot.day = p;
    if (!p.isDaytime && !slot.night) slot.night = p;
  }
  return out;
}

/**
 * @param {object} a
 * @param {Array}  a.strips     dailyStrips(...) — defines the 7 days
 * @param {object} [a.agreement] combinedAgreement(...)
 * @param {Array}  [a.periods]   NWS /forecast periods
 * @param {string} [a.today]     local 'YYYY-MM-DD' of now (labels it "Today")
 * @returns Array<{ date, name, hiC, loC, icon, shortForecast, nightForecast,
 *                  blocks, sentence, source, stepH, agreement }>
 */
export function buildSevenDay({ strips = [], agreement = null, periods = [], today = null }) {
  const byDate = periodsByDate(periods);
  const agr = new Map((agreement?.days || []).map((d) => [d.date, d]));
  return strips.slice(0, 7).map((s) => {
    const p = byDate.get(s.date) || {};
    const a = agr.get(s.date) || null;
    return {
      date: s.date,
      name: s.date === today ? 'Today' : dayNameOfDate(s.date),
      hiC: toC(p.day),
      loC: toC(p.night),
      icon: (p.day || p.night)?.icon ?? null,
      shortForecast: (p.day || p.night)?.shortForecast ?? null,
      nightForecast: p.day && p.night ? p.night.shortForecast : null,
      blocks: s.blocks,
      sentence: s.sentence,
      source: s.source,
      stepH: s.stepH,
      agreement: a,
    };
  });
}

/**
 * Stand-in strips when the models cannot be read: the official NWS days with no
 * precipitation blocks. A model outage must not take the NWS forecast down too.
 */
export function nwsOnlyStrips(periods) {
  return [...periodsByDate(periods)].slice(0, 7).map(([date, p]) => ({
    date,
    blocks: Array.from({ length: 8 }, () => ({ type: 'none', missing: true })),
    sentence: (p.day || p.night)?.shortForecast ?? '',
    source: 'NWS',
    stepH: null,
  }));
}

/** Tooltip text for the agreement bar (derived; per ensemble). */
export function agreementTitle(a, fmtTemp, fmtPrecip) {
  if (!a?.level) return 'Ensemble agreement unavailable for this day.';
  const rows = (a.byModel || []).map(
    (r) =>
      `${r.model} (${r.n} members): high ${fmtTemp(r.tmax.p10)}–${fmtTemp(r.tmax.p90)} (10–90%), ` +
      `${Math.round(r.precip.fraction * 100)}% wet, precip ${fmtPrecip(r.precip.min)}–${fmtPrecip(r.precip.max)} (mean ${fmtPrecip(r.precip.mean)})`,
  );
  const split = a.split ? ' GEFS and AIGEFS disagree on whether it is wet — capped at Low.' : '';
  return `${AGREEMENT_WORD[a.level]} agreement (derived).${split}\n${rows.join('\n')}`;
}
