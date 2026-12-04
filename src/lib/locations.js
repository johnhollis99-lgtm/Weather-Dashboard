// Location presets and per-location source selection (GOES sector, Tahoe
// elevations, CA/NV road state).

export const PRESETS = [
  { name: 'Lake Tahoe', lat: 39.0968, lon: -120.0324 },
  { name: 'San Francisco', lat: 37.7749, lon: -122.4194 },
  { name: 'Reno', lat: 39.5296, lon: -119.8138 },
  { name: 'Seattle', lat: 47.6062, lon: -122.3321 },
  { name: 'Denver', lat: 39.7392, lon: -104.9903 },
];

export const DEFAULT_LOCATION = PRESETS[0];

// GOES-West (GOES-18) regional sector for a lat/lon. Returns the CDN sector
// code AND the square image size that sector actually publishes (they differ:
// psw/pnw are 1200×1200, wus is 1000×1000).
//   psw = Pacific Southwest, pnw = Pacific Northwest, wus = Western U.S. (wide)
export function goesSectorConfig(lat, lon) {
  if (lat >= 42 && lon <= -116) return { code: 'pnw', size: '1200x1200' };
  if (lon <= -114) return { code: 'psw', size: '1200x1200' };
  return { code: 'wus', size: '1000x1000' }; // interior west / Rockies (Denver)
}

// Tahoe lake level (feet) — the floor of the snow-level comparison.
export const TAHOE_LAKE_FT = 6225;

// The passes themselves moved to src/lib/passes.js, which is now the single
// source of truth for pass elevation, forecast grid, road jurisdiction, and
// observation sites. Two lists of pass elevations is how 'Donner Summit'
// carried 7,056 ft — the old US-40 pass, a different road — for months without
// anything failing. Do not reintroduce a second one here.

// Is this location in/around the Tahoe basin (so the lake/pass context applies)?
export function isTahoeArea(lat, lon) {
  return Math.abs(lat - 39.0968) < 1.1 && Math.abs(lon - -120.0324) < 1.1;
}

// Road-conditions state selection. Uses a geocoded admin name when available,
// otherwise rough bounding boxes. Returns 'CA' | 'NV' | other code | null.
export function roadState(lat, lon, adminName) {
  if (adminName) {
    if (/california/i.test(adminName)) return 'CA';
    if (/nevada/i.test(adminName)) return 'NV';
  }
  // Nevada box.
  if (lat >= 35 && lat <= 42 && lon >= -120.0 && lon <= -114.0) return 'NV';
  // California box (west of NV).
  if (lat >= 32.5 && lat <= 42 && lon >= -124.6 && lon < -114.1) return 'CA';
  return adminName || null;
}
