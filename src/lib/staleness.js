// Frame-age verdict for animated imagery. Pure: callers pass `now`, so the rule
// is testable without a clock.
//
// Moved here verbatim from the retired radar-frame module when the tiled radar
// panel was removed (2026-12-03). The Satellite panel was its other consumer and
// still uses it, so it outlived the radar code it was written for.

export const STALE_THRESHOLD_MIN = 15;

/**
 * Is the newest frame too old to trust?
 *
 * Returns a verdict the panel renders verbatim. `basis` travels with it so the
 * UI can say WHOSE freshness this describes (e.g. an observed product time vs.
 * a time inferred from elsewhere).
 */
export function evaluateStaleness({ newestTime, now, thresholdMin = STALE_THRESHOLD_MIN, basis = 'observed' }) {
  if (newestTime == null) {
    return { level: 'unknown', ageMin: null, basis, message: 'Frame age unavailable.' };
  }
  const t = now instanceof Date ? now.getTime() : now;
  const ageMin = (t - newestTime) / 60_000;
  if (ageMin < 0) {
    // A future frame means clock skew, not freshness. Say so rather than
    // reporting a negative age as if it were extra-fresh.
    return { level: 'unknown', ageMin, basis, message: 'Frame time is ahead of this device’s clock.' };
  }
  if (ageMin > thresholdMin) {
    return {
      level: 'stale',
      ageMin,
      basis,
      message: `Newest frame is ${Math.round(ageMin)} min old (threshold ${thresholdMin} min).`,
    };
  }
  return { level: 'fresh', ageMin, basis, message: `Newest frame ${Math.round(ageMin)} min old.` };
}
