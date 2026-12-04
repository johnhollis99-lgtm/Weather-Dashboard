// Ski-resort registry — the single source of truth for resort identity, base
// and summit position/elevation, forecast grid, observation station, and
// official link-outs. Same pattern and editing rule as passes.js:
//
// EDITING RULE: every externally-derived number carries its authority. Do not
// change one without re-deriving it from that authority. Never copy these
// elevations anywhere else — read them from here.
//
// Verified 2026-12-03 against:
//   OpenStreetMap  aerialway ways (Overpass API) — lift end-station coordinates
//   USGS 3DEP      epqs.nationalmap.gov, 1 m — elevation at those coordinates
//   NWS API        api.weather.gov/points → gridId/gridX/gridY, and the
//                  forecast's properties.elevation — the grid cell's terrain
//   Resort sites   snow-report / lift-status URLs (HTTP 200 on 2026-12-03)
//
// ---------------------------------------------------------------------------
// What "base" and "summit" mean here
// ---------------------------------------------------------------------------
// base   — the LOWEST lift-served point: the bottom terminal of the lowest
//          chairlift, the industry's published "base elevation" convention.
//          Town-access gondolas/trams and private lifts are excluded (Heavenly
//          Gondola from Stateline; Northstar's members-only Martis Camp
//          Express). Rain-at-base is judged against this number, so it is the
//          lowest terrain a skier can be on.
// summit — the TOP terminal of the highest lift. Not the mountaintop: several
//          resorts publish a hike-to or ridge figure instead (Heavenly 10,067,
//          Kirkwood 9,876, Palisades 9,050, Mt Rose 9,700). `publishedFt`
//          records the resort's own figure for comparison only — it is never
//          used in a calculation.
//
// Elevations are 3DEP at the OSM terminal coordinate, to the foot.
// `elevationSource: '3dep'` throughout.
//
// gridDeltaFt is (point − NWS grid cell). Positive: the point stands above the
// terrain the forecast cell describes (the Echo Summit lesson in passes.js).
// The UI goes amber past GRID_DELTA_AMBER_FT.
//
// obsStationId → obsStations.js. null = no usable station: the card is
// labelled "model-only". Mountain High: no SNOTEL in SoCal, and CDEC's station
// search found no snow-depth sensor in the San Gabriels (2026-12-03).
//
// Lift status: LINK-OUT ONLY. Liftie is out (Cloudflare). The openly published
// jacobschulman.github.io/ski-run-scraper JSON (author's README: "Live Data
// API", GitHub Pages, no bot protection) was probed 2026-12-03: it covers
// Heavenly, Kirkwood, Northstar, Palisades and Mammoth, but every lift record
// for them was last updated 2026-04-05 → 2026-05-16 — over 6 months stale,
// against a < 24 h requirement — and Sierra-at-Tahoe, Mt Rose, Big Bear and
// Mountain High are absent. Not used. Re-probe before revisiting.

export const REGIONS = ['Tahoe', 'Eastern Sierra', 'SoCal'];
export const ELEVATION_SOURCES = ['3dep'];
export const GRID_DELTA_AMBER_FT = 500;

