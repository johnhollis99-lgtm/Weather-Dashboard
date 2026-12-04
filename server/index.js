// Express proxy server.
//
// Purpose: a few weather data sources block cross-origin browser requests or
// hotlinking (notably SPC outlooks and Tropical Tidbits model maps). We fetch
// them server-side and pipe the bytes back so the frontend can render them as
// REAL INLINE <img> elements instead of click-out links.
//
// CORS-friendly sources (NWS, Open-Meteo, GOES CDN) are fetched
// directly from the browser and never touch this server.

import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProvenance } from '../scripts/buildInfo.mjs';
import { META_IDS, ensembleUrl, levelsUrl, metaUrl, nowcastUrl, suiteUrl } from '../src/lib/modelSuite.js';
import { cdecUrl, resortLevelsUrl, resortsUrl } from '../src/lib/mountains.js';
import { marineUrl, ndbcUrl, parseNdbc, spotWindUrl } from '../src/lib/surf.js';
import { CDEC_IDS, OBS_STATIONS } from '../src/lib/obsStations.js';
import { BUOY_IDS } from '../src/lib/surfSpots.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, '..', 'dist');

const app = express();
const PORT = process.env.PORT || 3001;

// Descriptive User-Agent — NWS requires one, and it's polite for the others.
const UA =
  'wx-dashboard/1.0 (local meteorological dashboard; contact: local user)';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Pipe an upstream image through to the client, preserving content-type.
async function pipeImage(res, url, label, extraHeaders = {}) {
  const upstream = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'image/avif,image/webp,image/png,image/gif,image/*,*/*;q=0.8',
      ...extraHeaders,
    },
    redirect: 'follow',
  });
  if (!upstream.ok) {
    return res
      .status(502)
      .json({ error: `${label} upstream returned ${upstream.status}`, url });
  }
  const ct = upstream.headers.get('content-type') || '';
  // Some sources return an HTML error page with 200; guard against that so the
  // <img> tag gets a real error instead of a broken image of HTML.
  if (!ct.startsWith('image/')) {
    return res
      .status(502)
      .json({ error: `${label} did not return an image (${ct})`, url });
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  res.set('Content-Type', ct);
  res.set('Cache-Control', 'public, max-age=300');
  res.send(buf);
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// Health + provenance. `build.app` answers "which commit is this deploy
// running?" in one curl — the question that previously took reading hashed
// bundle names and grepping minified JS, while production sat three commits
// stale. Read once at boot: it cannot change without a restart, and shelling
// out to git per request would be absurd.
//
// `startedAt`, not `builtAt`: this process did not build dist/ (a separate step
// did, possibly elsewhere), so boot time is the only timestamp it can report
// honestly. The bundle carries its own `builtAt`; see scripts/buildInfo.mjs.
//
// This SHA attests to the commit THIS SERVER PROCESS booted from. The footer
// reports the commit its BUNDLE was built from. They are independent claims: if
// the two disagree, dist/ and the server came from different commits — a
// half-applied deploy, which is exactly the failure this pair exists to catch.
// Keep both; neither is redundant with the other.
const BUILD = { startedAt: new Date().toISOString(), app: readProvenance() };

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'wx-dashboard-proxy', port: PORT, build: BUILD });
});

// SPC convective + fire-weather outlook images (now served as .png).
// These come from SPC's /products/outlook/ tree and back the Hazards panel.
// (Unrelated to the retired Upper-Air card, which used a different SPC tree.)
const SPC_OUTLOOKS = {
  day1cat: 'https://www.spc.noaa.gov/products/outlook/day1otlk.png',
  day2cat: 'https://www.spc.noaa.gov/products/outlook/day2otlk.png',
  day3cat: 'https://www.spc.noaa.gov/products/outlook/day3otlk.png',
  day1fire: 'https://www.spc.noaa.gov/products/fire_wx/day1otlk_fire.png',
  day2fire: 'https://www.spc.noaa.gov/products/fire_wx/day2otlk_fire.png',
};
app.get('/api/spc-outlook', async (req, res) => {
  try {
    const url = SPC_OUTLOOKS[String(req.query.img)];
    if (!url) return res.status(400).json({ error: 'unknown outlook image' });
    await pipeImage(res, url, 'SPC outlook');
  } catch (err) {
    res.status(502).json({ error: 'spc outlook proxy failed', detail: String(err) });
  }
});

