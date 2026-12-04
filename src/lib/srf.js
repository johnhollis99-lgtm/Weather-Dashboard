// NWS Surf Zone Forecast (product code SRF) — the OFFICIAL surf height shown
// beside the derived one on each surf card. Pure parser; the fetch lives in
// src/api/coast.js (api.weather.gov is CORS-enabled, browser-direct).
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

const titleCase = (s) => s.toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/**
 * The official surf forecast for one zone: its first two periods (NWS's own
 * period names — "today" and the next). Never throws.
 * @returns {{ found:false } | { found:true, names, headlines, periods:[{ name, text, height }] }}
 */
export function srfForZone(parsed, zone) {
  const seg = parsed?.segments?.find((s) => s.zones.includes(zone));
  if (!seg) return { found: false };
  return {
    found: true,
    names: seg.names,
    headlines: seg.headlines,
    periods: seg.periods.slice(0, 2).map((p) => {
      const text = p.fields['Surf Height'] ?? null;
      return { name: titleCase(p.name), text, height: text ? parseSurfHeight(text) : null };
    }),
  };
}
