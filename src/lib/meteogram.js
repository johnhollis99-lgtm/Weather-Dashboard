// Meteogram — the pure half: which hours are shown, what each lane plots,
// colours, ticks, and label placement. The component (Meteogram.jsx) only
// turns these numbers into SVG.
//
// Everything here works in SI (°C, mm/h, m/s, ft for snow level — feet because
// pass elevations are feet in passes.js); unit conversion happens at the axis.

import { bestHourly, stepLabel } from './modelSuite.js';
import { hourPhase } from './timingStrips.js';
import { localMidnight, midnightOfDate } from './localClock.js';
import { firstBelow } from './snowLevel.js';

const H = 3600_000;
export const DEFAULT_WINDOW_H = 48;

// Lines, top of the legend to the bottom. Primary (glow) = the two
// convection-allowing models the freshest-run rule chooses between.
export const MODEL_STYLE = {
  RRFS: { color: '#5CC8FF', width: 2.5, glow: true },
  HRRR: { color: '#FFB547', width: 2.2, glow: true },
  NBM: { color: '#B79CFF', width: 1.6, dash: '5 3' },
  GFS: { color: '#A3B3C4', width: 1.4, dash: '2 3' },
  AIGFS: { color: '#FF8FB1', width: 1.4, dash: '7 3' },
};
export const DEWPOINT_COLOR = '#3E9F6E';
export const NWS_COLOR = '#E7EEF5';
// Gusts at/above this (m/s, ≈ 29 mph) hatch the sky lane and turn the Now
// card's gust marker amber — one number, one meaning, app-wide.
export const GUST_HATCH_MS = 12.9;

/** [t0, t1) for the default 48 h from the current hour, or one local day. */
export function meteogramWindow({ now, day = null, off = 0, hours = DEFAULT_WINDOW_H }) {
  if (day) {
    const t0 = midnightOfDate(day, off);
    return { t0, t1: t0 + 24 * H, hours: 24, day };
  }
  const t0 = Math.floor(now / H) * H;
  return { t0, t1: t0 + hours * H, hours, day: null };
}

/**
 * Per-hour rows for the window.
 * @returns {{ times, rows: Array<{ t, best, byModel: {[label]: hour}, nws, snow }>, models: string[],
 *             stepLabel, chosenModels: string[], nowcastEnd: number|null }}
 */
export function meteogramData({ suite, nowcast = null, snowSeries = [], nwsHourly = [], window, now }) {
  const best = bestHourly(suite);
  const byT = new Map(best.map((b, i) => [b.t, i]));
  const snowByT = new Map((snowSeries || []).map((p) => [p.t, p]));
  const nwsByT = new Map((nwsHourly || []).map((p) => [p.t, p]));
  const times = [];
  for (let t = window.t0; t < window.t1; t += H) times.push(t);

  const rows = times.map((t) => {
    const i = byT.get(t);
    const byModel = {};
    for (const m of suite.models) {
      const h = i != null ? m.hours[i] : null;
      if (h && (h.T != null || h.precip != null)) byModel[m.model] = h;
    }
    const pick = i != null ? best[i].pick : null;
    const phase = pick ? hourPhase(pick.h.precip, pick.h.snow) : 'none';
    return { t, best: pick, phase, byModel, nws: nwsByT.get(t) ?? null, snow: snowByT.get(t) ?? null };
  });

  const picks = rows.map((r) => r.best).filter(Boolean);
  const chosenModels = [...new Set(picks.map((p) => p.model))];
  const models = suite.models.filter((m) => m.present !== false && rows.some((r) => r.byModel[m.model])).map((m) => m.model);

  // The 15-min products' ACTUAL reach, from their own data (not a fixed 18 h).
  let nowcastEnd = null;
  for (const m of nowcast || []) {
    if (!m.coverageH || !m.steps?.length) continue;
    const end = m.steps[0].t + m.coverageH * H;
    if (nowcastEnd == null || end > nowcastEnd) nowcastEnd = end;
  }
  return {
    times,
    rows,
    models,
    chosenModels,
    stepLabel: stepLabel(picks.map((p) => p.precipStepH)),
    nowcastEnd,
    nowcastStart: nowcastEnd != null ? Math.max(now, window.t0) : null,
  };
}

