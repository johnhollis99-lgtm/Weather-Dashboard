// Caltrans CWWP2 feeds → a verdict per corridor. Keyless and CORS-enabled, so
// browser-direct (verified from the deployed origin, 2026-12-30). Each file
// settles on its own; a missing one becomes a stated gap, never an "open" road.

import { ALTERNATES, CORRIDORS } from '../lib/corridors.js';
import { corridorStatus } from '../lib/roads.js';

const feedUrl = (kind, d) => {
  const D = String(d).padStart(2, '0');
  return `https://cwwp2.dot.ca.gov/data/d${d}/${kind}/${kind}StatusD${D}.json`;
};

async function settle(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000), cache: 'no-cache' });
    if (!r.ok) throw new Error(`Caltrans returned ${r.status}`);
    const value = await r.json();
    if (!Array.isArray(value?.data)) throw new Error('unexpected response');
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export async function loadRoads({ now = Date.now() } = {}) {
  const all = [...CORRIDORS, ...ALTERNATES];
  const districts = [...new Set(all.flatMap((c) => c.districts))];
  // District 3's road-weather file has been frozen since May 2026; 9's is live.
  const wanted = [...districts.flatMap((d) => ['cc', 'lcs', 'cms'].map((k) => [k, d])), ['rwis', 9]];
  const feeds = {};
  await Promise.all(
    wanted.map(async ([k, d]) => {
      (feeds[k] ||= {})[d] = await settle(feedUrl(k, d));
    }),
  );
  return { now, status: Object.fromEntries(all.map((c) => [c.id, corridorStatus(c, feeds, now)])) };
}
