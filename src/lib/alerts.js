// NWS alert parser — tier, timing and qualifiers for the banner and The Read's
// official hazard chips.
//
// THE RULE (locked): fail safe.
//   1. Never suppress. Every alert NWS returns comes back out — no filtering by
//      tier, elevation, area, expiry or anything else. parseAlerts(xs).length
//      === xs.length, always.
//   2. When the parse is uncertain, escalate, never downgrade: an unknown event
//      ranks with warnings; a conflict between the event name and the VTEC
//      significance takes the HIGHER tier.
//   3. On an ambiguous parse, show the NWS text verbatim instead of a
//      paraphrase. This dashboard never restates an alert's numbers or
//      elevations in its own words when it is not certain it read them right.
//
// Pure. Input: the objects src/api/nws.js getActiveAlerts() returns.

export const TIERS = ['warning', 'watch', 'advisory', 'statement'];
// Display rank: lower is more prominent. 'unknown' ranks WITH warnings (rule 2).
export const TIER_RANK = { warning: 0, unknown: 0, watch: 1, advisory: 2, statement: 3 };

// VTEC significance letter → tier (NWS Directive 10-1703).
const VTEC_SIG = { W: 'warning', A: 'watch', Y: 'advisory', S: 'statement' };

/** Tier from the P-VTEC string(s), or null if absent/unparseable. */
export function tierFromVtec(vtec) {
  const list = Array.isArray(vtec) ? vtec : vtec ? [vtec] : [];
  const tiers = list
    .map((v) => /^\/[OTEX]\.[A-Z]{3}\.[A-Z]{4}\.[A-Z]{2}\.([WAYSFON])\.\d{4}\./.exec(String(v).trim())?.[1])
    .map((sig) => (sig ? VTEC_SIG[sig] ?? null : null))
    .filter(Boolean);
  if (!tiers.length) return null;
  return tiers.sort((a, b) => TIER_RANK[a] - TIER_RANK[b])[0]; // highest
}

/** Tier from the event name's last word ("Winter Storm Warning" → warning), or null. */
export function tierFromEvent(event) {
  const e = String(event ?? '').trim();
  if (/\bwarning$/i.test(e)) return 'warning';
  if (/\bwatch$/i.test(e)) return 'watch';
  if (/\badvisory$/i.test(e)) return 'advisory';
  if (/\b(statement|outlook|message|forecast)$/i.test(e)) return 'statement';
  return null;
}

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * The "* WHAT...", "* WHERE...", "* WHEN...", "* IMPACTS..." segments of an NWS
 * description. Text is kept verbatim (whitespace collapsed).
 */
export function segments(description) {
  const out = {};
  const re = /\*\s*([A-Z][A-Z /]+?)\.\.\.([\s\S]*?)(?=\n\s*\*\s*[A-Z][A-Z /]+?\.\.\.|$)/g;
  let m;
  while ((m = re.exec(String(description ?? '')))) out[m[1].trim().toLowerCase()] = squash(m[2]);
  return out;
}

const ELEV_RE = /\b(above|below|over|under|at and above|at and below)\s+(\d[\d,]*)\s*(?:ft|feet|foot)\b/gi;

/**
 * Elevation qualifier in the WHAT text.
 * @returns {null | { text, ambiguous, ft?, dir? }}
 *   exactly one clean phrase → { text: the sentence it sits in, ft, dir, ambiguous:false }
 *   two or more phrases, or one alongside a second set of amounts → ambiguous:
 *   { text: the WHAT paragraph verbatim, ambiguous:true }. The caller shows
 *   `text` as-is either way; nothing here decides whether the alert "applies".
 */
export function elevationQualifier(what) {
  if (!what) return null;
  const hits = [...what.matchAll(ELEV_RE)];
  if (!hits.length) return null;
  if (hits.length > 1) return { text: what, ambiguous: true };
  const h = hits[0];
  // The sentence containing the phrase.
  const start = what.lastIndexOf('.', h.index) + 1;
  const endDot = what.indexOf('.', h.index + h[0].length);
  const sentence = what.slice(start, endDot < 0 ? undefined : endDot + 1).trim();
  return { text: sentence, ambiguous: false, ft: Number(h[2].replace(/,/g, '')), dir: h[1].toLowerCase() };
}

/**
 * @param {object} a  getActiveAlerts() item
 * @returns {{ id, event, tier, rank, official:true, ambiguous, reasons:string[],
 *             headline, what, where, when, qualifier, severity, onset, ends, expires, area }}
 */
export function parseAlert(a) {
  const reasons = [];
  const event = squash(a?.event) || 'Unnamed NWS alert';
  const byEvent = tierFromEvent(a?.event);
  const byVtec = tierFromVtec(a?.vtec);
  let tier;
  if (byEvent && byVtec && byEvent !== byVtec) {
    tier = TIER_RANK[byEvent] <= TIER_RANK[byVtec] ? byEvent : byVtec;
    reasons.push(`event name says ${byEvent}, VTEC says ${byVtec} — shown as ${tier}`);
  } else {
    tier = byVtec ?? byEvent;
  }
  if (!tier) {
    tier = 'unknown';
    reasons.push('alert type not recognised — shown with warnings');
  }
  // Extreme severity on a lower tier is a contradiction worth surfacing, and
  // the fail-safe reading of it is the higher one.
  if (a?.severity === 'Extreme' && TIER_RANK[tier] > 0) {
    reasons.push(`severity Extreme on a ${tier} — shown with warnings`);
    tier = tier === 'unknown' ? 'unknown' : 'warning';
  }

  const seg = segments(a?.description);
  const qualifier = elevationQualifier(seg.what);
  if (qualifier?.ambiguous) reasons.push('more than one elevation qualifier — NWS text shown verbatim');

  return {
    id: a?.id ?? `${event}-${a?.onset ?? ''}`,
    event,
    tier,
    rank: TIER_RANK[tier],
    official: true,
    ambiguous: reasons.length > 0,
    reasons,
    // NWS's own short headline, verbatim, preferred over the issuance line.
    headline: squash(a?.nwsHeadline) || squash(a?.headline) || null,
    what: seg.what ?? null,
    where: seg.where ?? null,
    when: seg.when ?? null,
    qualifier,
    severity: a?.severity ?? null,
    onset: a?.onset ?? null,
    ends: a?.ends ?? a?.expires ?? null,
    expires: a?.expires ?? null,
    area: a?.areaDesc ?? null,
  };
}

/** Every alert, parsed, most prominent first. Never drops one (rule 1). */
export function parseAlerts(list) {
  const xs = Array.isArray(list) ? list : [];
  return xs
    .map((a, i) => ({ ...parseAlert(a), _i: i }))
    .sort((a, b) => a.rank - b.rank || a._i - b._i)
    .map(({ _i, ...rest }) => rest);
}
