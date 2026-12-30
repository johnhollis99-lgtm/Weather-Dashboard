import { useCallback, useEffect, useMemo, useState } from 'react';
import { DEFAULT_LOCATION } from './lib/locations.js';
import { reverseGeocode } from './api/geocoding.js';
import { computeDiagnostics, summarize18h } from './lib/diagnostics.js';
import { assessHazards } from './lib/analysis.js';
import { parseAlerts } from './lib/alerts.js';
import { loadModelDataLayer } from './api/modelData.js';
import { useUnits } from './lib/unitsContext.jsx';
import { BUILD_DATE, BUILD_LABEL } from './lib/buildInfo.js';
import {
  getPoints,
  getForecast,
  getHourly,
  getGridData,
  getLatestObservation,
  getActiveAlerts,
} from './api/nws.js';
import { getGfs, getAirQuality } from './api/openMeteo.js';
import { omStaleNotice } from './api/omClient.js';
import { loadRoads } from './api/roads.js';

import LocationPicker from './components/LocationPicker.jsx';
import UnitToggle from './components/UnitToggle.jsx';
import AlertsBanner from './components/AlertsBanner.jsx';
import TheRead from './components/TheRead.jsx';
import Meteogram from './components/Meteogram.jsx';
import SevenDay from './components/SevenDay.jsx';
import RunChips from './components/RunChips.jsx';
import CurrentConditions from './components/CurrentConditions.jsx';
import Diagnostics from './components/Diagnostics.jsx';
import Wind from './components/Wind.jsx';
import Snow from './components/Snow.jsx';
import Satellite from './components/Satellite.jsx';
import ZoomEarth from './components/ZoomEarth.jsx';
import { WindyRadar, WindyWind, WindyWaves } from './components/WindyMaps.jsx';
import ModelMaps from './components/ModelMaps.jsx';
import AirQuality from './components/AirQuality.jsx';
import Roads from './components/Roads.jsx';
import RoadsCameras, { RoadStrip } from './components/RoadsCameras.jsx';
import DiagnosticSoundingPanel from './components/DiagnosticSoundingPanel.jsx';
import Section from './components/Section.jsx';
import SpcOutlook from './components/SpcOutlook.jsx';
import Mountains from './components/Mountains.jsx';
import Coast from './components/Coast.jsx';
import { isCoastal } from './lib/geo.js';

const REFRESH_MS = 5 * 60 * 1000; // auto-refresh every 5 minutes

