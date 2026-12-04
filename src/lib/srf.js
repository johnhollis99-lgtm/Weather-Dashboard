// NWS Surf Zone Forecast (product code SRF) — the OFFICIAL surf height, the
// HEADLINE of each surf card (the derived model is trend / calibrated outlook).
// Pure parser; the fetch lives in src/api/coast.js (api.weather.gov is
// CORS-enabled, browser-direct).
//
// Product shape (LOX / SGX, verified against both on 2026-12-03, fixtures in
// src/lib/__fixtures__/2026-12-03/srf-*.txt):
//   segments separated by "$$"; each opens with a UGC line such as
//   "CAZ362-364-041400-" (state+Z+zone, then bare numbers inheriting that
//   prefix, ">" ranges, a DDHHMM expiry), then zone names, the issue time,
//   "...HEADLINE..." lines, and periods ".THIS AFTERNOON THROUGH FRIDAY..."
//   holding dotted fields "Surf Height.......3 to 5 feet. Local sets to 6 feet."
//   whose value can wrap onto indented continuation lines.
//
// FAIL-SAFE: a number is shown only when the Surf Height text STARTS with a
// pattern below. Anything else (sub-area breakdowns, prose) yields range null,
// and the card shows the NWS words verbatim plus the product link — never a
// guessed number. A zone missing from the product → found:false (link only).

export const SRF_LIST_URL = (office) => `https://api.weather.gov/products/types/SRF/locations/${office}`;
export const SRF_PRODUCT_URL = (id) => `https://api.weather.gov/products/${id}`;
/** Human-readable product page (the raw-text link the card falls back to). */
export const SRF_PAGE_URL = (office) => `https://forecast.weather.gov/product.php?site=${office}&issuedby=${office}&product=SRF`;

/** Expand one UGC block ("CAZ362-364-041400-", "CAZ087>090-…") to zone ids. */
export function expandUgc(block) {
  const out = [];
  let prefix = null;
  for (const tok of String(block).split('-').map((t) => t.trim()).filter(Boolean)) {
    if (/^\d{6}$/.test(tok)) break; // expiry DDHHMM ends the list
    let m = tok.match(/^([A-Z]{2}[ZC])(\d{3})(?:>(\d{3}))?$/);
    if (m) {
      prefix = m[1];
    } else if ((m = tok.match(/^()(\d{3})(?:>(\d{3}))?$/)) && prefix) {
      /* bare number inherits the prefix */
    } else {
      continue;
    }
    const a = Number(m[2]);
    const b = m[3] ? Number(m[3]) : a;
    for (let n = a; n <= b; n++) out.push(`${prefix}${String(n).padStart(3, '0')}`);
  }
  return out;
}

const UGC_LINE = /^[A-Z]{2}[ZC]\d{3}[\dA-Z>-]*-$|^[\d>-]+-$/;
const FIELD = /^([A-Za-z][A-Za-z *]*?)\.{3,}\s*(.*)$/;
const PERIOD = /^\.([A-Z][A-Z0-9 /]*?)\.\.\.\s*(.*)$/;

