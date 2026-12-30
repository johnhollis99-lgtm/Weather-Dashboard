# WX Dashboard — local meteorological dashboard

A standalone weather/meteorology dashboard for the western U.S. (default: **Lake
Tahoe**). It pulls live data straight from NWS, Open-Meteo and the
GOES-18 CDN in the browser, and routes the sources that block hotlinking
(**SPC outlooks** and **Tropical Tidbits model maps**) through a tiny bundled
Express proxy so they render as **real inline images**.

> This fixes the "every panel is empty" problem from running inside a sandbox:
> running standalone, the browser can reach the open APIs directly, and the local
> proxy handles the rest.

---

## Quick start

```bash
npm install
npm run dev
```

Then open:

### → http://localhost:5173

`npm run dev` starts **both** processes together (via `concurrently`):

| Process | Port | What it does |
| ------- | ---- | ------------ |
| `web` (Vite + React) | **5173** | the dashboard UI you open in the browser |
| `proxy` (Express)    | **3001** | inline-image proxy for SPC outlooks + model maps |

Vite forwards `/api/*` to the proxy automatically, so you only ever open
`http://localhost:5173`. If port 5173 is busy, Vite picks the next free port —
watch the terminal for the actual URL it prints.

Stop everything with `Ctrl+C`.

### Desktop icon (Windows)
The desktop icon opens the **live site**, so it always shows the deployed version:
`chrome_proxy.exe --app=https://weather-dashboard-tipj.onrender.com/`. The old
`start-dashboard.bat` and its `localhost:5173` icon were removed on 2026-12-30: they
opened whatever code was on the PC, which fell weeks behind. For local development,
use `npm run dev`.

---

## Deploy it (one URL on any device) + install as a phone app

In production the **Express server serves the built UI *and* the `/api` proxy on
one port**, so the whole thing is a single deployable service.

### Deploy to Render (free)
1. Put this folder on GitHub:
   ```bash
   gh repo create wx-dashboard --private --source . --push
   # or: create an empty repo on github.com, then:
   #   git remote add origin https://github.com/<you>/wx-dashboard.git && git push -u origin main
   ```