// NDOT 511 (nvroads.com) sends X-Frame-Options: SAMEORIGIN, so it can't be
// iframed directly. We fetch the top document, strip the framing header, and
// inject <base href> so its root-relative assets still load from nvroads.
// (Caltrans QuickMap has no such header and is embedded directly, no proxy.)
app.get('/api/ndot', async (_req, res) => {
  try {
    const upstreamUrl = 'https://www.nvroads.com/';
    const r = await fetch(upstreamUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    });
    if (!r.ok) {
      return res.status(502).send(`<p>NDOT 511 upstream returned ${r.status}.</p>`);
    }
    let html = await r.text();
    // Make root-relative URLs resolve back to nvroads.com.
    if (!/<base\s/i.test(html)) {
      html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${upstreamUrl}">`);
    }
    // Never echo a framing-blocker; set permissive framing for localhost.
    res.removeHeader('X-Frame-Options');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Content-Security-Policy', "frame-ancestors 'self' http://localhost:* https://conductor-assistant.onrender.com");
    res.send(html);
  } catch (err) {
    res.status(502).send(`<p>NDOT 511 proxy failed: ${String(err)}</p>`);
  }
});

// ---------------------------------------------------------------------------
// Model forecast maps — Tropical Tidbits graphics (latest full model runs).
// TT hotlink-protects its images, so we fetch server-side with a Referer and
// pipe them inline. Everything is whitelisted (no open proxy).
// ---------------------------------------------------------------------------
// probeField: the image used to decide whether a run exists. RRFS publishes no
// plain `mslp_pcpn` on TT (404 for every region), only `mslp_pcpn_frzn`, so it
// cannot share GFS's probe.
//
// RRFS runs hourly, but only 00/06/12/18Z go out to f084 (verified 2026-12-03:
// 12Z → 84 frames, 15Z → 18), so cadence 6 deliberately skips the short runs.
// RRFS took the slot of a retired model TT no longer publishes (see CLAUDE.md).
const MODEL_CFG = {
  gfs: { cadenceH: 6, backoffH: 5, maxFrame: 49, probeField: 'mslp_pcpn' },
  rrfs: { cadenceH: 6, backoffH: 4, maxFrame: 84, probeField: 'mslp_pcpn_frzn' },
  ecmwf: { cadenceH: 12, backoffH: 8, maxFrame: 41, probeField: 'mslp_pcpn' },
};
const MODEL_FIELDS = new Set(['mslp_pcpn', 'mslp_pcpn_frzn', 'apcpn', 'ref_frzn', 'mslp_wind']);
const MODEL_REGIONS = new Set(['us', 'wus']);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n) => String(n).padStart(2, '0');

function runCandidates(model, now = new Date(), count = 4) {
  const cfg = MODEL_CFG[model] || MODEL_CFG.gfs;
  let t = new Date(now.getTime() - cfg.backoffH * 3600 * 1000);
  const h = Math.floor(t.getUTCHours() / cfg.cadenceH) * cfg.cadenceH;
  t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), h));
  const out = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(t.getTime() - i * cfg.cadenceH * 3600 * 1000);
    const stamp = `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}`;
    out.push({ stamp, label: `${pad2(d.getUTCHours())}Z ${d.getUTCDate()} ${MON[d.getUTCMonth()]}` });
  }
  return out;
}

const ttUrl = (model, run, field, region, frame) =>
  `https://www.tropicaltidbits.com/analysis/models/${model}/${run}/${model}_${field}_${region}_${frame}.png`;

const modelRunCache = new Map(); // model -> { ts, run }
async function resolveModelRun(model) {
  const cached = modelRunCache.get(model);
  if (cached && Date.now() - cached.ts < 30 * 60 * 1000) return cached.run;
  const probeField = (MODEL_CFG[model] || MODEL_CFG.gfs).probeField;
  for (const c of runCandidates(model)) {
    try {
      const r = await fetch(ttUrl(model, c.stamp, probeField, 'us', 1), {
        headers: { 'User-Agent': UA, Referer: 'https://www.tropicaltidbits.com/' },
      });
      const ct = r.headers.get('content-type') || '';
      if (r.ok && ct.startsWith('image/')) {
        const run = { stamp: c.stamp, label: c.label };
        modelRunCache.set(model, { ts: Date.now(), run });
        return run;
      }
    } catch {
      /* next candidate */
    }
  }
  return null;
}

