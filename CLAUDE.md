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
browser ──► NWS, Open-Meteo, BigDataCloud, GOES CDN, Windy embeds   (CORS-OK / framable, direct)
   └──► /api/* ──► Express proxy ──► SPC outlooks, Tropical Tidbits
link-out only (no embed, no proxy): NDOT 511 (nvroads.com), Zoom Earth
```
- Direct browser APIs: `src/api/*.js` (nws, openMeteo, geocoding, soundingProfile)
  - geocoding: Open-Meteo place search + **BigDataCloud** reverse geocode
    (`api.bigdatacloud.net/data/reverse-geocode-client`, keyless, CORS-enabled)
- Proxy + inline-image/embeds: `server/index.js`
- Diagnostics math: `src/lib/diagnostics.js`
- Rule-based analysis, 18-h hazard assessment, briefing: `src/lib/analysis.js`
- Ensemble math: `src/lib/ensemble.js`
- Per-location source selection (GOES sector, sounding station, SPC sector,
  Tahoe lake level, CA/NV road state): `src/lib/locations.js`
- Tahoe pass metadata (elevation, grid, chain control, SNOTEL): `src/lib/passes.js` —
  the ONLY place pass elevations live, including the meteogram's snow-level lines.
- Panels: `src/components/*.jsx`; orchestration/state/layout: `src/App.jsx`

## Proxy routes (server/index.js)
- `/api/spc-outlook?img=day1cat|day2cat|day1fire|day2fire` — SPC outlooks
- `/api/ndot` — NDOT 511 reverse proxy. **No longer used by the UI** (Roads is a link-out
  tile since 2026-12-03, see gotchas); kept only until it is deliberately removed.
- `/api/model`, `/api/model-info?model=gfs|rrfs|ecmwf` — Tropical Tidbits model maps (Referer + latest-run resolution; whitelisted)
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
  (`/api/spc-outlook`, SPC's `/products/outlook/` tree) is **live and used by `Hazards`** —
  it is unrelated to the removed mesoanalysis route.
- GOES `wus` sector is 1000×1000; `psw`/`pnw` are 1200×1200.
- **Radar = the Windy radar embed** (col-8 in Imagery). The Leaflet radar (IEM N0Q +
  RainViewer over a CARTO basemap) was removed 2026-12-03: CARTO tiles now render an
  "API KEY REQUIRED" watermark with HTTP 200 (so nothing errors), and RainViewer's free
  tier caps zoom at 7. Do not re-add a CARTO basemap or a keyed tile source.
- NDOT (nvroads.com) → **link-out tile, not an embed** (2026-12-03). Its map uses a Google
  Maps key restricted to NDOT's domain, so any copy served from here fails with
  `RefererNotAllowedMapError` — no header stripping fixes a referer-locked key. NDOT
  road-status *data* shows a distinct "not configured" state: NDOT's 511 feed needs a
  developer key and we are keyless. Caltrans QuickMap still embeds directly.
- Zoom Earth (zoom.earth) → **link-out panel** (`ZoomEarth.jsx`), pre-centered via the URL
  hash `#view=lat,lon,zoomz`. It sends X-Frame-Options: SAMEORIGIN and its imagery never
  painted reliably inside a proxied iframe; the proxy route is deleted.
- **Liftie is out** (Cloudflare challenge). Do not attempt any bypass.
- Windy (embed.windy.com/embed2.html) **allows framing** → embedded directly, no proxy. Three independent panels (`src/components/WindyMaps.jsx`: radar+lightning, wind, waves) sharing a `WindyEmbed` helper. Centered via `lat`/`lon`/`detailLat`/`detailLon`/`zoom`/`overlay` URL params built from the selected-city `location` state; `key={src}` remounts (re-centers) the iframe on city change. Keyless basic embed. Waves overlay only has data over oceans (blank for inland defaults like Tahoe).
- **NOAA MAG is access-blocked (403)** to non-browser clients → model maps come from Tropical Tidbits (`mslp_pcpn`, `ref_frzn`, `mslp_wind`, `apcpn`; regions `us`/`wus`).
  **NAM is gone** from TT (no runs, dropped from its model menu) and from Open-Meteo
  (`ncep_nam_conus` all-null since 2026-11-03); **RRFS** (`rrfs`) replaced it — 00/06/12/18Z
  run to f084, and it has no plain `mslp_pcpn` (use `mslp_pcpn_frzn`). TT frame N is forecast
  hour N × step (GFS 6, ECMWF 3, RRFS 1); frame 1 is the first forecast hour, not f000.

## Conventions / constraints
- Keyless sources only. NWS needs a descriptive User-Agent (browser supplies one; proxy sets its own).
- Every panel wraps fetches in try/catch with visible loading/error states.
- **Units:** compute physics in SI; format via the per-quantity registry in `src/lib/units.js` (`display`/`displayParts`). Imperial is the default; the header `UnitToggle` (state in `src/lib/unitsContext.jsx`, persisted to `localStorage`) only re-formats. CAPE/CIN/pressure are J/kg & hPa in both systems. Full policy + table: `docs/build-spec.md` → "Units policy". Converters/invariance tested in `src/lib/units.test.js` (`npm test`).
- Probabilities are labeled **official vs. derived**; the 18-h hazard assessment is explicitly "derived, not an official probability."
- Dark theme; auto-refresh every 5 min.
- Not for operational/life-safety use (see footer disclaimer).

## Original build spec
The full feature spec the dashboard was built from lives in `docs/build-spec.md`.
