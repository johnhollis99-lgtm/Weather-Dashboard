// Tahoe-area mountain pass registry — the single source of truth for pass
// identity, elevation, forecast grid, road-status jurisdiction, and the
// observation sites that describe each pass.
//
// The question this data exists to answer is "if I drive up tomorrow morning,
// do I get caught in it?" Everything downstream — onset time, the impacted-pass
// list, the narrative — is a render of this one structure.
//
// EDITING RULE: every externally-derived number carries a provenance comment
// naming its authority. Do not change one without re-deriving it from that
// authority, and record the correction in place rather than applying it
// silently. Elevations have been wrong here before: 'Donner Summit (I-80)'
// carried 7,056 ft, which is Donner Pass — the old US-40 crossing two miles
// south, a different road at a different height.
//
// Verified 2026-08-13 against:
//   USGS GNIS   carto.nationalmap.gov geonames layer 5 "Landforms" — coordinates
//   USGS 3DEP   epqs.nationalmap.gov, 1 m resolution — elevations
//   NWS API     api.weather.gov/points — wfo, gridX/gridY, forecastZone
//   Caltrans    cwwp2.dot.ca.gov/data/d{3,9,10}/cc/ — chain-control points
//   NRCS AWDB   wcc.sc.egov.usda.gov/awdbRestApi — SNOTEL stations
//   avalanche.org v2 public API — avalanche zone

// ---------------------------------------------------------------------------
// Elevation sources
// ---------------------------------------------------------------------------
// '3dep'   — USGS 3DEP terrain at the GNIS gap coordinate, or sampled along the
//            roadway where the road high point differs from the named gap.
// 'posted' — the elevation on the highway sign / DOT record, used where it is
//            the driving-relevant number and terrain disagrees. Mt Rose Summit
//            is the case: 3DEP reads 8,949 ft at the GNIS gap but 8,905 on the
//            roadway; the posted 8,911 is what the road actually crosses.
export const ELEVATION_SOURCES = ['3dep', 'posted'];

// ---------------------------------------------------------------------------
// Avalanche zone — one zone covers every pass in this registry
// ---------------------------------------------------------------------------
// All eight passes fall inside a single Sierra Avalanche Center polygon
// (point-in-polygon tested against the avalanche.org map-layer GeoJSON), so
// this is a constant, not a per-pass lookup.
export const AVALANCHE_ZONE = {
  centerId: 'SAC',
  centerName: 'Sierra Avalanche Center',
  zoneName: 'Central Sierra Nevada',
  zoneId: 1,
  link: 'https://www.sierraavalanchecenter.org/',
};

