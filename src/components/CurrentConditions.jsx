import Panel, { ResourceState } from './Panel.jsx';
import Sparkline from './Sparkline.jsx';
import WindDial from './WindDial.jsx';
import WindArrow from './WindArrow.jsx';
import { compass8, displayParts, kmhToMs, localTime } from '../lib/units.js';
import { useUnits } from '../lib/unitsContext.jsx';
import { aqiBand, readableOn, tempFill, textSafeOn } from '../lib/palette.js';
import { nearestHourIndex } from '../lib/diagnostics.js';
import { seriesAround } from '../lib/series.js';

// The card these values sit on — the reference background for any contrast
// decision made at runtime (see the headline tint below).
const CARD_BG = '#1a202a';

// Current conditions. Headline number is the ACTUAL OBSERVED temperature from
// the nearest reporting station — not the hour-0 forecast.
//
// Units policy: every value here is held in SI and formatted through the
// per-quantity registry in units.js, so the header's °F·ft / °C·m toggle
// governs temperature, wind, pressure AND visibility. (This panel previously
// hardcoded °F and mph, silently ignoring the toggle.)
export default function CurrentConditions({ obs, forecast, points, gfs, airQuality }) {
  const meta = points?.data;
  const sub = meta ? `${meta.city ?? ''}${meta.state ? ', ' + meta.state : ''}` : '';
  const cond = forecast?.data?.[0];

  return (
    <Panel title="Current Conditions" sub={sub} kind="official">
      <ResourceState resource={obs}>
        {obs?.data && <Body o={obs.data} cond={cond} gfs={gfs} airQuality={airQuality} />}
      </ResourceState>
    </Panel>
  );
}

