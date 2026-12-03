// 7-day ensemble agreement: per local day, how tightly do the members agree on
// (a) the high temperature and (b) whether it precipitates at all?
//
// Pure. Input is an Open-Meteo /v1/ensemble response (timeformat=unixtime,
// timezone=auto), possibly carrying several ensembles at once. This is a
// DERIVED read of model agreement — not an official probability.

import { MEASURABLE_MM } from './snowLevel.js';

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------
// Tmax spread = standard deviation of the members' daily highs, °C.
//   ≤ 1.5 °C (≈ 2.7 °F) high · ≤ 3.0 °C (≈ 5.4 °F) med · otherwise low.
// A 1.5 °C sd means ~2/3 of members sit within ±3 °F of the mean — tight enough
// that the deterministic high is trustworthy; past 3 °C the members are telling
// genuinely different stories (frontal timing, inversion vs mixed out).
export const TMAX_SD_HIGH_C = 1.5;
export const TMAX_SD_MED_C = 3.0;

// Precip agreement = the share of members on the majority side of "≥ 0.01 in
// that day": max(f, 1 − f), where f = fraction of members ≥ 0.01 in.
//   ≥ 0.8 high · ≥ 0.6 med · otherwise low.
// 0.8 = at least 25 of 31 members agree; below 0.6 (fewer than 19 of 31) it is
// close to a coin flip whether the day is wet at all.
export const PRECIP_AGREE_HIGH = 0.8;
export const PRECIP_AGREE_MED = 0.6;

export const DAYS = 7;

const RANK = { high: 0, med: 1, low: 2 };
export const worstLevel = (...ls) => ls.filter(Boolean).reduce((w, l) => (RANK[l] > RANK[w] ? l : w), 'high');

export const tmaxLevel = (sdC) => (sdC <= TMAX_SD_HIGH_C ? 'high' : sdC <= TMAX_SD_MED_C ? 'med' : 'low');
export const precipLevel = (agree) => (agree >= PRECIP_AGREE_HIGH ? 'high' : agree >= PRECIP_AGREE_MED ? 'med' : 'low');

// Local calendar date for an epoch-ms instant, given the response's fixed
// UTC offset (Open-Meteo returns one offset per response; fine for 7 days
// unless a DST switch lands inside the window — then a day is off by an hour
// at its edge, which cannot change a daily high or a yes/no precip vote much).
export const localDate = (tMs, utcOffsetSec) => new Date(tMs + utcOffsetSec * 1000).toISOString().slice(0, 10);

const sd = (xs) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};
const quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
};

/**
 * Group an ensemble response's hourly keys into members for one model.
 * Keys look like `temperature_2m` (control) and `temperature_2m_member07`,
 * suffixed `_<modelId>` when several ensembles are requested together.
 */
export function membersFor(hourly, varName, modelId, multi) {
  const re = multi
    ? new RegExp(`^${varName}(?:_member(\\d+))?_${modelId}$`)
    : new RegExp(`^${varName}(?:_member(\\d+))?$`);
  const out = {};
  for (const [k, arr] of Object.entries(hourly)) {
    const m = re.exec(k);
    if (m && Array.isArray(arr) && arr.some((v) => v != null)) out[m[1] ?? '00'] = arr;
  }
  return out;
}

/**
 * Per-day agreement for one ensemble.
 * @returns Array<{ date, n, tmax:{mean, sd, p10, p90, level}, precip:{fraction, agree, level, mean, min, max (mm)}, level }>
 */
export function ensembleAgreement(json, modelId, { multi = true, days = DAYS } = {}) {
  const h = json?.hourly;
  if (!h?.time?.length) return [];
  const off = json.utc_offset_seconds ?? 0;
  const T = membersFor(h, 'temperature_2m', modelId, multi);
  const P = membersFor(h, 'precipitation', modelId, multi);
  const ids = Object.keys(T).filter((k) => P[k]);
  if (!ids.length) return [];

  const dates = h.time.map((s) => localDate(s * 1000, off));
  const order = [...new Set(dates)].slice(0, days);

  return order.map((date) => {
    const idx = dates.map((d, i) => (d === date ? i : -1)).filter((i) => i >= 0);
    const highs = [];
    const totals = [];
    for (const id of ids) {
      const t = idx.map((i) => T[id][i]).filter((v) => v != null);
      const p = idx.map((i) => P[id][i]).filter((v) => v != null);
      // A member must cover most of the day to vote (guards a ragged tail).
      if (t.length >= idx.length * 0.75) highs.push(Math.max(...t));
      if (p.length >= idx.length * 0.75) totals.push(p.reduce((a, b) => a + b, 0));
    }
    if (!highs.length || !totals.length) return { date, n: 0, tmax: null, precip: null, level: null };
    const tsd = sd(highs);
    const fraction = totals.filter((v) => v >= MEASURABLE_MM).length / totals.length;
    const agree = Math.max(fraction, 1 - fraction);
    const tmax = {
      mean: highs.reduce((a, b) => a + b, 0) / highs.length,
      sd: tsd,
      p10: quantile(highs, 0.1),
      p90: quantile(highs, 0.9),
      level: tmaxLevel(tsd),
    };
    // Member daily totals (mm) — the spread the old Confidence panel showed.
    const precip = {
      fraction,
      agree,
      level: precipLevel(agree),
      mean: totals.reduce((a, b) => a + b, 0) / totals.length,
      min: Math.min(...totals),
      max: Math.max(...totals),
    };
    return { date, n: Math.min(highs.length, totals.length), tmax, precip, level: worstLevel(tmax.level, precip.level) };
  });
}

/**
 * Every ensemble side by side, plus a combined per-day level = the worst of
 * the available ensembles. Two independent ensembles (physics GEFS vs AI GEFS)
 * that each agree internally but disagree WITH EACH OTHER are not "high
 * confidence", so a cross-ensemble split on the precip vote (|Δf| ≥ 0.5) also
 * caps the day at low.
 * @param {Array<{id,label}>} models
 */
export function combinedAgreement(json, models, opts) {
  const multi = models.length > 1;
  const per = models.map((m) => ({ ...m, days: ensembleAgreement(json, m.id, { multi, ...opts }) }));
  const present = per.filter((p) => p.days.some((d) => d.n > 0));
  const dates = present[0]?.days.map((d) => d.date) ?? [];
  const days = dates.map((date) => {
    const rows = present.map((p) => ({ model: p.label, ...p.days.find((d) => d.date === date) })).filter((r) => r.n > 0);
    const fr = rows.map((r) => r.precip.fraction);
    const split = fr.length > 1 && Math.max(...fr) - Math.min(...fr) >= 0.5;
    return {
      date,
      byModel: rows,
      split,
      level: rows.length ? (split ? 'low' : worstLevel(...rows.map((r) => r.level))) : null,
    };
  });
  return { ensembles: per.map((p) => ({ id: p.id, label: p.label, present: present.includes(p) })), days };
}