export const RESORTS = [
  {
    id: 'heavenly',
    name: 'Heavenly',
    region: 'Tahoe',
    base: { site: 'Gunbarrel Express bottom (California Lodge)', lat: 38.93496, lon: -119.9397, elevationFt: 6647, elevationSource: '3dep', publishedFt: 6540, grid: { wfo: 'REV', x: 36, y: 81, elevationFt: 7175 }, gridDeltaFt: -528 },
    summit: { site: 'Sky Express top', lat: 38.91738, lon: -119.90242, elevationFt: 9962, elevationSource: '3dep', publishedFt: 10067, grid: { wfo: 'REV', x: 37, y: 80, elevationFt: 9193 }, gridDeltaFt: 769 },
    obsStationId: '518:CA:SNTL',
    snowReportUrl: 'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',
    liftStatusUrl: 'https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',
  },
  {
    id: 'kirkwood',
    name: 'Kirkwood',
    region: 'Tahoe',
    base: { site: 'Cornice Express bottom (main base)', lat: 38.68333, lon: -120.06797, elevationFt: 7813, elevationSource: '3dep', publishedFt: 7800, grid: { wfo: 'STO', x: 91, y: 63, elevationFt: 8268 }, gridDeltaFt: -455 },
    summit: { site: 'Sunrise (Chair 4) top', lat: 38.66127, lon: -120.05768, elevationFt: 9472, elevationSource: '3dep', publishedFt: 9876, grid: { wfo: 'STO', x: 91, y: 62, elevationFt: 8583 }, gridDeltaFt: 889 },
    obsStationId: '1067:CA:SNTL',
    snowReportUrl: 'https://www.kirkwood.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',
    liftStatusUrl: 'https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',
  },
  {
    id: 'palisades',
    name: 'Palisades Tahoe',
    region: 'Tahoe',
    // Olympic Valley side. Alpine Meadows (same resort) is a separate base 3 mi south.
    base: { site: 'First Venture bottom (Olympic Valley village)', lat: 39.19637, lon: -120.22914, elevationFt: 6198, elevationSource: '3dep', publishedFt: 6200, grid: { wfo: 'REV', x: 28, y: 94, elevationFt: 6283 }, gridDeltaFt: -85 },
    // Summit point falls in Sacramento's grid, the base in Reno's — the Sierra crest WFO boundary.
    summit: { site: 'Emigrant top', lat: 39.19242, lon: -120.2761, elevationFt: 8749, elevationSource: '3dep', publishedFt: 9050, grid: { wfo: 'STO', x: 88, y: 87, elevationFt: 8599 }, gridDeltaFt: 150 },
    obsStationId: '784:CA:SNTL',
    snowReportUrl: 'https://www.palisadestahoe.com/mountain-information/mountain-report',
    liftStatusUrl: 'https://www.palisadestahoe.com/mountain-information/mountain-report',
  },
  {
    id: 'sierra-at-tahoe',
    name: 'Sierra-at-Tahoe',
    region: 'Tahoe',
    // The lodge sits mid-mountain (~7,260 ft); the lowest lift is in West Bowl.
    base: { site: 'Puma bottom (West Bowl)', lat: 38.80136, lon: -120.09792, elevationFt: 6643, elevationSource: '3dep', publishedFt: 6640, grid: { wfo: 'STO', x: 91, y: 69, elevationFt: 6598 }, gridDeltaFt: 45 },
    summit: { site: 'Tahoe King top', lat: 38.79573, lon: -120.06291, elevationFt: 8856, elevationSource: '3dep', publishedFt: 8852, grid: { wfo: 'STO', x: 92, y: 68, elevationFt: 8045 }, gridDeltaFt: 811 },
    obsStationId: '463:CA:SNTL',
    snowReportUrl: 'https://sierraattahoe.com/weather-snow-report/',
    liftStatusUrl: 'https://sierraattahoe.com/lifts-trails-grooming/',
  },
  {
    id: 'northstar',
    name: 'Northstar',
    region: 'Tahoe',
    base: { site: 'Village Express bottom (Village)', lat: 39.27402, lon: -120.11951, elevationFt: 6359, elevationSource: '3dep', publishedFt: 6330, grid: { wfo: 'REV', x: 32, y: 97, elevationFt: 6467 }, gridDeltaFt: -108 },
    summit: { site: 'Comstock Express top (Mt Pluto)', lat: 39.24142, lon: -120.13957, elevationFt: 8612, elevationSource: '3dep', publishedFt: 8610, grid: { wfo: 'REV', x: 31, y: 96, elevationFt: 7198 }, gridDeltaFt: 1414 },
    // Weak: 3.9 mi away, down in the Truckee basin.
    obsStationId: '834:CA:SNTL',
    snowReportUrl: 'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',
    liftStatusUrl: 'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',
  },
  {
    id: 'mt-rose',
    name: 'Mt. Rose',
    region: 'Tahoe',
    // Winters Creek (Slide side) base. Main Lodge — Zephyr Express bottom — is 8,250.
    base: { site: 'Chuter bottom (Winters Creek Lodge)', lat: 39.32582, lon: -119.87644, elevationFt: 7938, elevationSource: '3dep', publishedFt: 7900, grid: { wfo: 'REV', x: 41, y: 98, elevationFt: 7864 }, gridDeltaFt: 74 },
    summit: { site: 'Zephyr Express top', lat: 39.31396, lon: -119.88303, elevationFt: 9566, elevationSource: '3dep', publishedFt: 9700, grid: { wfo: 'REV', x: 41, y: 97, elevationFt: 9416 }, gridDeltaFt: 150 },
    obsStationId: '652:NV:SNTL',
    snowReportUrl: 'https://skirose.com/snow-report/',
    liftStatusUrl: 'https://skirose.com/snow-report/#lift-status',
  },
  {
    id: 'mammoth',
    name: 'Mammoth',
    region: 'Eastern Sierra',
    base: { site: 'Eagle Express bottom (Eagle Lodge)', lat: 37.63655, lon: -118.99037, elevationFt: 8099, elevationSource: '3dep', publishedFt: 7953, grid: { wfo: 'REV', x: 58, y: 17, elevationFt: 8294 }, gridDeltaFt: -195 },
    summit: { site: 'Panorama Gondola top', lat: 37.63065, lon: -119.03323, elevationFt: 11028, elevationSource: '3dep', publishedFt: 11053, grid: { wfo: 'REV', x: 57, y: 17, elevationFt: 9872 }, gridDeltaFt: 1156 },
    obsStationId: 'MHP',
    snowReportUrl: 'https://www.mammothmountain.com/on-the-mountain/mountain-report',
    liftStatusUrl: 'https://www.mammothmountain.com/on-the-mountain/mountain-report',
  },
  {
    id: 'big-bear',
    name: 'Big Bear Mountain Resort',
    region: 'SoCal',
    // ONE card for two mountains: base = Snow Summit (the lower), summit = Bear Mountain (the higher).
    areas: ['Snow Summit', 'Bear Mountain'],
    base: { site: 'Snow Summit Chair 4 bottom', lat: 34.23568, lon: -116.88739, elevationFt: 6971, elevationSource: '3dep', publishedFt: 7000, grid: { wfo: 'SGX', x: 78, y: 79, elevationFt: 6801 }, gridDeltaFt: 170 },
    summit: { site: 'Bear Mountain Chair 8 top', lat: 34.21022, lon: -116.85082, elevationFt: 8791, elevationSource: '3dep', publishedFt: 8805, grid: { wfo: 'SGX', x: 79, y: 77, elevationFt: 7812 }, gridDeltaFt: 979 },
    obsStationId: 'YLP',
    snowReportUrl: 'https://www.bigbearmountainresort.com/mountain-information',
    liftStatusUrl: 'https://www.bigbearmountainresort.com/mountain-information',
  },
  {
    id: 'mountain-high',
    name: 'Mountain High',
    region: 'SoCal',
    // Base and summit share ONE NWS cell (LOX 178,55) — the cell describes neither.
    base: { site: 'Mtn High Express bottom (West)', lat: 34.37183, lon: -117.67662, elevationFt: 6582, elevationSource: '3dep', publishedFt: 6600, grid: { wfo: 'LOX', x: 178, y: 55, elevationFt: 7402 }, gridDeltaFt: -820 },
    summit: { site: 'Mtn High Express top (West)', lat: 34.35791, lon: -117.68234, elevationFt: 8185, elevationSource: '3dep', publishedFt: 8200, grid: { wfo: 'LOX', x: 178, y: 55, elevationFt: 7402 }, gridDeltaFt: 783 },
    obsStationId: null,
    snowReportUrl: 'https://www.mthigh.com/site/trails-and-conditions/conditions/snow-and-weather-report',
    liftStatusUrl: 'https://www.mthigh.com/site/trails-and-conditions',
  },
];