function Body({ o, cond, gfs, airQuality }) {
  const { system } = useUnits();
  const km = o.stationDistanceKm;
  const temp = displayParts('temperature', o.temperatureC, system);
  const g = gfs?.data;

  // Trailing 24 h for each stat that has hourly history. Model series, since
  // observations are single-valued — labelled as such in the sparkline title.
  const tTrend = seriesAround(g, 'temperature_2m');
  const dTrend = seriesAround(g, 'dewpoint_2m');
  const hTrend = seriesAround(g, 'relative_humidity_2m');
  const wTrend = seriesAround(g, 'wind_speed_10m');
  const pTrend = seriesAround(g, 'surface_pressure');

  // The headline may carry its own ramp color, but ONLY where that specific
  // stop is legible as text on this card — the ramp fails at both extremes, and
  // tinting unconditionally would make the most extreme readings the least
  // readable. Everything else falls back to --ink-value.
  const headlineTint = textSafeOn(tempFill(o.temperatureC), CARD_BG, 4.5);

  return (
    <>
      <div className="cc-main">
        {/* Signature: the station model. Sky cover in the centre disc, wind
            arrow + "SW 12 mph" to its right (the app's one wind glyph — no
            knot barbs), temperature upper-left, dewpoint lower-left. */}
        <StationModel o={o} system={system} />
        <div className="cc-headline">
          <div className="cc-temp" style={headlineTint ? { color: headlineTint } : undefined}>
            {temp.num}
            <span className="cc-temp-unit">{temp.unit}</span>
          </div>
          <div className="cc-spark-slot">
            {tTrend && (
              <Sparkline
                values={tTrend.values}
                nowIndex={tTrend.nowIndex}
                label="Temperature, past 24 h (model)"
                tint={tempFill(o.temperatureC)}
                height={30}
              />
            )}
          </div>
          <div className="cc-cond">{o.textDescription || cond?.shortForecast || '—'}</div>
          <AqiChip airQuality={airQuality} />
        </div>

        {/* Circular data gets a dial. Numbers stay as text inside it. */}
        <WindDial
          speedKmh={o.windSpeedKmh}
          dirDeg={o.windDir}
          gustKmh={o.windGustKmh}
          system={system}
        />
      </div>

      <div className="cc-grid">
        <Row
          k="Temperature"
          q="temperature"
          si={o.temperatureC}
          system={system}
          src={o.fieldSources?.temperatureC}
          spark={tTrend}
          sparkTint={tempFill(o.temperatureC)}
          sparkLabel="Temperature, past 24 h"
        />
        <Row
          k="Dewpoint"
          q="temperature"
          si={o.dewpointC}
          system={system}
          src={o.fieldSources?.dewpointC}
          spark={dTrend}
          sparkTint={tempFill(o.dewpointC)}
          sparkLabel="Dewpoint, past 24 h"
        />
        <Row
          k="Humidity"
          plain={o.humidity != null ? `${Math.round(o.humidity)}%` : null}
          src={o.fieldSources?.humidity}
          spark={hTrend}
          sparkLabel="Relative humidity, past 24 h"
        />
        <Row
          k="Wind"
          plain={
            o.windSpeedKmh != null
              ? `${compass8(o.windDir)} ${displayParts('windSurface', kmhToMs(o.windSpeedKmh), system).text}`
              : null
          }
          src={o.fieldSources?.windSpeedKmh}
          spark={wTrend}
          sparkLabel="Wind speed, past 24 h"
        />
        <Row
          k="Pressure"
          q="pressureSurface"
          si={o.pressurePa}
          system={system}
          src={o.fieldSources?.pressurePa}
          spark={pTrend}
          sparkLabel="Surface pressure, past 24 h (model)"
        />
        <Row k="Visibility" q="visibility" si={o.visibilityM} system={system} src={o.fieldSources?.visibilityM} />
      </div>

      <div className="obs-note">
        Observed at {o.station}
        {km != null ? ` · ${km < 10 ? km.toFixed(1) : Math.round(km)} km` : ''} ·{' '}
        {localTime(o.timestamp, { hour: 'numeric', minute: '2-digit' })}
        {o.stationRank > 0 && (
          <>
            {' '}
            · {o.stationRank} nearer station{o.stationRank > 1 ? 's' : ''} had no usable observation
          </>
        )}
      </div>

      {/* Per-field sourcing. When no single nearby station publishes the whole
          picture we composite, and the panel must say so rather than implying
          one station reported everything. */}
      {o.composited && (
        <div className="obs-note cc-composite">
          Composited from {o.stationsUsed.length} stations —{' '}
          {o.stationsUsed
            .map((s) => `${s.id}${s.distanceKm != null ? ` ${Math.round(s.distanceKm)} km` : ''}`)
            .join(', ')}
          . Fields marked <span className="cc-src">⇱</span> came from a station other than {o.station}.
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Station model — meteorology's own glyph, five variables in one mark.
// ---------------------------------------------------------------------------
// Sky cover is drawn as the classic filled fraction of the centre disc. Wind
// is the app-wide arrow (points where it blows) with the FROM compass point and
// mph beneath — the same glyph as the meteogram's wind lane. Knot barbs were
// retired 2026-12-03.
function StationModel({ o, system }) {
  const t = displayParts('temperature', o.temperatureC, system);
  const td = displayParts('temperature', o.dewpointC, system);
  const ms = o.windSpeedKmh == null ? null : kmhToMs(o.windSpeedKmh);
  const w = ms == null ? null : displayParts('windSurface', ms, system);
  const calm = ms != null && ms < 0.45; // < 1 mph
  const dir = o.windDir;
  const cover = skyCover(o.textDescription);

  const cx = 46;
  const cy = 44;
  const r = 13;

  return (
    <svg className="station-model" viewBox="0 0 104 88" role="img" aria-label={stationModelLabel(o, t, td)}>
      <title>{stationModelLabel(o, t, td)}</title>
      {/* Sky-cover disc */}
      <circle cx={cx} cy={cy} r={r} className="sm-disc" />
      {cover === 'overcast' && <circle cx={cx} cy={cy} r={r} className="sm-fill" />}
      {cover === 'broken' && <path d={arcWedge(cx, cy, r, 270)} className="sm-fill" />}
      {cover === 'scattered' && <path d={arcWedge(cx, cy, r, 180)} className="sm-fill" />}
      {cover === 'few' && <path d={arcWedge(cx, cy, r, 90)} className="sm-fill" />}
      {cover !== 'clear' && <line x1={cx} y1={cy - r} x2={cx} y2={cy + r} className="sm-divider" />}

      {/* Wind arrow — points where it blows; label is where it comes FROM */}
      {w && dir != null && !calm && (
        <>
          <WindArrow
            cx={84}
            cy={26}
            dirFrom={dir}
            len={9}
            color="var(--ink-0)"
            label={`${compass8(dir)} ${w.num}`}
            labelDy={26}
            fontSize={13}
            strokeWidth={1.8}
            title={`Wind from ${compass8(dir)} (${Math.round(dir)}°) at ${w.text}`}
          />
          <text x={84} y={66} textAnchor="middle" className="sm-wunit">
            {w.unit}
          </text>
        </>
      )}
      {calm && (
        <>
          <circle cx={cx} cy={cy} r={r + 5} className="sm-calm" />
          <text x={84} y={48} textAnchor="middle" className="sm-wunit">
            calm
          </text>
        </>
      )}

      {/* Temperature upper-left, dewpoint lower-left — plotting convention */}
      <text x={cx - r - 6} y={cy - 6} className="sm-temp" textAnchor="end">
        {t.num}
      </text>
      <text x={cx - r - 6} y={cy + 16} className="sm-dew" textAnchor="end">
        {td.num}
      </text>
    </svg>
  );
}

function stationModelLabel(o, t, td) {
  return `Station model: temperature ${t.text}, dewpoint ${td.text}, ${
    o.windSpeedKmh != null ? `wind ${compass8(o.windDir)} ` : ''
  }${o.textDescription ? `, sky ${o.textDescription}` : ''}`;
}

function skyCover(text) {
  const s = (text || '').toLowerCase();
  if (!s) return 'unknown';
  if (/overcast/.test(s)) return 'overcast';
  if (/mostly cloudy|broken/.test(s)) return 'broken';
  if (/partly (cloudy|sunny)|scattered/.test(s)) return 'scattered';
  if (/mostly (clear|sunny)|few/.test(s)) return 'few';
  if (/clear|sunny|fair/.test(s)) return 'clear';
  return 'unknown';
}

// A pie wedge from 12 o'clock, clockwise, `deg` wide.
function arcWedge(cx, cy, r, deg) {
  const rad = ((deg - 90) * Math.PI) / 180;
  const x = cx + r * Math.cos(rad);
  const y = cy + r * Math.sin(rad);
  const large = deg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${x} ${y} Z`;
}

// `src` names the station a value was composited from (or "derived from RH").
// `spark` is a {values, nowIndex} window from series.js — every stat that has
// hourly history carries one, so a number is never shown without its trend.
function Row({ k, q, si, system, plain, src, spark, sparkTint, sparkLabel }) {
  const parts = q ? displayParts(q, si, system) : null;
  const empty = plain == null && (parts == null || parts.num === '—');
  return (
    <div className="cc-row">
      <span className="k">{k}</span>
      <span className="v">
        {empty ? (
          <span className="cc-na">—</span>
        ) : plain != null ? (
          plain
        ) : (
          <>
            {parts.num}
            {parts.unit ? <span className="m-unit"> {parts.unit}</span> : null}
          </>
        )}
        {src ? (
          <span className="cc-src" title={`from ${src}`} aria-label={`from ${src}`}>
            {' '}
            ⇱
          </span>
        ) : null}
      </span>
      {/* Fixed-height slot whether or not a sparkline lands in it, so the row
          height is identical before and after data arrives — no shift on the
          5-minute refresh. Hidden below 700px to keep phone rows compact. */}
      <span className="cc-row-spark">
        {spark && !empty && (
          <Sparkline values={spark.values} nowIndex={spark.nowIndex} label={sparkLabel} tint={sparkTint} height={18} />
        )}
      </span>
    </div>
  );
}

// AQI chip — the full Air Quality panel lives in "Wind, Snow & Air"; the Now
// card keeps the one number people look for. Same source (Open-Meteo Air
// Quality, US AQI, model) and the same EPA/AirNow official category fills as
// that panel, label color auto-picked for contrast. Fixed-size slot while
// loading so the card does not shift.
function AqiChip({ airQuality }) {
  const d = airQuality?.data;
  const h = d?.hourly;
  const i = h?.time?.length ? nearestHourIndex(h.time, d.utc_offset_seconds) : -1;
  const aqi = i >= 0 ? h.us_aqi?.[i] : null;
  if (aqi == null) {
    return (
      <span className="cc-aqi cc-aqi-empty" title={airQuality?.error ? `Air quality unavailable: ${airQuality.error}` : 'Air quality loading'}>
        AQI —
      </span>
    );
  }
  const band = aqiBand(aqi);
  return (
    <a
      className="cc-aqi"
      href="#details"
      style={{ background: band.fill, color: readableOn(band.fill) }}
      title={`US AQI ${Math.round(aqi)} — ${band.label} (Open-Meteo Air Quality, model). Full panel in Wind, Snow & Air.`}
    >
      <span className="cc-aqi-k">AQI</span> <span className="cc-aqi-v">{Math.round(aqi)}</span> · {band.short || band.label}
    </a>
  );
}