function useAsync(fn, deps, enabled = true) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  useEffect(() => {
    if (!enabled) {
      setState((s) => ({ loading: true, error: null, data: s.data }));
      return;
    }
    let cancelled = false;
    setState((s) => ({ loading: true, error: null, data: s.data }));
    Promise.resolve()
      .then(fn)
      .then((data) => !cancelled && setState({ loading: false, error: null, data }))
      .catch((e) => !cancelled && setState({ loading: false, error: e.message || String(e), data: null }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export default function App() {
  // Starts on Lake Tahoe so panels populate instantly, then snaps to the user's
  // actual location once geolocation resolves (falls back to Tahoe if denied).
  const [location, setLocation] = useState(DEFAULT_LOCATION);
  const [tick, setTick] = useState(0);
  const [locating, setLocating] = useState(false);

  const locateMe = useCallback(() => {
    if (!('geolocation' in navigator)) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = +pos.coords.latitude.toFixed(4);
        const lon = +pos.coords.longitude.toFixed(4);
        let name = 'Current location';
        const rev = await reverseGeocode(lat, lon);
        if (rev) name = rev;
        setLocation({ name, lat, lon });
        setLocating(false);
      },
      () => setLocating(false), // denied / unavailable → keep current location
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 },
    );
  }, []);

  // Auto-detect current location once on load.
  useEffect(() => {
    locateMe();
  }, [locateMe]);

  // Refresh every 5 min, but only while someone is looking: a hidden tab asks
  // for nothing, and catches up the moment it is shown again.
  useEffect(() => {
    let last = Date.now();
    const run = () => {
      if (document.hidden || Date.now() - last < REFRESH_MS - 1000) return;
      last = Date.now();
      setTick((x) => x + 1);
    };
    const t = setInterval(run, REFRESH_MS);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', run);
    };
  }, []);

  const { lat, lon } = location;

  const points = useAsync(() => getPoints(lat, lon), [lat, lon, tick]);
  const pd = points.data;
  const forecast = useAsync(() => getForecast(pd.forecast), [pd?.forecast, tick], !!pd?.forecast);
  const hourly = useAsync(() => getHourly(pd.forecastHourly), [pd?.forecastHourly, tick], !!pd?.forecastHourly);
  const grid = useAsync(() => getGridData(pd.forecastGridData), [pd?.forecastGridData, tick], !!pd?.forecastGridData);
  const obs = useAsync(
    () => getLatestObservation(pd.observationStations, lat, lon),
    [pd?.observationStations, lat, lon, tick],
    !!pd?.observationStations,
  );
  const alerts = useAsync(() => getActiveAlerts(lat, lon), [lat, lon, tick]);

  const gfs = useAsync(() => getGfs(lat, lon), [lat, lon, tick]);
  const airQuality = useAsync(() => getAirQuality(lat, lon), [lat, lon, tick]);
  // Fixed Tahoe corridors, so independent of the selected location.
  const roads = useAsync(() => loadRoads(), [tick]);

  // The model data layer (multi-model suite, nowcast, snow level, agreement,
  // timing strips, forecast point), cached per model in api/omClient.js. It
  // waits for the gridpoint fetch to SETTLE (data or error) so it can reuse
  // App's grid instead of fetching it twice; on a grid failure it fetches its
  // own. The previous result stays on screen while a refresh is in flight, so
  // nothing shifts every 5 minutes.
  const gridSettled = !!pd?.forecastGridData && !grid.loading;
  const pointsFailed = !!points.error;
  const layerRes = useAsync(
    () => loadModelDataLayer({ lat, lon }, { grid: grid.data }),
    [lat, lon, tick, gridSettled],
    gridSettled || pointsFailed,
  );
  const layer = layerRes.data;

  // 7-day → meteogram day view. Cleared when the location changes.
  const [selectedDay, setSelectedDay] = useState(null);
  useEffect(() => setSelectedDay(null), [lat, lon]);
  const selectDay = useCallback((day) => {
    setSelectedDay(day);
    if (!day) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Scroll so the meteogram's top clears the sticky header (whose height
    // changes with wrapping on narrow screens).
    requestAnimationFrame(() => {
      const el = document.getElementById('meteogram');
      if (!el) return;
      const header = document.querySelector('.wx-dash .app-header');
      const sticky = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
      const top = el.getBoundingClientRect().top + window.scrollY - sticky - 8;
      window.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
    });
  }, []);

  // Derived computations.
  const diag = useMemo(
    () => (grid.data || gfs.data ? computeDiagnostics(grid.data, gfs.data) : null),
    [grid.data, gfs.data],
  );
  const diagLoading = grid.loading || gfs.loading;
  const diagError = grid.error || gfs.error;

  const { system } = useUnits();
  const placeShort = (location.name || '').split(',')[0].trim().toUpperCase() || 'HERE';

  // Mountains + Coast order by relevance: Coast first within 50 mi of the open
  // ocean. On a phone-width screen both start collapsed (one-line summary).
  const coastFirst = useMemo(() => isCoastal(lat, lon), [lat, lon]);
  const narrow = useMemo(() => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 600px)').matches, []);
  const sum18 = useMemo(() => summarize18h(gfs.data, grid.data), [gfs.data, grid.data]);
  const hazards = useMemo(() => (diag ? assessHazards(diag, sum18, { system }) : []), [diag, sum18, system]);
  // Parsed once; never filtered (lib/alerts.js rule 1). Banner + The Read share it.
  const parsedAlerts = useMemo(() => parseAlerts(alerts.data || []), [alerts.data]);

  // Stamped once per refresh tick (not per render) so the header doesn't churn
  // and the "as of" time actually corresponds to the data on screen.
  const lastUpdated = useMemo(
    () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tick, lat, lon],
  );

  const omNotice = omStaleNotice();

  // Freshness of the underlying fetches, for the header indicator.
  const anyLoading =
    points.loading || forecast.loading || grid.loading || obs.loading || gfs.loading || alerts.loading || layerRes.loading;
  const anyError = points.error || grid.error || gfs.error || alerts.error || layerRes.error;
  const freshness = anyError ? 'error' : anyLoading ? 'updating' : 'live';

  return (
    <div className="wx-dash">
      <header className="app-header">
        <div className="app-brand">
          {/* Logo: WX//<PLACE>. The place is the CURRENT location's own name
              (first comma part of a search result), never a hard-coded city. */}
          <div className="app-title" aria-label={`WX Dashboard — ${location.name}`}>
            <span className="logo-wx" aria-hidden="true">WX</span>
            <span className="logo-slash" aria-hidden="true">//</span>
            <span className="logo-place" aria-hidden="true">{placeShort}</span>
          </div>
          <div className="app-sub">
            {lat.toFixed(3)}, {lon.toFixed(3)}
          </div>
        </div>
        <LocationPicker location={location} onChange={setLocation} />
        <button onClick={locateMe} title="Use my current location" disabled={locating}>
          {locating ? '📍…' : '📍 My location'}
        </button>
        <div className="header-spacer" />
        <RunChips layer={layer} />
        <UnitToggle />
        <span className={`freshness freshness-${freshness}`} title={anyError ? String(anyError) : undefined}>
          <span className="freshness-dot" aria-hidden="true" />
          {freshness === 'error' ? 'Some sources failed' : freshness === 'updating' ? 'Updating…' : 'Live'}
        </span>
        <span className="refresh-note">as of {lastUpdated} · auto-refresh 5 min</span>
        <button onClick={() => setTick((x) => x + 1)}>↻ Refresh</button>
      </header>

      <AlertsBanner alerts={alerts} parsed={parsedAlerts} />
      <RoadStrip roads={roads} />
      {!layerRes.loading && omNotice && (
        <div className="om-notice" role="status">
          Showing forecast data saved at {new Date(omNotice.oldestAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.{' '}
          {omNotice.limited ? 'Open-Meteo’s free daily limit has been reached on this connection' : omNotice.busy ? 'Open-Meteo is refusing requests for now' : 'Open-Meteo cannot be reached'}; it will update by itself.
        </div>
      )}

      {/* Page order (v2): The Read + Now · Meteogram · Roads + Cameras · Radar + Satellite ·
          7-day + Diagnostics · Mountains/Coast (by relevance) · Wind/Snow/Air ·
          Sounding + Model maps · Windy wind/waves · SPC · Travel. */}
      <main className="wx-main">
        {/* ── 1. THE READ + NOW ─────────────────────────────────────── */}
        <Section
          id="the-read"
          title="The Read"
          kicker="interpretation · observed"
          note="The Read is a rule-based interpretation of the model data below — not an official NWS forecast. Now is measured values from official stations and sensors."
        >
          <div className="col-7">
            <TheRead
              layer={layer}
              alerts={parsedAlerts}
              hazards={hazards}
              diag={diag}
              sum={sum18}
              location={location}
              loading={layerRes.loading}
            />
          </div>
          <div className="col-5">
            <CurrentConditions obs={obs} forecast={forecast} points={points} gfs={gfs} airQuality={airQuality} />
          </div>
        </Section>

        {/* ── 2. METEOGRAM ──────────────────────────────────────────── */}
        <Section
          id="forecast"
          title="Hour by Hour"
          kicker="models · official"
          note="Every model on one time axis. Lines are model output; the dotted line and PoP row are official NWS; the snow level is official NWS wherever it is published."
        >
          <div className="col-12">
            <Meteogram
              layer={layer}
              nwsHourly={hourly.data}
              day={selectedDay}
              onClearDay={() => setSelectedDay(null)}
              sectionId="meteogram"
            />
          </div>
        </Section>

        {/* ── 2b. ROADS + CAMERAS ───────────────────────────────────── */}
        <RoadsCameras roads={roads} />

        {/* ── 3. RADAR + SATELLITE ──────────────────────────────────── */}
        <Section
          id="imagery"
          title="Radar &amp; Satellite"
          kicker="remote sensing"
          note="Live radar (Windy) and GOES satellite. Heavy to load — collapse this to keep the page fast."
          collapsible
        >
          {/* `imagery-radar` only raises the embed's height (index.css) so it
              reads as the lead radar beside satellite. */}
          <div className="col-8 imagery-radar">
            <WindyRadar location={location} />
          </div>
          <div className="col-4">
            <Satellite location={location} refreshKey={tick} />
          </div>
        </Section>

        {/* ── 4. 7-DAY + DIAGNOSTICS ────────────────────────────────── */}
        <Section
          id="outlook"
          title="7-Day &amp; Diagnostics"
          kicker="forecast · derived"
          note="Official NWS days with model precip timing and ensemble agreement; and the thermodynamic parameters The Read is built from."
        >
          <div className="col-7">
            <SevenDay
              layer={layer}
              forecast={forecast}
              location={location}
              selectedDay={selectedDay}
              onSelectDay={selectDay}
            />
          </div>
          <div className="col-5">
            <Diagnostics diag={diag} location={location} loading={diagLoading} error={diagError} />
          </div>
        </Section>

        {/* ── 4b. MOUNTAINS · COAST — directly after the 7-day row ───── */}
        {(coastFirst ? ['coast', 'mountains'] : ['mountains', 'coast']).map((k) =>
          k === 'coast' ? (
            <Coast key="coast" location={location} refreshKey={tick} defaultOpen={!narrow} />
          ) : (
            <Mountains key="mountains" location={location} layer={layer} refreshKey={tick} defaultOpen={!narrow} />
          ),
        )}

        {/* ── 4c. WIND · SNOW · AIR ─────────────────────────────────── */}
        <Section
          id="details"
          title="Wind, Snow &amp; Air"
          kicker="models · official"
          note="The detail panels the meteogram does not plot: wind aloft and transport, the snow layer, and air quality."
        >
          <div className="col-4">
            <Wind gfs={gfs} grid={grid} diag={diag} />
          </div>
          <div className="col-4">
            <Snow gfs={gfs} grid={grid} location={location} layer={layer} />
          </div>
          <div className="col-4">
            <AirQuality airQuality={airQuality} />
          </div>
        </Section>

        {/* ── 5. SOUNDING + MODEL MAPS ──────────────────────────────── */}
        <Section
          id="upper-air"
          title="Sounding &amp; Model Maps"
          kicker="upper air · models"
          note="Model sounding drawn from Open-Meteo GFS pressure levels, and Tropical Tidbits model maps."
          collapsible
        >
          <div className="col-6">
            <DiagnosticSoundingPanel location={location} refreshKey={tick} />
          </div>
          <div className="col-6">
            <ModelMaps location={location} refreshKey={tick} />
          </div>
        </Section>

        {/* ── 6. WINDY WIND / WAVES · SPC ───────────────────────────── */}
        <Section
          id="maps"
          title="Wind, Waves &amp; Outlooks"
          kicker="maps · official"
          note="Windy wind and wave maps, then the SPC national convective and fire-weather outlooks."
          collapsible
        >
          <div className="col-6">
            <WindyWind location={location} />
          </div>
          <div className="col-6">
            <WindyWaves location={location} />
          </div>
          <div className="col-12">
            <SpcOutlook />
          </div>
        </Section>

        {/* ── 7. TRAVEL & EXTERNAL ─────────────────────────────────── */}
        <Section
          id="travel"
          title="Travel &amp; External"
          kicker="third-party"
          note="Official DOT maps and links out. These are other people's services embedded here — they can block embedding at any time."
          collapsible
          defaultOpen={false}
        >
          <div className="col-8">
            <Roads location={location} />
          </div>
          <div className="col-4">
            <ZoomEarth location={location} />
          </div>
        </Section>
      </main>

      <footer className="footer">
        <div>
          <strong>Sources:</strong> NWS / api.weather.gov · Open-Meteo (RRFS, HRRR, NBM, GFS, AIGFS, GEFS + AIGEFS ensembles, Air Quality, Geocoding) ·
          NOAA/NESDIS/STAR GOES-18 · Zoom Earth (satellite &amp; storms) ·
          Windy.com (radar/wind/waves embeds) · Tropical Tidbits (model maps) · NOAA SPC (convective &amp; fire-weather
          outlooks) · Caltrans CWWP2 + QuickMap · Nevada DOT 511 (cameras) · NRCS SNOTEL &amp; CA DWR CDEC (snow) · Open-Meteo Marine · NDBC / CDIP
          buoys · NOAA CO-OPS tides.
        </div>
        {/* Which commit is actually running. Production once sat three commits
            stale with nothing in the UI to say so; this is the one-glance answer.
            Faint tier deliberately — it is provenance, not weather data.

            This SHA attests to the commit THIS BUNDLE was built from, baked in at
            build time. /api/health reports the commit the SERVER process booted
            from. They are independent claims: if the two disagree, the frontend
            and the backend came from different commits — a half-applied deploy.
            Keep both; neither is redundant with the other. */}
        <div className="build-stamp">
          Build <code>{BUILD_LABEL}</code>
          {BUILD_DATE && ` · ${BUILD_DATE}`}
        </div>
        <div>
          SPC outlooks and model maps are routed through the bundled local Express proxy so they render
          inline. Probabilities are labeled official vs. derived; the “derived” hazard assessment is Claude's
          interpretation, not an official forecast.
        </div>
        <div className="disclaimer">
          ⚠ For situational awareness and educational use only. NOT for operational, aviation, marine, or life-safety
          decisions. Always consult official NWS forecasts and warnings.
        </div>
      </footer>
    </div>
  );
}