app.get('/api/model-info', async (req, res) => {
  const model = String(req.query.model || 'gfs');
  if (!MODEL_CFG[model]) return res.status(400).json({ error: 'unknown model' });
  const run = await resolveModelRun(model);
  if (!run) return res.json({ found: false, model });
  res.json({ found: true, model, run: run.stamp, label: run.label, maxFrame: MODEL_CFG[model].maxFrame });
});

app.get('/api/model', async (req, res) => {
  try {
    const model = String(req.query.model || 'gfs');
    const field = String(req.query.field || 'mslp_pcpn');
    const region = String(req.query.region || 'us');
    const frame = Math.max(1, Math.min(99, parseInt(req.query.frame, 10) || 1));
    if (!MODEL_CFG[model] || !MODEL_FIELDS.has(field) || !MODEL_REGIONS.has(region)) {
      return res.status(400).json({ error: 'invalid model/field/region' });
    }
    let run = String(req.query.run || '').replace(/\D/g, '');
    if (run.length !== 10) {
      const resolved = await resolveModelRun(model);
      if (!resolved) return res.status(502).json({ error: 'no recent model run found for ' + model });
      run = resolved.stamp;
    }
    await pipeImage(res, ttUrl(model, run, field, region, frame), 'model map', {
      Referer: 'https://www.tropicaltidbits.com/',
    });
  } catch (err) {
    res.status(502).json({ error: 'model proxy failed', detail: String(err) });
  }
});

// ---------------------------------------------------------------------------
// Open-Meteo model data layer — multi-model suite, 15-min nowcast, RRFS
// pressure levels, ensembles, and per-model run metadata.
//
// Why proxied at all (Open-Meteo is CORS-friendly): caching. Every response is
// held for OM_TTL_MS (10 min — Open-Meteo's fair-use guidance, and none of
// these models updates faster than hourly), shared across every browser tab and
// visitor, so the 5-min dashboard refresh doesn't double the upstream load.
// Not an open proxy: URLs are built here from src/lib/modelSuite.js — the same
// builders the client documents — and the only free inputs are lat/lon.
// ---------------------------------------------------------------------------
const OM_TTL_MS = 10 * 60 * 1000;
const OM_CACHE_MAX = 300; // entries; ~5 kinds × 60 locations
const omCache = new Map(); // url -> { ts, promise }

function omFetch(url) {
  const hit = omCache.get(url);
  if (hit && Date.now() - hit.ts < OM_TTL_MS) return hit.promise;
  // Cache the PROMISE so concurrent identical requests share one upstream call.
  const promise = (async () => {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    const body = await r.json().catch(() => null);
    if (!r.ok || !body || body.error) {
      const e = new Error(body?.reason || `Open-Meteo upstream returned ${r.status}`);
      e.status = r.status === 429 ? 429 : 502;
      throw e;
    }
    return body;
  })();
  omCache.delete(url); // re-insert at the end so eviction stays oldest-first
  omCache.set(url, { ts: Date.now(), promise });
  promise.catch(() => omCache.delete(url)); // never cache a failure
  if (omCache.size > OM_CACHE_MAX) omCache.delete(omCache.keys().next().value); // oldest first
  return promise;
}

