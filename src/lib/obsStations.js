// Snow observation stations used by the Mountains section — the single place
// their identity, position and elevation live. Resorts reference them by id.
//
// passes.js carries its own `snotel` blocks (predating this file); the
// stations they share with this registry are checked for agreement in
// obsStations.test.js, so the two can never silently diverge.
//
// Verified 2026-12-03 against:
//   NRCS AWDB  wcc.sc.egov.usda.gov/awdbRestApi/services/v1/stations — SNOTEL
//              (keyless, CORS-enabled → fetched from the browser)
//   CDEC       cdec.water.ca.gov/dynamicapp/staMeta + JSONDataServlet
//              (keyless, NO CORS header → fetched through /api/obs/cdec)
//
// Times: SNOTEL hourly values are in station local STANDARD time
// (dataTimeZone −8 for every station here); CDEC values are Pacific Standard
// Time year-round. Both are parsed with a fixed −08:00 offset — never the
// browser's zone, never daylight time.
//
// sensors (CDEC): 18 = snow depth (in), 3 = snow water equivalent (in).
// MHP's depth sensor (18) returned only −9999/−184 on 2026-12-03 while its SWE
// (3) was live — the card falls back to SWE, labelled, when depth is invalid.

export const OBS_STATIONS = {
  '518:CA:SNTL': { network: 'SNOTEL', name: 'Heavenly Valley', elevationFt: 8540, lat: 38.92431, lon: -119.91641 },
  '1067:CA:SNTL': { network: 'SNOTEL', name: 'Carson Pass', elevationFt: 8360, lat: 38.6927, lon: -120.0022 },
  '784:CA:SNTL': { network: 'SNOTEL', name: 'Palisades Tahoe', elevationFt: 8010, lat: 39.18986, lon: -120.26576 },
  '463:CA:SNTL': { network: 'SNOTEL', name: 'Echo Peak', elevationFt: 7650, lat: 38.849, lon: -120.0795 },
  '834:CA:SNTL': { network: 'SNOTEL', name: 'Truckee #2', elevationFt: 6500, lat: 39.30087, lon: -120.18407 },
  '652:NV:SNTL': { network: 'SNOTEL', name: 'Mt Rose Ski Area', elevationFt: 8810, lat: 39.31573, lon: -119.89473 },
  // USBR / CA DWR. Hourly SWE live; depth sensor invalid on 2026-12-03.
  MHP: { network: 'CDEC', name: 'Mammoth Pass', elevationFt: 9300, lat: 37.6124, lon: -119.031746, durCode: 'H', sensors: [18, 3] },
  // CW3E (Scripps). 15-min ("event") depth, live 2026-12-03 (7 in).
  YLP: { network: 'CDEC', name: 'Yellow Post', elevationFt: 7749, lat: 34.216112, lon: -116.978563, durCode: 'E', sensors: [18] },
};

export const obsStation = (id) => (id && OBS_STATIONS[id] ? { id, ...OBS_STATIONS[id] } : null);

/** CDEC station ids the proxy may fetch (it is not an open proxy). */
export const CDEC_IDS = Object.entries(OBS_STATIONS)
  .filter(([, s]) => s.network === 'CDEC')
  .map(([id]) => id);
