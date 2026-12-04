// Surf-spot registry — identity, geometry, and observation sources for the
// Coast section. Same editing rule as passes.js / resorts.js: every derived
// number names its authority; change it only by re-deriving.
//
// Verified 2026-12-03 against:
//   OpenStreetMap  natural=coastline ways (Overpass) — beach orientation
//   NDBC           activestations.xml + data/realtime2/<id>.txt — buoys
//                  (CDIP buoys are published there too, under their 46xxx ids)
//   NOAA CO-OPS    mdapi stations.json?type=tidepredictions — tide stations
//
// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------
// beachAzimuth — the direction the beach FACES (seaward normal), degrees true.
//   Measured: length-weighted mean bearing of the OSM coastline within 1.2 km
//   of the spot, + 90° (OSM draws coastline with land on the left).
// swellWindow — [from, to] clockwise, in FROM-direction degrees: the arc a
//   swell can arrive from without crossing LAND. Edges are the bearings to the
//   headlands that close the beach's view of the sea (named per spot below),
//   great-circle from the spot coordinates. Past an edge the swell still
//   bends in, fading to 0 over EDGE_SOFT_DEG (surf.js).
// shadows — the ISLANDS inside that window: { by, from, to, mi } = the bearing
//   arc the island subtends from the spot (from its tips, rounded outward) and
//   its distance. surf.js turns distance into a transmission factor (near
//   islands block more; far shadows fill in by diffraction). Overlapping arcs
//   do not compound: a ray is as blocked as its MOST blocking island.
//   Island tips used (2026-12-03): San Miguel 34.04,-120.44 / 34.03,-120.31 ·
//   Santa Rosa 34.02,-120.24 / 33.90,-120.05 / 33.97,-119.97 · Santa Cruz
//   34.05,-119.92 / 33.97,-119.75 / 34.06,-119.55 · Anacapa 34.01,-119.44 /
//   34.015,-119.36 · Santa Barbara I. 33.48,-119.04 · San Nicolas 33.27,-119.58
//   / 33.22,-119.45 · Santa Catalina 33.48,-118.60 / 33.30,-118.31 · San
//   Clemente 33.03,-118.60 / 32.82,-118.35.
// offshore — which OFFSHORE_POINTS entry supplies the spot's swell. It must be
//   UNSHADOWED deep water, upstream of every island above, so the shadow is
//   applied exactly once, here. (A nearshore model cell inside the Bight is
//   already partly shadowed by the wave model; shadowing it again double-
//   counts, and its dominant partition is often local wind-sea, not swell.)
// wraps — optional [from, to] for a point break that refraction feeds from
//   beyond its plane-beach exposure; see Ventura. Words only, never numbers.
// srf — the NWS Surf Zone Forecast (product SRF) office and UGC zone that
//   covers the spot: the official number, the card's HEADLINE. zoneWide: the
//   zone describes far more coast than this one break (a whole county's
//   beaches, or a segment shared with the neighbouring zone), so the card
//   captions the number "zone-wide". As of 2026-12-03 every zone here is:
//   CAZ043 = all San Diego County beaches; CAZ362 Malibu Coast shares one
//   segment with CAZ364 Los Angeles County Beaches (Malibu → Long Beach);
//   CAZ354 = Rincon → Mugu. A segment covering several zones is also
//   captioned zone-wide whatever this flag says (src/api/coast.js).
//
// ---------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------
// buoys — ordered by preference; the card uses the FIRST whose latest row has
//   a valid wave height (WVHT) no older than BUOY_MAX_AGE_H (surf.js), and
//   says which one it used. NDBC sends no CORS header → /api/obs/ndbc.
// tideStation — a HARMONIC (type R) CO-OPS station: subordinate stations only
//   publish high/low times, and the 24 h sparkline needs the hourly curve.
//   Fetched from the browser (CO-OPS is CORS-enabled).
//
// Ventura (asked: any CDIP buoy nearer than 46025?): Anacapa Passage
//   46217 (CDIP 111) is nearer but has NO realtime file (NDBC 404,
//   station page "no data", 2026-12-03). East Santa Barbara 46053 (31 mi) is
//   nearer than 46025 (37 mi) but its wave fields were MM (missing) that day,
//   so it is listed first and 46025 is the fallback. No other wave buoy is
//   within 37 mi.

