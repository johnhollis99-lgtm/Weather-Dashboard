// Location-local clock labels from epoch ms + the forecast's fixed UTC offset
// (Open-Meteo returns one offset per response). Never the browser's timezone:
// the dashboard describes the PICKED place, which may be three zones away.

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const local = (t, off) => new Date(t + (off ?? 0) * 1000);

export const localHour = (t, off) => local(t, off).getUTCHours();
export const localDateStr = (t, off) => local(t, off).toISOString().slice(0, 10);
export const dayName = (t, off) => DAY[local(t, off).getUTCDay()];
/** 'YYYY-MM-DD' → 'Thu' (the date is already local). */
export const dayNameOfDate = (date) => DAY[new Date(`${date}T12:00:00Z`).getUTCDay()];

/** "3 PM", "4:45 PM"; `short` → "3P", "4:45P". Minutes shown only when non-zero. */
export function clock(t, off, { short = false } = {}) {
  const d = local(t, off);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const h12 = h % 12 || 12;
  const ap = h >= 12 ? 'PM' : 'AM';
  const mm = m ? `:${String(m).padStart(2, '0')}` : '';
  return short ? `${h12}${mm}${ap[0]}` : `${h12}${mm} ${ap}`;
}

/** clock(), prefixed with the day name when t is not on `refT`'s local date. */
export function clockDay(t, off, refT, opts) {
  const c = clock(t, off, opts);
  return localDateStr(t, off) === localDateStr(refT, off) ? c : `${dayName(t, off)} ${c}`;
}

/** Local midnight (epoch ms) of the local date containing t. */
export function localMidnight(t, off) {
  const d = local(t, off);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - (off ?? 0) * 1000;
}

/** Epoch ms of local midnight that starts 'YYYY-MM-DD'. */
export const midnightOfDate = (date, off) => Date.parse(`${date}T00:00:00Z`) - (off ?? 0) * 1000;

/** Round t to the nearest `min` minutes. */
export const roundTo = (t, min) => Math.round(t / (min * 60_000)) * min * 60_000;
