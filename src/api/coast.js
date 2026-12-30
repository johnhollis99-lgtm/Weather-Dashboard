// Coast fetchers. Open-Meteo (marine + spot wind) is browser-direct through
// omClient.js; NDBC buoys go through the proxy (no CORS); NOAA CO-OPS tides and the NWS Surf Zone
// Forecast (api.weather.gov) are CORS-enabled and fetched from the browser.
// Every piece settles independently.
//
// HIERARCHY: the NWS Surf Zone Forecast is the headline for the periods it
// covers; the derived model gives only the trend there, and a calibrated
// range past the SRF horizon (surfOutlook in src/lib/surf.js).
// What drives the DERIVED breaking height: Open-Meteo Marine swell at the
// spot's OFFSHORE point (unshadowed open ocean; PEAK period — see MARINE_VARS),
// × the spot's exposure (land window, island shadow, refraction) — the shadow
// applied exactly once. The buoy is an observation only: it sits inside the
// shadow already, so it never feeds the derived number.

import { OFFSHORE_IDS, OFFSHORE_POINTS, SRF_OFFICES, SURF_SPOTS } from '../lib/surfSpots.js';
import { SRF_LIST_URL, SRF_PAGE_URL, SRF_PRODUCT_URL, parseSrf, srfForZone } from '../lib/srf.js';
import { omFetch } from './omClient.js';
import {
  breakSeries,
  breakingRange,
  classifyTrend,
  classifyWind,
  exposureNote,
  hourAt,
  marineUrl,
  nextTides,
  normalizeMarine,
  normalizeSpotWind,
  parseTideCurve,
  parseTideEvents,
  pickBuoy,
  spotWindUrl,
  surfOutlook,
  tideUrl,
  windowed,
} from '../lib/surf.js';

const H = 3600_000;

async function getJSON(url) {
  const res = await fetch(url);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new Error(body?.error?.message || body?.error || body?.detail || `${res.status} for ${url}`);
  if (body?.error === true) throw new Error(body.reason || 'upstream error');
  return body;
}