2. On [render.com](https://render.com): **New → Blueprint**, pick the repo. It reads
   `render.yaml` (build `npm install && npm run build`, start `node server/index.js`).
3. You get a permanent `https://wx-dashboard-xxxx.onrender.com` URL — bookmark it
   anywhere. (Free tier sleeps after ~15 min idle; first hit then takes ~30 s.)

Locally you can test the exact production artifact with:
```bash
npm run build && npm start      # serves UI + API on http://localhost:3001
```

### Install as a mobile (or desktop) app — PWA
Once it's at an HTTPS URL, open that URL on your phone:
- **iPhone (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** menu → **Install app** (or the install prompt).
- **Desktop (Chrome/Edge):** install icon in the address bar.

You get a full-screen home-screen app with the radar icon. Regenerate icons with
`node scripts/gen-icons.mjs`.

> **No service worker ships today**, so there is no offline launch and no shell
> caching. Registration was disabled on 2026-06-26 while debugging embeds, and
> `public/sw.js` was deleted once nothing registered it — recover it from
> `4b8d123` if it is ever wanted.
>
> **Reviving one means reworking paths first.** `manifest.webmanifest` declares
> `"start_url": "/"` and `"scope": "/"`, and the deleted worker cached `'/'` as
> its shell. All three are root-absolute, and all three are wrong under the
> `/weather/` base that `npm run build:conductor` emits for the Conductor embed —
> so an embedded-aware PWA needs them derived from the base rather than
> hardcoded. Check current browser install criteria at the same time; they have
> historically wanted a worker with a `fetch` handler, and that may have moved.
>
> One more constraint, learned the hard way: any service-worker code here must
> stay out of the Conductor build. Embedded, this app runs same-origin at
> `/weather/`, where the SW APIs address the **host's** registrations, not its
> own. See the guard in `src/main.jsx`.

> Security note: a public URL exposes the proxy routes. They're all whitelisted
> (no open proxy), but if you want it private, deploy with Render's access
> controls or add basic auth.

---

---

## Prerequisites

- **Node.js 18+** (this was built and tested on Node 25). Check with:

  ```bash
  node --version
  ```

### Installing Node, by OS

- **Windows** (this machine): `winget install OpenJS.NodeJS.LTS`
  *(Node was already installed here, so you can skip this.)*
  Alternatively download the LTS installer from <https://nodejs.org>.
- **macOS:** `brew install node` (or the installer from nodejs.org).
- **Linux (Debian/Ubuntu):** `sudo apt install nodejs npm`, or use
  [nvm](https://github.com/nvm-sh/nvm): `nvm install --lts`.

---

## Panels & data sources

| Panel | Source | Notes |
| ----- | ------ | ----- |
| **The Read (top)** | *computed in-app* (rule-based, no LLM) | one headline + up to 3 bullets: onset/end and precip type from the freshest model run, RRFS-vs-HRRR timing, snow level vs nearby passes, peak gust, ensemble agreement; hazard chips labelled **NWS** (official alerts, never filtered) vs **derived**; a "how this was read" disclosure keeps the ingredient findings, every derived 18-h hazard, and NWS max PoP/PoT |
| Current conditions | NWS `api.weather.gov` | **actual observed** temp/dewpoint from the nearest station, plus alerts banner |
| **Meteogram** | Open-Meteo model suite (RRFS, HRRR, NBM, GFS, AIGFS) + NWS hourly + NWS snow level | 48 h (or one day from the 7-day) on one time axis: sky strip, temperature per model with spread band + dew point + NWS, precip rate by type, wind arrows every 3 h (mph) + gust line, snow level with pass lines and crossing times, CAPE; shaded 15-min nowcast reach; hover/tap tooltip with every model |
| Diagnostic parameters | NWS gridpoint + Open-Meteo **GFS** | mixing height, transport wind, Haines, PoT, WBGT, dispersion; CAPE/CIN/LI/PWAT/BL height/freezing level; 850/700/500 hPa temps & heights |
| Alerts banner | NWS active alerts | every alert, sorted warning → watch → advisory → statement (VTEC + event name; fail-safe), onset → end, elevation qualifiers in NWS's own words (verbatim when ambiguous) |
| SPC outlooks | NOAA SPC (proxied) | Day-1/2 convective & fire-weather outlooks |
| **Wind** | NWS gridpoint + Open-Meteo | surface wind/gusts (both), transport wind, 500 mb wind; wind-advisory/high-wind flags (the hourly timeline is in the meteogram) |
| **Snow** | Open-Meteo GFS + NWS gridpoint | snowfall (18 h + daily), snow depth, freezing level, NWS snowfall; snow level now vs passes within 40 mi (+ Tahoe lake level) from the same merged series the meteogram draws |
| Radar | Windy.com embed | radar + lightning, centered on the selected location (keyless basic embed, no proxy) |
| GOES-West satellite | NOAA/NESDIS/STAR GOES-18 | band switcher (GeoColor / WV08 default / WV09 / IR13 / Air Mass), regional sector ↔ full disk |
| **Model forecast maps** | Tropical Tidbits (GFS / RRFS / ECMWF) | latest full model run, proxied inline; fields: precip+MSLP, precip type (sim. radar), 10 m wind, total precip; Western-US/CONUS; 3-hourly forecast-hour slider + play |
| Air quality | Open-Meteo air-quality | US AQI, PM2.5/PM10/ozone, color category, 24h trend |
| **Road conditions** | Caltrans QuickMap + NDOT 511 | Caltrans map embedded (CA default); NDOT toggle (NV) is a link-out tile to nvroads.com; CA/NV only |
| **7-Day** | NWS forecast + model suite + GEFS/AIGEFS ensembles | NWS highs/lows + icon, 8 three-hour precip-type blocks and onset/end sentence (native step shown), ensemble agreement bar (derived; hover for member spread); location vs NWS grid-cell elevation chip (amber if Δ > 500 ft); each day is a button that opens it in the meteogram |

**Derived values computed in-app:** 850–700 & 700–500 mb lapse rates (°C/km),
surface dewpoint depression, ventilation rate (mixing height × transport wind),
and PWAT in inches.

### Location handling
Default **Lake Tahoe (39.0968, −120.0324)**. Use the preset dropdown (Tahoe, San
Francisco, Reno, Seattle, Denver) or the free-text search box (Open-Meteo
geocoding) to jump anywhere. Changing location updates every panel, the GOES
sector, the nearest sounding station, and the SPC sector.

### Behavior
Dark theme · auto-refresh every 5 minutes (or the **↻ Refresh** button) · every
fetch is wrapped in try/catch with a per-panel loading/error state so you can see
exactly what failed and why.

---

## Architecture

```
browser  ──►  NWS / Open-Meteo / GOES CDN / Windy embeds    (CORS-friendly, direct)
   │
   └──►  Vite dev server (5173)  ──/api/*──►  Express proxy (3001)  ──►  SPC outlooks,
                                                (pipes images back inline)      Tropical Tidbits
```

- Direct-from-browser: `src/api/*.js`
- Proxy + inline-image logic: `server/index.js`
- Diagnostics math: `src/lib/diagnostics.js` · Analysis engine: `src/lib/analysis.js`
- Per-location source selection (GOES sector, nearest WSR-88D, road state): `src/lib/locations.js`

### Notes on upstream quirks handled here
- Open-Meteo GFS uses `total_column_integrated_water_vapour` for PWAT (the older
  `precipitable_water` name is rejected by the GFS endpoint).
- **University of Wyoming upper-air is gone.** Every `/upperair/images/*.skewt.parc.gif`
  URL now 404s, so the proxied UWyo skew-T — and the SPC mesoanalysis picker beside it —
  were removed. The sounding is now `DiagnosticSoundingPanel`: an SVG Skew-T drawn from
  Open-Meteo GFS pressure levels, which never used the proxy.
- SPC outlooks are `.png` (`day1otlk.png`, `fire_wx/day1otlk_fire.png`, …) and are still
  proxied inline for the SPC outlook panel.
- GOES `wus` sector publishes 1000×1000 images while `psw`/`pnw` publish 1200×1200.
- Model maps: NOAA **MAG** is now fully access-blocked (HTTP 403) to non-browser clients, so model graphics come from **Tropical Tidbits** (`mslp_pcpn`, `ref_frzn`, `mslp_wind`, `apcpn`). TT hotlink-protects images, so `/api/model` fetches them with a `Referer` and resolves the latest available run; `/api/model-info` reports the run + frame count. Inputs are whitelisted (model/field/region/frame) — not an open proxy.
- **NDOT 511 (nvroads.com)** is a link-out tile, not an embed. Its map is drawn
  with a Google Maps key restricted to NDOT's own domain, so a copy served from
  here fails with `RefererNotAllowedMapError` however the framing headers are
  handled. NDOT road-status data is shown as "not configured" (its 511 feed
  needs a developer key; this dashboard is keyless). Caltrans QuickMap has no
  such restriction and is embedded directly.
- **Derived hazard probabilities are Claude's interpretation, not official.**
  Official NWS/SPC products are always labeled as such alongside them.

---

## Troubleshooting

- **A panel shows a red error box** — that's by design; it prints the failing URL
  / status. NWS occasionally rate-limits or a gridpoint omits a field ("not
  provided"); hit **↻ Refresh** or wait for the 5-min cycle.
- **Sounding shows "SAMPLE DATA"** — the live Open-Meteo GFS pressure-level profile
  didn't return enough levels, so the panel falls back to the capped-severe teaching
  example and says so. Hit **↻ Refresh** or try another location.
- **Port already in use** — Vite auto-bumps the web port; for the proxy set
  `PORT=3002` and update `vite.config.js`'s proxy target to match.

## Production build (optional)

```bash
npm run build     # outputs dist/
npm run preview   # serve the built UI (still needs the proxy: npm run dev:server)
```

---

## ⚠ Disclaimer

For situational awareness and educational use only. **NOT** for operational,
aviation, marine, or life-safety decisions. Always consult official NWS forecasts
and warnings. Data © their respective providers (NWS/NOAA, Open-Meteo, Windy.com, Tropical Tidbits,
NOAA/NESDIS/STAR, NOAA SPC, University of Wyoming).
