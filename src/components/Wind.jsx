import Panel, { ResourceState } from './Panel.jsx';
import Sparkline from './Sparkline.jsx';
import { pickGridValue, nearestHourIndex } from '../lib/diagnostics.js';
import { compass8, display, displayParts, kmhToMs } from '../lib/units.js';
import { seriesAround } from '../lib/series.js';
import { useUnits } from '../lib/unitsContext.jsx';

// Wind — the slimmed panel. The hour-by-hour gust timeline it used to carry
// now lives in the meteogram's wind lane (arrows + gust line, every model in
// the tooltip). What stays here is what the meteogram does not plot: NWS
// gridpoint wind, transport wind, the 500 mb wind, and the advisory flags.
//
// Every number goes through the units registry (mph imperial, m/s metric).

// NWS criteria are DEFINED in mph; held here in m/s and formatted through the
// registry like everything else.
const MPH = 0.44704;
const CRIT = {
  hwwGust: 58 * MPH,
  hwwSust: 40 * MPH,
  advGust: 46 * MPH,
  advSust: 31 * MPH,
};

function advisory(maxGust, maxSust, system) {
  const d = (ms) => display('windSurface', ms, system);
  if (maxGust >= CRIT.hwwGust || maxSust >= CRIT.hwwSust)
    return { level: 'warn', text: `High Wind Warning criteria (gusts ≥${d(CRIT.hwwGust)} / sustained ≥${d(CRIT.hwwSust)})` };
  if (maxGust >= CRIT.advGust || maxSust >= CRIT.advSust)
    return { level: 'watch', text: `Wind Advisory criteria (gusts ≥${d(CRIT.advGust)} / sustained ≥${d(CRIT.advSust)})` };
  return null;
}

export default function Wind({ gfs, grid, diag }) {
  const { system } = useUnits();
  const data = gfs?.data;
  let body = null;
  const toUnit = (ms) => (ms == null ? null : Number(displayParts('windSurface', ms, system).num.replace(/,/g, '')));
  const W = (kmh) => displayParts('windSurface', kmhToMs(kmh), system);

  if (data?.hourly?.time?.length) {
    const h = data.hourly;
    const i = nearestHourIndex(h.time, data.utc_offset_seconds);
    const i18 = Math.min(h.time.length, i + 18);
    const gusts = (h.wind_gusts_10m || []).slice(i, i18).map((v) => v || 0);
    const spds = (h.wind_speed_10m || []).slice(i, i18).map((v) => v || 0);
    const maxGust = kmhToMs(Math.max(0, ...gusts));
    const maxSust = kmhToMs(Math.max(0, ...spds));
    const adv = advisory(maxGust, maxSust, system);

    // NWS gridpoint surface wind (km/h).
    const nSpd = grid?.data ? pickGridValue(grid.data, 'windSpeed') : null;
    const nGust = grid?.data ? pickGridValue(grid.data, 'windGust') : null;
    const nDir = grid?.data ? pickGridValue(grid.data, 'windDirection') : null;

    // Trailing 24 h in the display unit, so the sparkline matches its number.
    const tr = (key) => seriesAround(data, key, 24, (kmh) => toUnit(kmhToMs(kmh)));

    // From diagnostics: transport wind (NWS, km/h) + 500 mb wind (GFS, km/h).
    const tws = diag?.nws?.transportWindSpeed;
    const twd = diag?.nws?.transportWindDirection;
    const w500 = diag?.gfs?.windSpeed500;
    const d500 = diag?.gfs?.windDir500;
    const dirSpd = (dir, kmh) => `${compass8(dir)} ${W(kmh).num}`;

    body = (
      <>
        {adv && (
          <div className={`finding ${adv.level}`} style={{ marginBottom: 12 }}>
            <div className="f-title">⚠ {adv.text}</div>
          </div>
        )}
        <div className="diag-grid">
          <Metric label="Surface wind (Open-Meteo)" value={h.wind_speed_10m?.[i] != null ? dirSpd(h.wind_direction_10m?.[i], h.wind_speed_10m[i]) : null} unit={W(0).unit} spark={tr('wind_speed_10m')} sparkLabel="Surface wind, past 24 h" />
          <Metric label="Surface gust (Open-Meteo)" value={h.wind_gusts_10m?.[i] != null ? W(h.wind_gusts_10m[i]).num : null} unit={W(0).unit} spark={tr('wind_gusts_10m')} sparkLabel="Surface gusts, past 24 h" />
          <Metric label="Surface wind (NWS)" value={nSpd?.value != null ? dirSpd(nDir?.value, nSpd.value) : null} unit={W(0).unit} />
          <Metric label="Wind gust (NWS)" value={nGust?.value != null ? W(nGust.value).num : null} unit={W(0).unit} />
          <Metric label="Transport wind (NWS)" value={tws?.value != null ? dirSpd(twd?.value, tws.value) : null} unit={W(0).unit} />
          <Metric label="500 mb wind (GFS)" value={w500 != null ? dirSpd(d500, w500) : null} unit={W(0).unit} spark={tr('wind_speed_500hPa')} sparkLabel="500 mb wind, past 24 h" />
        </div>
        <div className="obs-note">
          Peak next 18 h (GFS): gusts {display('windSurface', maxGust, system)}, sustained {display('windSurface', maxSust, system)}. Hour-by-hour
          wind for every model is in the meteogram. Direction = where the wind comes from.
        </div>
      </>
    );
  }

  return (
    <Panel title="Wind" sub="NWS gridpoint · transport · 500 mb · advisory criteria">
      <ResourceState resource={gfs}>{body}</ResourceState>
    </Panel>
  );
}

// `spark` is a {values, nowIndex} window from series.js. The slot is rendered
// at a fixed height whether or not a series lands in it, so a card is the same
// height before and after data arrives — no shift on the 5-minute refresh.
function Metric({ label, value, unit, spark, sparkLabel }) {
  if (value == null) {
    return (
      <div className="metric na">
        <div className="m-label">{label}</div>
        <div className="m-value">n/a</div>
        <div className="m-spark" />
      </div>
    );
  }
  return (
    <div className="metric">
      <div className="m-label">{label}</div>
      <div className="m-value">
        {value}
        {unit ? <span className="m-unit"> {unit}</span> : null}
      </div>
      <div className="m-spark">{spark && <Sparkline values={spark.values} nowIndex={spark.nowIndex} label={sparkLabel} height={20} />}</div>
    </div>
  );
}
