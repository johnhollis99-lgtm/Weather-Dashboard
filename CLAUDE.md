# WX Dashboard — project context for Claude

A local/standalone meteorological dashboard (default: **Lake Tahoe**). Use this
file as the project brief when extending or debugging it — drop it into a
claude.ai **Project** (alongside `README.md`) as knowledge, or keep it here for
Claude Code.

## What it is
Vite + React frontend + a small **Express proxy** (`server/index.js`). The proxy
exists because some sources block cross-origin/hotlinking; everything else is
fetched directly from the browser. All data sources are **keyless/public**.

## Run / build / deploy
- Dev (both processes): `npm install` then `npm run dev` → http://localhost:5173
  (Vite 5173 proxies `/api/*` → Express 3001).
- Prod single service: `npm run build` then `npm start` → Express serves the
  built UI **and** `/api/*` on one port (`process.env.PORT`).
- Deploy: `render.yaml` (free Render web service). Push to GitHub → Render →
  New → Blueprint.
- PWA: `public/manifest.webmanifest` + icons (`public/*.png`, regenerate with
  `node scripts/gen-icons.mjs`). **No service worker** — registration was
  disabled 2026-06-26 and `public/sw.js` deleted (recoverable at `4b8d123`), so
  there is no offline launch. Read the README's PWA note before reviving one:
  the manifest's `start_url`/`scope` are root-absolute and break under the
  `/weather/` base, and SW code must never reach the Conductor build, where
  those APIs address the host's registrations rather than ours.

## Architecture
```
browser ──► NWS, Open-Meteo (all of it, via src/api/omClient.js), Caltrans CWWP2,
   │         road-camera stills, BigDataCloud, GOES CDN, Windy embeds   (direct)
   └──► /api/* ──► Express proxy ──► SPC outlooks, Tropical Tidbits, CDEC, NDBC;
                                     /api/om/* = network fallback only
link-out only (no embed, no proxy): NDOT 511 (nvroads.com), Zoom Earth
```
- Direct browser APIs: `src/api/*.js` (nws, openMeteo, geocoding, soundingProfile)
  - geocoding: Open-Meteo place search + **BigDataCloud** reverse geocode
    (`api.bigdatacloud.net/data/reverse-geocode-client`, keyless, CORS-enabled)