// ---------------------------------------------------------------------------
// The passes
// ---------------------------------------------------------------------------
// tier: 'approach'    — you cross it getting to the basin from outside
//       'intra-basin' — you cross it moving around inside the basin
//
// gridElevationDeltaFt is (pass − grid cell). Positive means the pass stands
// above the cell the forecast describes, so the cell's snowfallAmount is for
// lower ground than you will be driving over.
//
// amountUsable gates snowfallAmount ONLY. snowLevel is a free-atmosphere height
// compared against the pass elevation directly, so it stays valid regardless of
// how far the cell's terrain sits from the summit.
//
// chainControlPoints are matched by Caltrans record `id`, never by route string:
// the feed tags 3-NEV-40-6.5-W-601 as route "I-40" when it is old US-40, so
// route strings are for display only. A pass is a SET of control points, not one
// status — Donner and Echo each have a single eastbound point at the summit with
// westbound control miles away and hundreds of feet lower, and those two can
// legitimately read different requirements at the same moment.
//
// towardLake marks the point you meet driving INTO the basin. It is not one
// compass heading across the set: eastbound for the California approaches,
// southbound for Mt Rose and Brockway, westbound for Spooner and Kingsbury,
// northbound for Luther.
export const PASSES = [
  {
    id: 'donner-summit',
    displayName: 'Donner Summit',
    route: 'I-80',
    tier: 'approach',
    // 3DEP sampled along the I-80 alignment; high point 39.34260,-120.33862.
    // Caltrans' chain-control point at that spot independently reads 7,247 ft.
    // The I-80 crest is unnamed in GNIS — "Donner Pass" is the old US-40
    // crossing, 7,098 ft, two miles south — so it is defined by coordinate.
    elevationFt: 7234,
    elevationSource: '3dep',
    lat: 39.3426,
    lon: -120.33862,
    wfo: 'STO',
    gridX: 87,
    gridY: 94,
    forecastZone: 'CAZ133', // Sierra Nevada of Sierra-Nevada-Placer Cos Above 5000 ft Including Interstate 80
    gridElevationFt: 7195,
    gridElevationDeltaFt: 39,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'caltrans',
    chainControlPoints: [
      { id: '3-NEV-80-R005.84L-E-251', name: 'Castle Peak (@ DRA Holding)', district: 3, direction: 'East', elevationFt: 7247, distanceMi: 0.0, towardLake: true },
      { id: '3-NEV-80-R009.68L-W-201', name: 'DLI (Donner Lake Interchange)', district: 3, direction: 'West', elevationFt: 6404, distanceMi: 3.3, towardLake: false },
    ],
    snotel: { stationId: '428:CA:SNTL', name: 'Css Lab', elevationFt: 6890, distanceMi: 2.0, deltaFt: -344, weak: false },
  },
  {
    id: 'echo-summit',
    displayName: 'Echo Summit',
    route: 'US-50',
    tier: 'approach',
    elevationFt: 7382, // 3DEP at GNIS gap 38.81297,-120.03020
    elevationSource: '3dep',
    lat: 38.81297,
    lon: -120.0302,
    wfo: 'STO',
    gridX: 94,
    gridY: 69,
    forecastZone: 'CAZ136', // Sierra Nevada of El Dorado-Amador-N Alpine Cos Above 5000 ft Including Highway 50
    gridElevationFt: 6457,
    gridElevationDeltaFt: 925,
    // The pass's own cell describes ground 925 ft BELOW the summit — terrain
    // near Meyers, not the crest. Its snowfallAmount would be wrong on exactly
    // the storms that matter, so amounts come from the neighbouring cell below.
    amountUsable: true,
    amountGrid: {
      wfo: 'STO',
      gridX: 93,
      gridY: 70,
      elevationFt: 7598,
      deltaFt: -216, // cell stands 216 ft above the pass
      distanceMi: 1.8,
      // NOTE: this cell's centroid falls in CAZ072 (Greater Lake Tahoe Area),
      // not the pass's own CAZ136. Echo sits on a triple boundary — the pass
      // point is STO/CAZ136 while ground a mile away is REV/CAZ072. Amounts and
      // alerts for this pass therefore come from different zones by design.
      forecastZone: 'CAZ072',
      reason: 'own cell is 925 ft below the summit; this neighbour is +216 ft, in line with Carson and Mt Rose',
    },
    dotJurisdiction: 'caltrans',
    chainControlPoints: [
      { id: '3-ED-50-66.82-E-252', name: 'Echo Summit (Holding only)', district: 3, direction: 'East', elevationFt: 7401, distanceMi: 0.0, towardLake: true },
      { id: '3-ED-50-70.02-W-253', name: 'Chiapa (Holding only)', district: 3, direction: 'West', elevationFt: 6453, distanceMi: 2.2, towardLake: false },
    ],
    snotel: { stationId: '463:CA:SNTL', name: 'Echo Peak', elevationFt: 7650, distanceMi: 3.6, deltaFt: 268, weak: false },
  },
  {
    id: 'carson-pass',
    displayName: 'Carson Pass',
    route: 'SR-88',
    tier: 'approach',
    elevationFt: 8566, // 3DEP at GNIS gap 38.69380,-119.98853
    elevationSource: '3dep',
    lat: 38.6938,
    lon: -119.98853,
    wfo: 'STO',
    gridX: 94,
    gridY: 63,
    forecastZone: 'CAZ136',
    gridElevationFt: 8802,
    gridElevationDeltaFt: -236,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'caltrans',
    // District 10, not District 3 — SR-88 leaves D3 well west of the pass.
    chainControlPoints: [
      { id: '10-ALP-88-1.9-E-1', name: 'East of Caples Lake — Carson Pass', district: 10, direction: 'East', elevationFt: 7880, distanceMi: 3.1, towardLake: true },
      { id: '10-ALP-88-8.11-W-2', name: 'Red Lake Creek — Carson Pass', district: 10, direction: 'West', elevationFt: 7457, distanceMi: 2.3, towardLake: false },
    ],
    snotel: { stationId: '1067:CA:SNTL', name: 'Carson Pass', elevationFt: 8360, distanceMi: 0.7, deltaFt: -206, weak: false },
  },
  {
    id: 'mt-rose-summit',
    displayName: 'Mt Rose Summit',
    route: 'SR-431',
    tier: 'approach',
    // Posted elevation. 3DEP reads 8,949 at the GNIS gap and 8,905 on the
    // roadway; 8,911 is the signed height of the road crossing.
    elevationFt: 8911,
    elevationSource: 'posted',
    lat: 39.31325,
    lon: -119.89659,
    wfo: 'REV',
    gridX: 40,
    gridY: 97,
    forecastZone: 'NVZ002', // Greater Lake Tahoe Area
    gridElevationFt: 8711,
    gridElevationDeltaFt: 200,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'ndot',
    chainControlPoints: [], // Nevada — NDOT, no Caltrans record exists
    snotel: { stationId: '652:NV:SNTL', name: 'Mt Rose Ski Area', elevationFt: 8810, distanceMi: 0.2, deltaFt: -101, weak: false },
  },
  {
    id: 'spooner-summit',
    displayName: 'Spooner Summit',
    route: 'US-50',
    tier: 'approach',
    elevationFt: 7146, // posted; 3DEP at the GNIS gap reads 7,142
    elevationSource: 'posted',
    lat: 39.10436,
    lon: -119.89714,
    wfo: 'REV',
    gridX: 39,
    gridY: 88,
    forecastZone: 'NVZ002',
    gridElevationFt: 7152,
    gridElevationDeltaFt: -6,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'ndot',
    chainControlPoints: [],
    // Weak match: 4.1 mi away and 714 ft higher. Depth here is not depth at the
    // summit, and the UI must say so.
    snotel: { stationId: '615:NV:SNTL', name: 'Marlette Lake', elevationFt: 7860, distanceMi: 4.1, deltaFt: 714, weak: true },
  },
  {
    id: 'luther-pass',
    displayName: 'Luther Pass',
    route: 'SR-89',
    tier: 'intra-basin',
    elevationFt: 7737, // 3DEP at GNIS gap 38.78686,-119.94686
    elevationSource: '3dep',
    lat: 38.78686,
    lon: -119.94686,
    wfo: 'REV', // California ground, forecast by Reno
    gridX: 34,
    gridY: 74,
    forecastZone: 'CAZ072', // Greater Lake Tahoe Area
    gridElevationFt: 7799,
    gridElevationDeltaFt: -62,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'caltrans',
    // One pass, two districts: D3 holds the northbound record and D10 the
    // southbound, 3 ft apart in reported elevation. Deduped by pass, not by
    // record — these are two directions of one crossing, not two crossings.
    chainControlPoints: [
      { id: '3-ALP-89-23.6-N-237', name: 'Luther Pass', district: 3, direction: 'North', elevationFt: 7732, distanceMi: 0.4, towardLake: true },
      { id: '10-ALP-89-23.9-S-002S', name: 'ALP/ELD County Line — Luther Pass', district: 10, direction: 'South', elevationFt: 7729, distanceMi: 0.2, towardLake: false },
    ],
    snotel: { stationId: '508:CA:SNTL', name: 'Hagans Meadow', elevationFt: 7740, distanceMi: 4.5, deltaFt: 3, weak: false },
  },
  {
    id: 'brockway-summit',
    displayName: 'Brockway Summit',
    route: 'SR-267',
    tier: 'intra-basin',
    elevationFt: 7201, // 3DEP at GNIS gap 39.26102,-120.07132
    elevationSource: '3dep',
    lat: 39.26102,
    lon: -120.07132,
    wfo: 'REV', // California ground, forecast by Reno
    gridX: 34,
    gridY: 96,
    forecastZone: 'CAZ072',
    gridElevationFt: 7195,
    gridElevationDeltaFt: 6,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'caltrans',
    // Both points sit well below the summit because that is where traffic can
    // safely be stopped. They are the actual places you get stopped and the
    // actual requirement you will face, not degraded proxies for the crest.
    chainControlPoints: [
      { id: '3-PLA-267-3.85-S-247', name: 'Northstar Rd', district: 3, direction: 'South', elevationFt: 6200, distanceMi: 2.5, towardLake: true },
      { id: '3-PLA-267-8.719-N-246', name: 'Kings Beach (Jct. 267/28 — Stewart Way)', district: 3, direction: 'North', elevationFt: 6538, distanceMi: 1.9, towardLake: false },
    ],
    // Weak match: 6.6 mi away and 701 ft lower, down in the Truckee basin.
    snotel: { stationId: '834:CA:SNTL', name: 'Truckee #2', elevationFt: 6500, distanceMi: 6.6, deltaFt: -701, weak: true },
  },
  {
    id: 'kingsbury-grade',
    displayName: 'Kingsbury Grade',
    route: 'SR-207',
    tier: 'intra-basin',
    // GNIS names this gap "Daggett Pass"; the road over it is Kingsbury Grade,
    // which is what a driver looks for. 3DEP at 38.97658,-119.88880.
    elevationFt: 7332,
    elevationSource: '3dep',
    lat: 38.97658,
    lon: -119.8888,
    wfo: 'REV',
    gridX: 38,
    gridY: 82,
    forecastZone: 'NVZ002',
    gridElevationFt: 6982,
    gridElevationDeltaFt: 350,
    amountUsable: true,
    amountGrid: null,
    dotJurisdiction: 'ndot',
    chainControlPoints: [],
    // Weak match: 3.9 mi away and 1,208 ft higher — the worst in the registry.
    snotel: { stationId: '518:CA:SNTL', name: 'Heavenly Valley', elevationFt: 8540, distanceMi: 3.9, deltaFt: 1208, weak: true },
  },
];

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