/** min/max of the visible models' values at each hour (null with < 2 values). */
export function spreadBand(rows, visible, key = 'T') {
  return rows.map((r) => {
    const vs = visible.map((m) => r.byModel[m]?.[key]).filter((v) => v != null);
    return vs.length >= 2 ? { t: r.t, min: Math.min(...vs), max: Math.max(...vs) } : null;
  });
}

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, f) => {
  const [x, y] = [hex(a), hex(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * f).toString(16).padStart(2, '0')).join('')}`;
};
// Ramp end-points and the rate (mm/h liquid) at which each reaches full colour.
export const PRECIP_RAMP = {
  rain: { from: '#2BB673', to: '#E8D23A', fullMmH: 5 }, // green → yellow at ~0.2 in/hr
  snow: { from: '#9BDDFF', to: '#8C7BFF', fullMmH: 2.5 }, // blue → violet at ~0.1 in/hr liquid
  mix: { from: '#E3A8FF', to: '#FF6FB5', fullMmH: 4 },
};
export function precipColor(type, mmH) {
  const r = PRECIP_RAMP[type] || PRECIP_RAMP.rain;
  const f = Math.max(0, Math.min(1, Math.sqrt((mmH ?? 0) / r.fullMmH)));
  return mix(r.from, r.to, f);
}

// WMO weather code → glyph, for the sky lane. Night uses the moon for clear.
export function skyIcon(code, localHour) {
  const night = localHour < 6 || localHour >= 18;
  if (code == null) return '';
  if (code >= 95) return '⛈';
  if (code >= 85 || (code >= 71 && code <= 77)) return '❄';
  if (code >= 80) return '🌦';
  if (code >= 61) return '🌧';
  if (code >= 51) return '🌦';
  if (code >= 45) return '🌫';
  if (code >= 3) return '☁';
  if (code >= 1) return night ? '☁' : '⛅';
  return night ? '🌙' : '☀';
}

// ---------------------------------------------------------------------------
// Axes and placement
// ---------------------------------------------------------------------------

/** ~n "nice" ticks spanning [lo, hi]. */
export function niceTicks(lo, hi, n = 4) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? 10 * p;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Smallest stride (h) from `options` whose spacing is ≥ minPx. */
export function strideFor(pxPerHour, minPx, options = [1, 2, 3, 6, 12, 24]) {
  return options.find((s) => s * pxPerHour >= minPx) ?? options.at(-1);
}

/** Monospace width estimate for a label (px). */
export const textWidth = (s, fontPx = 10) => String(s).length * fontPx * 0.62;

/**
 * 1-D de-overlap along y: labels [{y, h, ...}] keep order and are pushed apart
 * to at least their heights, clamped to [min, max]. Returns new array with `y`
 * (placed) and `y0` (the original anchor, for a leader line).
 */
export function spreadY(labels, { min, max }) {
  const L = labels.map((l) => ({ ...l, y0: l.y })).sort((a, b) => a.y0 - b.y0);
  for (let i = 1; i < L.length; i++) {
    const need = L[i - 1].y + (L[i - 1].h + L[i].h) / 2;
    if (L[i].y < need) L[i].y = need;
  }
  // If the stack ran off the bottom, push it back up, then re-check the top.
  const over = L.length ? L.at(-1).y + L.at(-1).h / 2 - max : 0;
  if (over > 0) for (const l of L) l.y -= over;
  for (let i = 0; i < L.length; i++) {
    const floor = i === 0 ? min + L[0].h / 2 : L[i - 1].y + (L[i - 1].h + L[i].h) / 2;
    if (L[i].y < floor) L[i].y = floor;
  }
  return L;
}

/**
 * Place callouts along one row without overlap. items: [{x, text, fontPx, priority}].
 * Higher priority places first at its anchor (clamped to [xmin, xmax]); a later
 * item that would overlap tries shifting left/right by its own width, else is
 * dropped. Returns placed items with x (left edge) and w.
 */
export function placeRow(items, { xmin, xmax, gap = 8 }) {
  const placed = [];
  const clear = (x, w) => placed.every((p) => x + w + gap <= p.x || p.x + p.w + gap <= x);
  const order = [...items].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  for (const it of order) {
    const w = textWidth(it.text, it.fontPx ?? 10);
    if (w > xmax - xmin) continue;
    const clamp = (x) => Math.max(xmin, Math.min(xmax - w, x));
    const x = [it.x - w / 2, it.x + 6, it.x - w - 6].map(clamp).find((cx) => clear(cx, w));
    if (x != null) placed.push({ ...it, x, w });
  }
  return placed;
}

/** Arrow sampling: every 3 h when the label fits ("SW 18" ≈ 48 px), else coarser. */
export const arrowStride = (pxPerHour) => strideFor(pxPerHour, 50, [3, 6, 12, 24]);

// ---------------------------------------------------------------------------
// Snow level
// ---------------------------------------------------------------------------

/** Pass label: "Echo Summit" → "Echo". */
export const shortPassName = (name) => String(name).replace(/\s+(Summit|Pass|Grade)$/i, '');

/**
 * Crossing markers inside the window: for each reference (pass), the first
 * hour the shown snow level drops below it — skipped when it is already below
 * at the start of the window (nothing is "reaching" it then).
 */
export function crossingsInWindow(snowRows, refs, window) {
  const pts = snowRows.filter((p) => p && p.ft != null && p.t >= window.t0 && p.t < window.t1);
  return refs
    .map((r) => ({ ref: r, c: firstBelow(pts, r.elevationFt, { from: window.t0 }) }))
    .filter((x) => x.c && !x.c.alreadyBelow)
    .map((x) => ({ ...x.ref, t: x.c.t, ft: x.c.ft }));
}

/** Local midnights strictly inside (t0, t1). */
export function midnightsIn(t0, t1, off) {
  const out = [];
  for (let m = localMidnight(t0, off) + 24 * H; m < t1; m += 24 * H) out.push(m);
  return out;
}