// Deep-water points the swell is read from (Open-Meteo Marine, nearest sea cell).
// socal-outer: SW of San Miguel, W of San Nicolas — open ocean for every
// direction 170–340°. Checked 2026-12-03 against the outer buoys: model swell
// 1.6 m · 10 s from 282°; 46219 San Nicolas Island 2.6 m · 13 s from 302° and
// 46047 Tanner Bank 2.5 m · 11 s from 299° (buoy WVHT includes the wind-sea).
export const OFFSHORE_POINTS = {
  'socal-outer': { id: 'socal-outer', name: 'SoCal outer waters', lat: 33.0, lon: -120.5 },
};

export const SURF_SPOTS = [
  {
    id: 'oceanside',
    name: 'Oceanside',
    site: 'Oceanside Pier',
    lat: 33.1936,
    lon: -117.387,
    beachAzimuth: 232,
    swellWindow: [167, 302], // Point Loma / La Jolla … Palos Verdes
    shadows: [
      { by: 'San Clemente', from: 245, to: 261, mi: 61 },
      { by: 'San Nicolas', from: 270, to: 274, mi: 118 },
      { by: 'Santa Catalina', from: 278, to: 286, mi: 54 },
      { by: 'Northern Channel Is.', from: 288, to: 297, mi: 127 },
    ],
    shadowNotes: 'Open to S; W swell gets in through the Catalina–San Clemente gap (262–277°), past distant San Nicolas. Catalina blocks WNW, the northern Channel Islands NW.',
    offshore: 'socal-outer',
    srf: { office: 'SGX', zone: 'CAZ043', zoneName: 'San Diego County Coastal Areas', zoneWide: true },
    buoys: ['46224', '46275'], // Oceanside Offshore (CDIP 045) 5 mi · Red Beach Nearshore (CDIP 264)
    tideStation: { id: '9410230', name: 'La Jolla (Scripps Pier)', distanceMi: 23.8 },
  },
  {
    id: 'carlsbad',
    name: 'Carlsbad',
    site: 'Tamarack',
    lat: 33.145,
    lon: -117.344,
    beachAzimuth: 241,
    swellWindow: [168, 303], // La Jolla … Palos Verdes
    shadows: [
      { by: 'San Clemente', from: 249, to: 264, mi: 62 },
      { by: 'San Nicolas', from: 272, to: 275, mi: 121 },
      { by: 'Santa Catalina', from: 281, to: 288, mi: 57 },
      { by: 'Northern Channel Is.', from: 289, to: 298, mi: 131 },
    ],
    shadowNotes: 'Like Oceanside: open S; W swell through the Catalina–San Clemente gap (265–280°); Catalina and the northern islands block WNW–NW.',
    offshore: 'socal-outer',
    srf: { office: 'SGX', zone: 'CAZ043', zoneName: 'San Diego County Coastal Areas', zoneWide: true },
    buoys: ['46274', '46224'], // Leucadia Nearshore (CDIP 262) 6 mi · Oceanside Offshore
    tideStation: { id: '9410230', name: 'La Jolla (Scripps Pier)', distanceMi: 19.9 },
  },
  {
    id: 'malibu',
    name: 'Malibu',
    site: 'Surfrider Beach',
    lat: 34.0353,
    lon: -118.678,
    beachAzimuth: 162,
    swellWindow: [144, 251], // Palos Verdes … Point Dume
    shadows: [
      { by: 'Santa Catalina', from: 157, to: 173, mi: 39 },
      { by: 'San Clemente', from: 167, to: 176, mi: 70 },
      { by: 'Santa Barbara I.', from: 208, to: 210, mi: 44 },
      { by: 'San Nicolas', from: 218, to: 225, mi: 70 },
    ],
    shadowNotes: 'A south-swell spot. Point Dume closes everything west of 251°, so W–NW swell never arrives; Santa Catalina blocks SSE.',
    offshore: 'socal-outer',
    srf: { office: 'LOX', zone: 'CAZ362', zoneName: 'Malibu Coast', zoneWide: true },
    buoys: ['46268', '46221'], // Topanga Nearshore (CDIP 103) 5.8 mi · Santa Monica Bay (CDIP 028)
    tideStation: { id: '9410840', name: 'Santa Monica (Municipal Pier)', distanceMi: 10.4 },
  },
  {
    id: 'santa-monica',
    name: 'Santa Monica',
    site: 'Santa Monica Pier',
    lat: 34.008,
    lon: -118.499,
    beachAzimuth: 227,
    swellWindow: [166, 267], // Palos Verdes … Point Dume (the northern islands sit behind Dume, 266–274°)
    shadows: [
      { by: 'Santa Catalina', from: 167, to: 189, mi: 37 },
      { by: 'Santa Barbara I.', from: 220, to: 222, mi: 48 },
      { by: 'San Nicolas', from: 225, to: 231, mi: 75 },
    ],
    shadowNotes: 'Point Dume and the northern Channel Islands close the bay to W–NW (≥ 267°); Catalina blocks S. Best on SW swell (232–266°).',
    offshore: 'socal-outer',
    srf: { office: 'LOX', zone: 'CAZ364', zoneName: 'Los Angeles County Beaches', zoneWide: true },
    buoys: ['46268', '46221'],
    tideStation: { id: '9410840', name: 'Santa Monica (Municipal Pier)', distanceMi: 0.2 },
  },
  {
    id: 'ventura',
    name: 'Ventura',
    site: 'C Street / Surfers Point',
    lat: 34.2745,
    lon: -119.301,
    beachAzimuth: 190,
    swellWindow: [134, 280], // Point Mugu … Point Conception
    shadows: [
      { by: 'Santa Catalina', from: 140, to: 144, mi: 68 },
      { by: 'San Clemente', from: 151, to: 155, mi: 95 },
      { by: 'Santa Barbara I.', from: 164, to: 166, mi: 57 },
      { by: 'San Nicolas', from: 186, to: 193, mi: 71 },
      { by: 'Anacapa', from: 191, to: 204, mi: 18 },
      { by: 'Santa Cruz', from: 224, to: 247, mi: 21 },
      { by: 'Santa Rosa', from: 239, to: 252, mi: 44 },
      { by: 'San Miguel', from: 254, to: 256, mi: 60 },
    ],
    shadowNotes: 'The Channel Islands block most of the S–WSW window; W–WNW swell comes down the Santa Barbara Channel (257–280°) and wraps the point — a wrap a plane-beach formula undersells.',
    // wraps — offshore directions this POINT break gets by refraction around
    // Point Conception and down the channel, which exposureFactor (plane beach)
    // scores near 0. Read by exposureNote only (it never changes a number).
    // 257° = the channel opening (above); 310° = NW. Evidence 2026-12-03: the
    // model scored 282–300° swell ≤ 0.12 here while NWS LOX forecast Ventura
    // County Beaches 2–4 ft building to 4–7 ft on a "West swell".
    wraps: [257, 310],
    offshore: 'socal-outer',
    srf: { office: 'LOX', zone: 'CAZ354', zoneName: 'Ventura County Beaches', zoneWide: true },
    buoys: ['46053', '46025'], // East Santa Barbara 31 mi · Santa Monica Basin 37 mi
    tideStation: { id: '9411270', name: 'Rincon Island', distanceMi: 9.9 },
  },
];

export const spotById = (id) => SURF_SPOTS.find((s) => s.id === id) || null;

/** Buoy ids the proxy may fetch (it is not an open proxy). */
export const BUOY_IDS = [...new Set(SURF_SPOTS.flatMap((s) => s.buoys))];

/** Offshore points in Marine-request order (one location each). */
export const OFFSHORE_IDS = [...new Set(SURF_SPOTS.map((s) => s.offshore))];

/** NWS offices whose Surf Zone Forecast covers a spot. */
export const SRF_OFFICES = [...new Set(SURF_SPOTS.map((s) => s.srf.office))];