const settle = async (p) => {
  try {
    return { ok: true, value: await p };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
};
const asArray = (v) => (Array.isArray(v) ? v : [v]);
const tryN = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

/**
 * Everything one surf card shows. Pure given its inputs (exported for tests).
 * `marine` is the normalized series at the spot's OFFSHORE point.
 */
export function spotCard({ spot, marine, wind, buoyRows, tideEvents, tideCurve, srf, now }) {
  const hourStart = Math.floor(now / H) * H;
  const cur = marine ? hourAt(marine.hours, now) : null;
  const comps = cur ? [cur.primary, cur.secondary] : [];
  const w = wind ? hourAt(wind, now) : null;
  const utcOffsetSec = marine?.utcOffsetSec ?? -8 * 3600; // marine is requested in America/Los_Angeles
  const series = marine ? breakSeries(marine.hours, spot) : null;
  const officialNow = srf?.found && srf.periods?.some((p) => p.height);
  const outlook = series && officialNow ? surfOutlook({ series, periods: srf.periods, now, utcOffsetSec }) : null;
  const trend = series ? classifyTrend(series, now) : null;
  // The biggest offshore swell right now (raw height, before exposure) — what the exposure note talks about.
  const big = comps.filter((c) => c?.heightM != null && c.dirFrom != null).sort((a, b) => b.heightM - a.heightM)[0];
  const breaking = cur ? breakingRange(comps, spot) : null;
  const flatNow = breaking?.flat || trend === 'flat';
  return {
    spot,
    offshore: marine ? { ...OFFSHORE_POINTS[spot.offshore], cellLat: marine.cellLat, cellLon: marine.cellLon } : null,
    swell: cur ? { primary: cur.primary, secondary: cur.secondary, t: cur.t } : null,
    breaking,
    trend,
    outlook,
    // Shown instead of "flat", and instead of an uncalibratable derived number.
    exposureNote: flatNow || outlook?.calib?.reason === 'below-floor' ? exposureNote(spot, big?.dirFrom ?? null) : null,
    buoy: buoyRows ? pickBuoy(buoyRows, spot.buoys, now) : null,
    wind: w ? { ...w, cls: classifyWind(w.wdir, w.wspd, spot.beachAzimuth) } : null,
    tides: tideEvents ? nextTides(tideEvents, now) : null,
    tideSpark: tideCurve ? windowed(tideCurve, hourStart, hourStart + 24 * H) : null,
    // Derived breaking height (upper bound), next 72 h — spot-specific, unlike the shared offshore swell.
    breakSpark: series ? windowed(series, hourStart, hourStart + 72 * H).map((p) => p.highFt) : null,
    srf: srf
      ? {
          office: spot.srf.office,
          zone: spot.srf.zone,
          zoneName: spot.srf.zoneName,
          zoneWide: !!spot.srf.zoneWide || (srf.zones?.length ?? 0) > 1,
          pageUrl: SRF_PAGE_URL(spot.srf.office),
          ...srf,
        }
      : null,
    utcOffsetSec,
  };
}

/** Latest Surf Zone Forecast for one NWS office → { issuedAt, parsed }. */
async function loadSrf(office) {
  const list = await getJSON(SRF_LIST_URL(office));
  const latest = list?.['@graph']?.[0];
  if (!latest?.id) throw new Error(`no SRF from ${office}`);
  const prod = await getJSON(SRF_PRODUCT_URL(latest.id));
  return { issuedAt: Date.parse(latest.issuanceTime), parsed: parseSrf(prod.productText) };
}

export async function loadCoast({ now = Date.now(), base = '' } = {}) {
  const stations = [...new Set(SURF_SPOTS.map((s) => s.tideStation.id))];
  const [marine, wind, ndbc, srfs, ...tides] = await Promise.all([
    settle(omFetch('marine', marineUrl(), { server: `${base}/api/om/registry/marine` })),
    settle(omFetch('spotWind', spotWindUrl(), { server: `${base}/api/om/registry/spot-wind` })),
    settle(getJSON(`${base}/api/obs/ndbc`)),
    Promise.all(SRF_OFFICES.map((o) => settle(loadSrf(o)))),
    ...stations.flatMap((id) => [settle(getJSON(tideUrl(id, 'hilo', now))), settle(getJSON(tideUrl(id, 'h', now)))]),
  ]);
  const tideBy = Object.fromEntries(
    stations.map((id, k) => {
      const hilo = tides[2 * k];
      const hr = tides[2 * k + 1];
      const safe = (r, fn) => (r.ok ? tryN(() => fn(r.value)) : null);
      return [id, { events: safe(hilo, parseTideEvents), curve: safe(hr, parseTideCurve), error: hilo.ok ? null : hilo.error }];
    }),
  );
  const mLocs = marine.ok ? asArray(marine.value) : [];
  const wLocs = wind.ok ? asArray(wind.value) : [];
  const buoyRows = ndbc.ok ? Object.fromEntries(Object.entries(ndbc.value).map(([id, r]) => [id, r.ok ? r.value : null])) : null;
  const srfBy = Object.fromEntries(SRF_OFFICES.map((o, k) => [o, srfs[k]]));
  const offshore = OFFSHORE_IDS.map((_, k) => (mLocs[k] ? tryN(() => normalizeMarine(mLocs[k])) : null));

  const cards = SURF_SPOTS.map((spot, i) => {
    const t = tideBy[spot.tideStation.id];
    const sr = srfBy[spot.srf.office];
    const srf = sr.ok
      ? { issuedAt: sr.value.issuedAt, issued: sr.value.parsed.issued, ...(tryN(() => srfForZone(sr.value.parsed, spot.srf.zone, { issuedAt: sr.value.issuedAt })) ?? { found: false }) }
      : { found: false, error: sr.error };
    return spotCard({
      spot,
      marine: offshore[OFFSHORE_IDS.indexOf(spot.offshore)],
      wind: wLocs[i] ? tryN(() => normalizeSpotWind(wLocs[i])) : null,
      buoyRows,
      tideEvents: t?.events,
      tideCurve: t?.curve,
      srf,
      now,
    });
  });
  return {
    now,
    cards,
    errors: {
      marine: marine.ok ? null : marine.error,
      wind: wind.ok ? null : wind.error,
      ndbc: ndbc.ok ? null : ndbc.error,
      tides: Object.values(tideBy).find((x) => x.error)?.error ?? null,
      srf: srfs.filter((r) => !r.ok).map((r) => r.error).join('; ') || null,
    },
  };
}