// Passes ordered low to high — the order a snow level descends through them.
export const passesByElevation = () => [...PASSES].sort((a, b) => a.elevationFt - b.elevationFt);

export const passById = (id) => PASSES.find((p) => p.id === id) || null;

// Passes "relevant" to a picked location: within this straight-line distance.
// 40 mi spans the basin (South Lake Tahoe reaches all eight; Donner is 31 mi)
// and reaches Mt Rose and Donner from Reno, without dragging Sierra passes
// into a coastal or valley forecast (Oceanside, San Francisco → none).
export const PASS_RELEVANCE_MI = 40;

const haversineMi = (lat1, lon1, lat2, lon2) => {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(a));
};

/** Passes within PASS_RELEVANCE_MI of (lat, lon), low → high, each with distanceMi. */
export function passesNear(lat, lon, radiusMi = PASS_RELEVANCE_MI) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  return passesByElevation()
    .map((p) => ({ ...p, distanceMi: haversineMi(lat, lon, p.lat, p.lon) }))
    .filter((p) => p.distanceMi <= radiusMi);
}

export const passesByTier = (tier) => PASSES.filter((p) => p.tier === tier);

// The control point you meet driving INTO the basin, or null where the pass has
// no Caltrans record (NDOT territory — see dotJurisdiction).
export const inboundControlPoint = (pass) => pass.chainControlPoints.find((c) => c.towardLake) || null;