function parseLatLon(req) {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

const OM_KINDS = { suite: suiteUrl, nowcast: nowcastUrl, levels: levelsUrl, ensemble: ensembleUrl };

// All model init times in one call: { [metaId]: meta.json | { error } }.
// Declared before the :kind route so 'meta' never matches it.
app.get('/api/om/meta', async (_req, res) => {
  const entries = await Promise.all(
    META_IDS.map(async (id) => {
      try {
        const m = await omFetch(metaUrl(id));
        // crs_wkt is a multi-KB projection string nobody downstream reads.
        const { crs_wkt: _drop, ...rest } = m;
        return [id, rest];
      } catch (err) {
        return [id, { error: String(err.message || err) }];
      }
    }),
  );
  res.set('Cache-Control', 'public, max-age=600');
  res.json(Object.fromEntries(entries));
});

app.get('/api/om/:kind', async (req, res) => {
  const build = OM_KINDS[req.params.kind];
  if (!build) return res.status(400).json({ error: 'unknown data kind' });
  const ll = parseLatLon(req);
  if (!ll) return res.status(400).json({ error: 'lat/lon required' });
  try {
    const body = await omFetch(build(ll.lat, ll.lon));
    res.set('Cache-Control', 'public, max-age=600');
    res.json(body);
  } catch (err) {
    res.status(err.status || 502).json({ error: `open-meteo ${req.params.kind}: ${err.message || err}` });
  }
});

// ---------------------------------------------------------------------------
// Mountains + Coast — registry-driven requests (no free inputs at all)
// ---------------------------------------------------------------------------
// Each is ONE multi-location Open-Meteo request built from the registries in
// src/lib/resorts.js and src/lib/surfSpots.js; response index i ↔ registry
// entry i. Same 10-min cache and in-flight de-duplication as /api/om/:kind.
const REGISTRY_KINDS = {
  resorts: () => resortsUrl(),
  'resort-levels': () => resortLevelsUrl(),
  marine: () => marineUrl(),
  'spot-wind': () => spotWindUrl(),
};
app.get('/api/om/registry/:kind', async (req, res) => {
  const build = REGISTRY_KINDS[req.params.kind];
  if (!build) return res.status(400).json({ error: 'unknown registry kind' });
  try {
    const body = await omFetch(build());
    res.set('Cache-Control', 'public, max-age=600');
    res.json(body);
  } catch (err) {
    res.status(err.status || 502).json({ error: `open-meteo ${req.params.kind}: ${err.message || err}` });
  }
});

// Observation feeds that send no CORS header (CDEC snow sensors, NDBC buoys).
// Station ids come from the registries only — not an open proxy. 10-min cache,
// failures never cached.
const OBS_TTL_MS = 10 * 60 * 1000;
const obsCache = new Map(); // url -> { ts, promise }
function obsFetch(url, parse) {
  const hit = obsCache.get(url);
  if (hit && Date.now() - hit.ts < OBS_TTL_MS) return hit.promise;
  const promise = (async () => {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    return parse(await r.text());
  })();
  obsCache.set(url, { ts: Date.now(), promise });
  promise.catch(() => obsCache.delete(url));
  if (obsCache.size > 100) obsCache.delete(obsCache.keys().next().value);
  return promise;
}
const settled = async (p) => {
  try {
    return { ok: true, value: await p };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
};

// { [stationId]: { ok, value: rows[] } | { ok:false, error } } — CDEC JSONDataServlet.
app.get('/api/obs/cdec', async (_req, res) => {
  // The URL changes with the PST day, so the cache key rolls over by itself.
  const entries = await Promise.all(
    CDEC_IDS.map(async (id) => [id, await settled(obsFetch(cdecUrl(id, OBS_STATIONS[id]), (t) => JSON.parse(t)))]),
  );
  res.set('Cache-Control', 'public, max-age=600');
  res.json(Object.fromEntries(entries));
});

// { [buoyId]: { ok, value: rows[] newest-first (≤ 48) } | { ok:false, error } } — NDBC realtime2.
// Parsed here: the raw files are ~600 KB each (45 days); the card needs hours.
app.get('/api/obs/ndbc', async (_req, res) => {
  const entries = await Promise.all(
    BUOY_IDS.map(async (id) => [id, await settled(obsFetch(ndbcUrl(id), (t) => parseNdbc(t).slice(0, 48)))]),
  );
  res.set('Cache-Control', 'public, max-age=600');
  res.json(Object.fromEntries(entries));
});

// In production (e.g. on Render) this same service also serves the built
// frontend, so the whole dashboard is one origin/URL. In dev the frontend is
// served by Vite (5173) and proxies /api here, so this block is inert.
if (existsSync(distDir)) {
  app.use(express.static(distDir));
  // SPA fallback for client routes — but never swallow /api/*.
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
  console.log('[proxy] serving built frontend from /dist');
}

app.listen(PORT, () => {
  console.log(`[proxy] wx-dashboard listening on http://localhost:${PORT}`);
  console.log(`[proxy] inline image routes: /api/spc-outlook, /api/ndot, /api/model`);
  console.log(`[proxy] model data (10-min cache): /api/om/{suite,nowcast,levels,ensemble,meta}, /api/om/registry/*`);
  console.log(`[proxy] observations (10-min cache): /api/obs/{cdec,ndbc}`);
});
