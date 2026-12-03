// Record live upstream responses as dated test fixtures for the model data layer.
//
//   node scripts/record-fixtures.mjs            → src/lib/__fixtures__/<UTC date>/
//
// Uses the SAME URL builders as the proxy (src/lib/modelSuite.js), so a fixture
// is byte-for-byte what /api/om/* would have served at that moment. Responses
// are stored raw; the one exception is the NWS gridpoint, trimmed to the
// properties the transforms read (the full document is ~1 MB of unrelated
// grids). manifest.json records when and from where each file came.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { META_IDS, ensembleUrl, levelsUrl, metaUrl, nowcastUrl, suiteUrl } from '../src/lib/modelSuite.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UA = 'wx-dashboard fixture recorder (keyless public-data dashboard)';

const PLACES = [
  { slug: 'south-lake-tahoe', lat: 38.9399, lon: -119.9772 },
  { slug: 'oceanside', lat: 33.1959, lon: -117.3795 },
];

async function get(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r.json();
}

const recordedAt = new Date();
const dir = path.join(__dirname, '..', 'src', 'lib', '__fixtures__', recordedAt.toISOString().slice(0, 10));
mkdirSync(dir, { recursive: true });
const manifest = { recordedAt: recordedAt.toISOString(), files: {} };
const save = (name, body, url, note) => {
  writeFileSync(path.join(dir, name), JSON.stringify(body));
  manifest.files[name] = { url, ...(note ? { note } : {}) };
  console.log('wrote', name);
};

const meta = {};
for (const id of META_IDS) {
  const { crs_wkt: _drop, ...m } = await get(metaUrl(id));
  meta[id] = m;
}
save('meta.json', meta, 'https://api.open-meteo.com/data/<id>/static/meta.json', 'crs_wkt dropped, as the proxy does');

for (const p of PLACES) {
  for (const [kind, build] of Object.entries({ suite: suiteUrl, nowcast: nowcastUrl, levels: levelsUrl, ensemble: ensembleUrl })) {
    const url = build(p.lat, p.lon);
    save(`${p.slug}-${kind}.json`, await get(url), url);
  }
  const NWS = { Accept: 'application/geo+json' };
  const pt = await get(`https://api.weather.gov/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, NWS);
  const grid = await get(pt.properties.forecastGridData, NWS);
  const { updateTime, elevation, snowLevel } = grid.properties;
  save(
    `${p.slug}-nws-grid.json`,
    { properties: { updateTime, elevation, snowLevel } },
    pt.properties.forecastGridData,
    'trimmed to properties.{updateTime, elevation, snowLevel}',
  );
}
writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('fixtures in', dir);