// Which grid cell should supply snowfallAmount for this pass. Returns null when
// no cell describes the summit well enough to quote an amount at all — callers
// must suppress the number rather than substitute the pass's own cell.
export function amountGridFor(pass) {
  if (!pass.amountUsable) return null;
  if (pass.amountGrid) {
    const { wfo, gridX, gridY } = pass.amountGrid;
    return { wfo, gridX, gridY, substituted: true };
  }
  return { wfo: pass.wfo, gridX: pass.gridX, gridY: pass.gridY, substituted: false };
}

// Every distinct NWS grid this registry needs, deduped — one fetch per cell
// rather than one per pass. Echo's substituted amount cell is included.
export function requiredGrids() {
  const seen = new Map();
  for (const p of PASSES) {
    for (const g of [{ wfo: p.wfo, gridX: p.gridX, gridY: p.gridY }, p.amountGrid]) {
      if (!g) continue;
      seen.set(`${g.wfo}/${g.gridX},${g.gridY}`, { wfo: g.wfo, gridX: g.gridX, gridY: g.gridY });
    }
  }
  return [...seen.values()];
}

// Caltrans chain-control record ids the proxy needs, deduped across passes and
// grouped by district so a route can fetch d3/d9/d10 once each and filter.
export function requiredChainControlIds() {
  const byDistrict = {};
  for (const p of PASSES) {
    for (const c of p.chainControlPoints) {
      (byDistrict[c.district] ||= []).push(c.id);
    }
  }
  return byDistrict;
}
