// Small geodesy helpers shared by the Mountains and Coast sections: great-
// circle distance, sort-by-distance, and "is this location near the coast?".

const R_MI = 3958.8;
const rad = (d) => (d * Math.PI) / 180;

/** Great-circle distance in statute miles. */
export function haversineMi(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R_MI * Math.asin(Math.sqrt(a));
}

/**
 * Items sorted nearest-first from (lat, lon), each with `distanceMi` added.
 * Stable: equal distances keep registry order. An invalid origin keeps
 * registry order and sets distanceMi to null (never NaN in the UI).
 * @param {Array} items
 * @param {(item) => [number, number]} at  the item's [lat, lon]
 */
export function sortByDistance(items, lat, lon, at) {
  const ok = Number.isFinite(lat) && Number.isFinite(lon);
  return items
    .map((it, i) => {
      const [la, lo] = at(it);
      return { it, i, d: ok ? haversineMi(lat, lon, la, lo) : null };
    })
    .sort((a, b) => (a.d == null || b.d == null ? a.i - b.i : a.d - b.d || a.i - b.i))
    .map(({ it, d }) => ({ ...it, distanceMi: d }));
}

// ---------------------------------------------------------------------------
// Coast proximity
// ---------------------------------------------------------------------------
// Only used to ORDER the page (Coast before Mountains within COAST_RELEVANCE_MI
// of the ocean), so a coarse polyline is the right tool: no fetch, no key, and
// a ±10 mi error moves a section, never a number.
//
// Open-ocean coastline of the contiguous US, vertices at headlands and coastal
// towns (~30–60 mi apart). Bays and sounds (SF Bay, Puget Sound, Chesapeake,
// Long Island Sound) are deliberately NOT traced — there is no surf there, and
// "near the coast" here means "near the open ocean". Great Lakes excluded.
// Rejected alternative: Open-Meteo Marine `cell_selection=sea` returns a "sea"
// cell for Lake Tahoe and for a reservoir beside Denver (tested 2026-12-03).
export const COAST_RELEVANCE_MI = 50;

export const COASTLINES = {
  pacific: [
    [48.37, -124.62], [47.91, -124.64], [46.89, -124.11], [46.35, -124.06], [46.25, -124.05],
    [45.89, -123.96], [45.46, -123.97], [44.96, -124.02], [44.63, -124.06], [43.97, -124.11],
    [43.37, -124.32], [42.84, -124.56], [42.41, -124.42], [41.75, -124.2], [41.06, -124.14],
    [40.8, -124.19], [40.44, -124.41], [40.03, -124.07], [39.45, -123.81], [38.95, -123.74],
    [38.33, -123.05], [38.0, -122.97], [37.81, -122.48], [37.46, -122.44], [36.96, -122.02],
    [36.6, -121.89], [36.31, -121.9], [35.67, -121.28], [35.37, -120.86], [34.9, -120.67],
    [34.45, -120.47], [34.4, -119.7], [34.27, -119.29], [34.09, -119.06], [34.03, -118.68],
    [34.01, -118.5], [33.74, -118.41], [33.75, -118.19], [33.65, -118.0], [33.6, -117.88],
    [33.46, -117.7], [33.42, -117.62], [33.19, -117.38], [33.15, -117.35], [32.85, -117.27],
    [32.67, -117.24], [32.53, -117.12],
  ],
  gulf: [
    [26.07, -97.16], [27.6, -97.2], [28.45, -96.4], [28.95, -95.36], [29.3, -94.79],
    [29.7, -93.85], [29.77, -93.33], [29.5, -91.85], [29.24, -90.0], [28.98, -89.4],
    [30.36, -89.09], [30.23, -88.03], [30.33, -87.21], [30.16, -85.7], [29.72, -84.98],
    [29.14, -83.03], [27.62, -82.76], [26.14, -81.8], [25.12, -81.09], [24.55, -81.8],
  ],
  atlantic: [
    [25.77, -80.13], [26.71, -80.03], [28.4, -80.6], [29.21, -81.01], [30.33, -81.39],
    [32.0, -80.85], [32.75, -79.87], [33.69, -78.87], [33.84, -77.96], [34.6, -76.53],
    [35.22, -75.53], [35.8, -75.55], [36.85, -75.97], [37.93, -75.38], [38.34, -75.08],
    [38.93, -74.91], [39.36, -74.42], [40.47, -74.0], [40.58, -73.82], [41.07, -71.86],
    [41.48, -71.31], [41.68, -69.95], [42.05, -70.19], [42.36, -71.05], [42.65, -70.62],
    [43.07, -70.71], [43.66, -70.25], [44.1, -69.1], [44.39, -68.2], [44.9, -66.98],
  ],
};

// Point-to-segment distance on a local equirectangular projection (fine at
// these scales: segments are < 100 mi and the answer is compared with 50 mi).
function segDistMi(lat, lon, a, b) {
  const kx = Math.cos(rad(lat)) * 69.17;
  const ky = 69.05;
  const ax = (a[1] - lon) * kx;
  const ay = (a[0] - lat) * ky;
  const bx = (b[1] - lon) * kx;
  const by = (b[0] - lat) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Approximate distance (mi) to the nearest open-ocean coastline; Infinity for an invalid point. */
export function distanceToCoastMi(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return Infinity;
  let best = Infinity;
  for (const line of Object.values(COASTLINES)) {
    for (let i = 0; i + 1 < line.length; i++) best = Math.min(best, segDistMi(lat, lon, line[i], line[i + 1]));
  }
  return best;
}

export const isCoastal = (lat, lon, mi = COAST_RELEVANCE_MI) => distanceToCoastMi(lat, lon) <= mi;
