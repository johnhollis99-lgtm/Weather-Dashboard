// Gauge geometry for the Diagnostics tiles — where a value sits along its
// significance bands (thresholds.js), as a 0–1 position on a track drawn as
// one equal-width segment per band. Pure; the bands themselves are never
// re-tuned here.
//
// Inside band i the position is linear between that band's lower and upper
// bound. The open ends get a width equal to their neighbour's: the first
// band's lower bound mirrors the second band's span below its max, and the
// last band (max: Infinity) is drawn as wide as the band before it. Values
// past either end pin to the end of the track.

import { bandOf } from './thresholds.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** { position 0–1, index, band } for a value against ascending bands, or null. */
export function bandPosition(value, bands) {
  if (value == null || !Number.isFinite(value) || !bands?.length) return null;
  const band = bandOf(value, bands);
  const i = bands.indexOf(band);
  const n = bands.length;
  const max = (k) => bands[k].max;
  const span = (k) => (k <= 0 ? (n > 1 && Number.isFinite(max(1)) ? max(1) - max(0) : Math.abs(max(0)) || 1) : max(k) - max(k - 1));
  let lo;
  let hi;
  if (i === 0) {
    hi = max(0);
    lo = hi - span(1 < n && Number.isFinite(max(1)) ? 1 : 0);
  } else {
    lo = max(i - 1);
    hi = Number.isFinite(max(i)) ? max(i) : lo + span(i - 1);
  }
  const frac = hi > lo ? clamp01((value - lo) / (hi - lo)) : 0.5;
  return { position: (i + frac) / n, index: i, band };
}