/** Product text → { issued, segments:[{ zones, names, headlines, periods:[{ name, fields:{} }] }] }. */
export function parseSrf(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const issuedLine = lines.find((l) => /^\d{3,4} [AP]M [A-Z]{3,4} /.test(l.trim()));
  const segments = [];
  let seg = null;
  let ugc = '';
  let period = null;
  let field = null;
  const close = () => {
    if (seg?.zones.length) segments.push(seg);
    seg = null;
    period = null;
    field = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const t = line.trim();
    if (t === '$$') {
      close();
      continue;
    }
    if (!seg && UGC_LINE.test(t)) {
      ugc += t;
      if (/\d{6}-$/.test(t)) {
        seg = { zones: expandUgc(ugc), names: [], headlines: [], periods: [] };
        ugc = '';
      }
      continue;
    }
    if (!seg) continue;
    if (!period && /^[A-Z][A-Za-z .'/()]+-$/.test(t)) {
      seg.names.push(t.slice(0, -1));
      continue;
    }
    if (/^\.\.\..*\.\.\.$/.test(t)) {
      seg.headlines.push(t.replace(/^\.+|\.+$/g, ''));
      continue;
    }
    if (t === '&&') {
      period = null;
      field = null;
      continue;
    }
    let m = t.match(PERIOD);
    if (m && line.startsWith('.')) {
      period = { name: m[1].trim(), fields: {} };
      seg.periods.push(period);
      field = null;
      continue;
    }
    if (!period) continue;
    if (!t) {
      field = null;
      continue;
    }
    m = line.match(FIELD);
    if (m && !/^\s/.test(line)) {
      field = m[1].replace(/\*$/, '').trim();
      period.fields[field] = m[2].trim();
      continue;
    }
    if (field && /^\s/.test(line)) period.fields[field] = `${period.fields[field]} ${t}`.trim();
  }
  close();
  return { issued: issuedLine?.trim() ?? null, segments };
}

/**
 * The period's PEAK official range: a building/increasing/rising trend ends
 * the period bigger than it starts, so its target range is the peak; otherwise
 * the main range is. { lo, hi } in feet, or null.
 */
export function officialPeak(height) {
  if (!height) return null;
  const t = height.trend;
  if (t && /^(building|increasing|rising)$/.test(t.verb) && t.hi > height.hi) return { lo: t.lo, hi: t.hi };
  return { lo: height.lo, hi: height.hi };
}

const TREND = /\b(building|increasing|rising|subsiding|lowering|decreasing|diminishing|dropping)\s+to\s+(\d+)\s+to\s+(\d+)\s+(?:feet|foot|ft)\b/i;

/**
 * Surf Height text → { lo, hi, setsFt, trend:{ verb, lo, hi } | null } in FEET,
 * or null when the text does not start with a recognised height (fail-safe).
 */
export function parseSurfHeight(textIn) {
  const text = String(textIn || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  let lo;
  let hi;
  let m;
  if ((m = text.match(/^(\d+)\s+to\s+(\d+)\s+(?:feet|foot|ft)\b/i))) {
    lo = +m[1];
    hi = +m[2];
  } else if ((m = text.match(/^(\d+)\s+(?:feet|foot|ft)\s+or\s+less\b/i))) {
    lo = 0;
    hi = +m[1];
  } else if ((m = text.match(/^(?:around\s+|about\s+)?(\d+)\s+(?:feet|foot|ft)\b/i))) {
    lo = +m[1];
    hi = +m[1];
  } else if (/^flat\b/i.test(text)) {
    lo = 0;
    hi = 0;
  } else {
    return null;
  }
  if (!(hi >= lo)) return null;
  const sets = text.match(/\bsets\s+(?:up\s+)?to\s+(\d+)\s+(?:feet|foot|ft)\b/i);
  const tr = text.match(TREND);
  return {
    lo,
    hi,
    setsFt: sets ? +sets[1] : null,
    trend: tr ? { verb: tr[1].toLowerCase(), lo: +tr[2], hi: +tr[3] } : null,
  };
}

const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase())
    .replace(/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/g, (d) => d[0].toUpperCase() + d.slice(1));

// ---------------------------------------------------------------------------
// Period time windows
// ---------------------------------------------------------------------------
// SRF periods are named, not timed (".THIS AFTERNOON THROUGH FRIDAY...",
// ".SATURDAY..."). The window is rebuilt from the name and the product's issue
// time, in the product's own local zone (PST/PDT from the issued line):
//   TODAY · THIS MORNING · THIS AFTERNOON · REST OF TODAY   start = issue time, end = 18:00 issue day
//   THIS EVENING · TONIGHT · OVERNIGHT                      start = max(issue, 18:00), end = 06:00 next day
//   <WEEKDAY>                                               00:00 – 24:00 of its next occurrence (issue day counts)
//   <WEEKDAY> NIGHT                                         18:00 – 06:00 next day
//   A THROUGH B                                             start(A) – end(B)
// Any other name → null (that period then sets no horizon and calibrates nothing).
const ZONE_OFFSET_H = { PST: -8, PDT: -7, MST: -7, MDT: -6, AKST: -9, AKDT: -8, HST: -10 };
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const H = 3600_000;

/** "1232 PM PST Thu Dec 3 2026" → { t (UTC ms), offsetH } or null. */
export function parseIssued(line) {
  const m = String(line || '').trim().match(/^(\d{1,2})(\d{2}) ([AP])M ([A-Z]{3,4}) \w{3} (\w{3}) (\d{1,2}) (\d{4})$/i);
  if (!m) return null;
  const offsetH = ZONE_OFFSET_H[m[4].toUpperCase()];
  const mon = MONTHS.indexOf(m[5].toUpperCase());
  if (offsetH == null || mon < 0) return null;
  const hr = (+m[1] % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0);
  return { t: Date.UTC(+m[7], mon, +m[6], hr, +m[2]) - offsetH * H, offsetH };
}

/** One period name → { start, end } (UTC ms), or null when the name is not recognised. */
export function srfPeriodWindow(name, issuedAt, offsetH) {
  if (!Number.isFinite(issuedAt) || !Number.isFinite(offsetH)) return null;
  const local = new Date(issuedAt + offsetH * H); // fields read as UTC = product-local wall clock
  const day0 = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offsetH * H; // local midnight, UTC ms
  const wd0 = local.getUTCDay();
  const dayAt = (k, hour) => day0 + k * 24 * H + hour * H;
  const tok = (s) => {
    const t = s.trim().toUpperCase();
    if (/^(TODAY|THIS MORNING|THIS AFTERNOON|REST OF TODAY)$/.test(t)) return { start: issuedAt, end: dayAt(0, 18) };
    if (/^(THIS EVENING|TONIGHT|OVERNIGHT)$/.test(t)) return { start: Math.max(issuedAt, dayAt(0, 18)), end: dayAt(1, 6) };
    const m = t.match(/^([A-Z]+DAY)( NIGHT)?$/);
    const w = m ? WEEKDAYS.indexOf(m[1]) : -1;
    if (w < 0) return null;
    const k = (w - wd0 + 7) % 7;
    return m[2] ? { start: dayAt(k, 18), end: dayAt(k + 1, 6) } : { start: Math.max(issuedAt, dayAt(k, 0)), end: dayAt(k + 1, 0) };
  };
  const parts = String(name || '').split(/\s+THROUGH\s+/i);
  if (parts.length > 2) return null;
  const a = tok(parts[0]);
  const b = parts.length === 2 ? tok(parts[1]) : a;
  if (!a || !b || !(b.end > a.start)) return null;
  return { start: a.start, end: b.end };
}

/**
 * The official surf forecast for one zone: every period, NWS's own period
 * names, each with its rebuilt time window. Never throws.
 * @param {object} [opts] { issuedAt } — overrides the issued line's time (the
 *   API's issuanceTime); the local zone still comes from the issued line.
 * @returns {{ found:false } | { found:true, zones, names, headlines, periods:[{ name, text, height, window }] }}
 */
export function srfForZone(parsed, zone, { issuedAt } = {}) {
  const seg = parsed?.segments?.find((s) => s.zones.includes(zone));
  if (!seg) return { found: false };
  const iss = parseIssued(parsed.issued);
  const t0 = Number.isFinite(issuedAt) ? issuedAt : iss?.t;
  return {
    found: true,
    zones: seg.zones,
    names: seg.names,
    headlines: seg.headlines,
    periods: seg.periods.map((p) => {
      const text = p.fields['Surf Height'] ?? null;
      return { name: titleCase(p.name), text, height: text ? parseSurfHeight(text) : null, window: iss ? srfPeriodWindow(p.name, t0, iss.offsetH) : null };
    }),
  };
}