- **Open-Meteo client: `src/api/omClient.js` — every Open-Meteo call goes through it.** Free tier = 10,000
  *weighted* calls/day per IP (locations × vars×models/10 × days/7). On 2026-12-30 the old server-side
  10-min cycle (~19,000/day per open tab) used up Render's shared IP and blanked The Read, meteogram,
  7-day, Mountains and spot wind. Now browser-direct, per-model TTLs, cached in localStorage under
  `wx-om:*` (Conductor shares this origin's storage: never touch other keys), last good data ≤ 12 h on a
  429, and no re-route after a 429. Max 3 in flight per host, forecast first: ~20 at once gets refused
  with 429s that are NOT the daily limit, so never treat an unread 429 as "daily". `omClient.test.js` fails if one tab would exceed 5,000 calls/day —
  adding a request or shortening a TTL must pass it.
- **Roads & Cameras** (`RoadsCameras.jsx`, `RoadProfile.jsx`, `RoadCam.jsx`; strip under the alerts):
  `src/lib/corridors.js` = registry (route, milepost range, elevation profile, cameras, outside links);
  `src/lib/roads.js` = verdict (pure, tested on records from the 2026-12-30 US-50 closure);
  `src/api/roads.js` = loader for Caltrans CWWP2 `cc` / `lcs` / `cms` / `rwis`.
  **Rules:** a closure in ANY of the three feeds wins; "Open" is never claimed with a feed missing or
  > 30 min old. Echo Summit's chain points are "Holding only" and read R-0 even while US-50 is closed.
  Match on `milepost` (statewide), not `postmile`. Nevada has NO keyless status feed → cameras + link only.
- Model data layer fetchers: `src/api/modelData.js` — `loadModelDataLayer()`
  returns everything below, normalized, each piece `{ ok, value } | { ok:false, error }`
- Model data layer transforms (pure, unit-tested against dated real fixtures in
  `src/lib/__fixtures__/<date>/`, re-record with `node scripts/record-fixtures.mjs`):
  - `src/lib/modelSuite.js` — model registry, URL builders (shared with the proxy),
    suite/nowcast normalizers, model-run chips + stale thresholds, **native step table**
    (`nativeStepH`) and the **freshest-run chain** (`bestChain`/`pickHour`/`bestHourly`):
    fresher init of HRRR/RRFS → the other → NBM → GFS. AIGFS is shown, never chosen.
  - `src/lib/snowLevel.js` — wet-bulb solver, WBZ, official vs derived snow level,
    `mergeSnowLevels` (the ONE series the UI shows: official wherever NWS has it; derived
    only in gaps AND with precip within ±3 h, else null + reason — never peers),
    pass-crossing helper (scoped by `passesNear` in passes.js, 40 mi), dormant check
    (min snow level over the meteogram window > elevation + 3,000 ft; precip ignored;
    judged on the UNGATED series `snowLevel.ungated`)
  - `src/lib/agreement.js` — 7-day GEFS + AIGEFS member agreement
  - `src/lib/timingStrips.js` — 7 × 8 3-h precip-type blocks + onset/end sentence. Block
    type and sentence come from the SAME hourly phases (rain hours + snow hours in a block
    = mix); each day reports its coarsest native precip step, never the interpolated 1 h.
  - `src/lib/forecastPoint.js` — NWS grid-cell vs location elevation flag
- Proxy + inline-image/embeds: `server/index.js`
- Diagnostics math: `src/lib/diagnostics.js`
- Rule-based analysis, 18-h hazard assessment: `src/lib/analysis.js` (`briefing()` is no longer rendered)
- The Read (headline/bullets/chips, rule-based): `src/lib/theRead.js` → `TheRead.jsx`
- NWS alert parsing (tier from VTEC + event name, fail-safe, never filters): `src/lib/alerts.js`
- Meteogram lanes/placement (pure): `src/lib/meteogram.js` → `Meteogram.jsx`; 7-day rows: `src/lib/sevenDay.js` → `SevenDay.jsx`
- Location-local clock helpers: `src/lib/localClock.js`; one-time unit-pref migration (kt → mph): `src/lib/unitPrefs.js`
- Per-location source selection (GOES sector, sounding station, SPC sector,
  Tahoe lake level, CA/NV road state): `src/lib/locations.js`
- Tahoe pass metadata (elevation, grid, chain control, SNOTEL): `src/lib/passes.js` —
  the ONLY place pass elevations live, including the meteogram's snow-level lines.
- Mountains (`Mountains.jsx`): `src/lib/resorts.js` is the resort registry (base/summit 3DEP elevations
  with source + NWS grid cell, region, obs station, snow-report/lift link-outs, `WIND_HOLD_MPH`
  LOW <35 · MOD 35–50 · HIGH >50, derived). `src/lib/obsStations.js` = SNOTEL (AWDB, browser-direct)
  + CDEC (MHP, YLP; proxied, no CORS) station metadata; Mountain High is model-only. Transforms in
  `src/lib/mountains.js` (snow totals by model, gust → risk, rain-at-base, off-season, AWDB/CDEC
  parsers); loader `src/api/mountains.js`. Lifts are LINK-OUT only: the ski-run-scraper JSON was
  probed 2026-12-03 and its records for our resorts were months stale.
- Coast (`Coast.jsx`): `src/lib/surfSpots.js` (azimuth, land window, island-shadow arcs, offshore
  point, NWS SRF zone, buoys in preference order, CO-OPS tide station); `src/lib/surf.js`
  (Komar–Gaughan × exposure, wind class vs beach, NDBC/CO-OPS parsers); `src/lib/srf.js` (NWS Surf
  Zone Forecast parser — fail-safe: no recognised height → the NWS words + link, never a number);
  loader `src/api/coast.js`. **Derived breaking height reads UNSHADOWED offshore swell and applies
  the shadow once** — never feed it a nearshore model cell or a buoy (both already shadowed).
  **Card hierarchy:** the NWS SRF height is the headline (captioned "zone-wide"). While it has a number, the
  derived model shows only a trend. Past the SRF horizon the derived range is calibrated to NWS (× official ÷
  derived midpoint, P75 of hours, clipped 0.5–3). A derived midpoint under 0.5 ft gets no number, only the
  exposure note generated from the registry.
  Period = **peak**: only `dwd_gwam` publishes `swell_wave_peak_period` (MFWAM and GFS-wave return null), so
  the primary swell is GWAM and the secondary is MFWAM (mean period, flagged). MFWAM's secondary slot swaps
  between swell systems and its hourly direction sweeps through angles no swell has: never trust a single hour of it.
  Coast-vs-Mountains order and the
  50 mi rule: `src/lib/geo.js` (`isCoastal`, `sortByDistance`).
- Panels: `src/components/*.jsx`; orchestration/state/layout: `src/App.jsx`

## Proxy routes (server/index.js)
- `/api/spc-outlook?img=day1cat|day2cat|day1fire|day2fire` — SPC outlooks
- `/api/ndot` — NDOT 511 reverse proxy. **No longer used by the UI** (Roads is a link-out
  tile since 2026-12-03, see gotchas); kept only until it is deliberately removed.
- `/api/model`, `/api/model-info?model=gfs|rrfs|ecmwf` — Tropical Tidbits model maps (Referer + latest-run resolution; whitelisted)
- `/api/om/{suite,nowcast,levels,ensemble}?lat&lon` and `/api/om/meta` — FALLBACK for a browser that
  cannot reach Open-Meteo.  Model data layer. URLs built server-side from `src/lib/modelSuite.js`; only lat/lon are free
  inputs. Every upstream response cached 60 min, in-flight requests
  de-duplicated, failures never cached.
- `/api/om/registry/{resorts,resort-levels,marine,spot-wind}` — fixed multi-location Open-Meteo
  calls built from the resort/surf registries (no free inputs), same 10-min cache.
- `/api/obs/cdec`, `/api/obs/ndbc` — CDEC snow sensors and NDBC realtime2 buoy text (neither sends
  CORS headers); station lists come from the registries, 10-min cache.
- (`/api/zoomearth` was deleted 2026-12-03 — Zoom Earth is a link-out panel.)

## Upstream gotchas (already handled — keep these in mind)
- Open-Meteo GFS PWAT var is `total_column_integrated_water_vapour` (not `precipitable_water`).
- **University of Wyoming upper-air is GONE.** The `/upperair/images/{YYYYMMDDHH}.{STNM}.skewt.parc.gif`
  path 404s for every synoptic cycle (verified 2026-08-10, station 72489, six cycles back).
  The proxied UWyo skew-T and the SPC mesoanalysis picker that sat beside it were removed
  with the "Upper-Air & Severe Analysis" card. **Do not re-add them.** The sounding going
  forward is `DiagnosticSoundingPanel` (SVG, drawn from Open-Meteo GFS pressure levels via
  `src/api/soundingProfile.js`) — it never depended on the proxy.
- SPC outlooks are now `.png` (`day1otlk.png`, `fire_wx/day1otlk_fire.png`). This route
  (`/api/spc-outlook`, SPC's `/products/outlook/` tree) is **live and used by `SpcOutlook`** —
  it is unrelated to the removed mesoanalysis route.
- GOES `wus` sector is 1000×1000; `psw`/`pnw` are 1200×1200.
- **Radar = the Windy radar embed** (col-8 in Imagery). The Leaflet radar (IEM N0Q +
  RainViewer over a CARTO basemap) was removed 2026-12-03: CARTO tiles now render an
  "API KEY REQUIRED" watermark with HTTP 200 (so nothing errors), and RainViewer's free
  tier caps zoom at 7. Do not re-add a CARTO basemap or a keyed tile source.
- Road cameras are plain `<img>` stills from the operators. Caltrans D3 updates each minute (and has a
  live-video page per camera), D9 every 5; both send `Last-Modified` over CORS, used for the age label.
  NDOT returns a 540×330 "No live camera feed" card with HTTP 200 for a dead or unknown camera id.
  NDOT ids were read off nvroads.com/cctv 2026-12-30; if they change, look them up there again.
- Caltrans D3's `rwis` file has been frozen since 2026-05-19; only D9's is used, and any reading > 90 min
  old is dropped.
- NDOT (nvroads.com) → **link-out tile, not an embed** (2026-12-03). Its map uses a Google
  Maps key restricted to NDOT's domain, so any copy served from here fails with
  `RefererNotAllowedMapError` — no header stripping fixes a referer-locked key. NDOT
  road-status *data* shows a distinct "not configured" state: NDOT's 511 feed needs a
  developer key and we are keyless. Caltrans QuickMap still embeds directly.
- Zoom Earth (zoom.earth) → **link-out panel** (`ZoomEarth.jsx`), pre-centered via the URL
  hash `#view=lat,lon,zoomz`. It sends X-Frame-Options: SAMEORIGIN and its imagery never
  painted reliably inside a proxied iframe; the proxy route is deleted.
- **Liftie is out** (Cloudflare challenge). Do not attempt any bypass.
- **Open-Meteo model ids (verified 2026-12-03):**
  - `/v1/gfs` with no `models=` (= `gfs_seamless`) returns **HRRR values bit-for-bit for the
    first ~2 days**. The multi-model suite therefore uses `gfs_global` for its GFS column.
  - The ensemble API answers `gfs_seamless` under its canonical id `ncep_gefs_seamless`
    (response keys are suffixed `_ncep_gefs_seamless`) — request the canonical id.
  - Unpublished vars come back all-null: NBM has no `freezing_level_height`; AIGFS has no
    `dew_point_2m`, `wind_gusts_10m`, `cape` or `freezing_level_height`.
  - AIGEFS members: `ncep_aigefs025` (31). **HGEFS has no members** on Open-Meteo — only
    `ncep_hgefs025_ensemble_mean` — so it cannot vote on agreement.
  - Native 15-min: `ncep_{rrfs,hrrr}_conus_15min`. The plain ids also answer `minutely_15`,
    but interpolated from hourly.
  - Run init times: `api.open-meteo.com/data/<id>/static/meta.json`
    (`last_run_initialisation_time`). GFS's dataset is `ncep_gfs025`, not `gfs_global`.
    RRFS hourly lands ~9 h after init (its 15-min product ~2.5 h) — see `staleAfterMin`.
  - **Everything comes back at 1 h, but native steps differ** (docs + fixture, 2026-12-03):
    RRFS 1 h→84 h · HRRR 1 h→18 h (48 h at 00/06/12/18Z; Open-Meteo fills a 20Z run's
    18–48 h from the prior synoptic run) · NBM 1 h→36 h, 3 h→192 h, 6 h→264 h, **QPF 6 h
    past 36 h** · GFS 1 h→120 h, 3 h after · AIGFS 6 h throughout. A coarse step's precip
    is spread evenly over its hours (runs of equal values) — that is how to re-verify.
- Windy (embed.windy.com/embed2.html) **allows framing** → embedded directly, no proxy. Three independent panels (`src/components/WindyMaps.jsx`: radar+lightning, wind, waves) sharing a `WindyEmbed` helper. Centered via `lat`/`lon`/`detailLat`/`detailLon`/`zoom`/`overlay` URL params built from the selected-city `location` state; `key={src}` remounts (re-centers) the iframe on city change. Keyless basic embed. Waves overlay only has data over oceans (blank for inland defaults like Tahoe).
- **NOAA MAG is access-blocked (403)** to non-browser clients → model maps come from Tropical Tidbits (`mslp_pcpn`, `ref_frzn`, `mslp_wind`, `apcpn`; regions `us`/`wus`).
  **NAM is gone** from TT (no runs, dropped from its model menu) and from Open-Meteo
  (`ncep_nam_conus` all-null since 2026-11-03); **RRFS** (`rrfs`) replaced it — 00/06/12/18Z
  run to f084, and it has no plain `mslp_pcpn` (use `mslp_pcpn_frzn`). TT frame N is forecast
  hour N × step (GFS 6, ECMWF 3, RRFS 1); frame 1 is the first forecast hour, not f000.

## Conventions / constraints
- Keyless sources only. NWS needs a descriptive User-Agent (browser supplies one; proxy sets its own).
- Every panel wraps fetches in try/catch with visible loading/error states.
- **Units:** compute physics in SI; format via the per-quantity registry in `src/lib/units.js` (`display`/`displayParts`). Imperial is the default, and its wind unit is **mph everywhere** (no knots displayed anywhere, 2026-12-03; a saved "kt" preference migrates once via `unitPrefs.js`); the header `UnitToggle` ("°F / mph" · "°C / m/s") (state in `src/lib/unitsContext.jsx`, persisted to `localStorage`) only re-formats. CAPE/CIN/pressure are J/kg & hPa in both systems. Full policy + table: `docs/build-spec.md` → "Units policy". Converters/invariance tested in `src/lib/units.test.js` (`npm test`).
- Probabilities are labeled **official vs. derived**; the 18-h hazard assessment is explicitly "derived, not an official probability."
- Dark theme; auto-refresh every 5 min.
- Not for operational/life-safety use (see footer disclaimer).

## Original build spec
The full feature spec the dashboard was built from lives in `docs/build-spec.md`.