// ---------------------------------------------------------------------------
// Derived wind-hold risk — NOT the resort's call
// ---------------------------------------------------------------------------
// Upper lifts commonly go on wind hold somewhere in the 35–50 mph gust range
// (lift type, exposure and direction all matter, and every resort decides for
// itself). Tunable. Boundaries: < 35 LOW · 35–50 MOD (both ends inclusive) ·
// > 50 HIGH. Model gusts are grid-cell averages and UNDERSTATE exposed ridges,
// so this leans conservative.
export const WIND_HOLD_MPH = { mod: 35, high: 50 };

/** 'low' | 'mod' | 'high' | null for a summit gust in mph. */
export function windHoldRisk(gustMph) {
  if (gustMph == null || !Number.isFinite(gustMph)) return null;
  if (gustMph > WIND_HOLD_MPH.high) return 'high';
  if (gustMph >= WIND_HOLD_MPH.mod) return 'mod';
  return 'low';
}

/** 'ok' | 'amber' for a grid-vs-terrain delta. */
export const gridFlag = (deltaFt) => (deltaFt != null && Math.abs(deltaFt) > GRID_DELTA_AMBER_FT ? 'amber' : 'ok');

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------
export const resortById = (id) => RESORTS.find((r) => r.id === id) || null;
export const resortsInRegion = (region) => RESORTS.filter((r) => r.region === region);

/**
 * Every model point the Mountains section requests, in a fixed order:
 * [heavenly.base, heavenly.summit, kirkwood.base, …]. The proxy builds ONE
 * multi-location Open-Meteo request from this list, so response index i maps
 * back to RESORT_POINTS[i].
 */
export const RESORT_POINTS = RESORTS.flatMap((r) =>
  ['base', 'summit'].map((which) => ({ id: r.id, which, lat: r[which].lat, lon: r[which].lon, elevationFt: r[which].elevationFt })),
);
