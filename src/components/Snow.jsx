import Panel, { ResourceState } from './Panel.jsx';
import { pickGridValue, nearestHourIndex } from '../lib/diagnostics.js';
import { display } from '../lib/units.js';
import { TAHOE_LAKE_FT, isTahoeArea } from '../lib/locations.js';
import { useUnits } from '../lib/unitsContext.jsx';
import { bestHourly } from '../lib/modelSuite.js';

// Snow — the slimmed panel. The snow-level TIMELINE moved to the meteogram's
// snow lane (official line, derived dashed fallback, pass reference lines and
// crossing times). What stays: amounts, depth, freezing level, NWS snowfall,
// daily totals, and the pass table — which now reads the SAME merged snow level
// the meteogram draws (official wherever NWS has it), for the passes within
// 40 mi of the location (passesNear, from passes.js — the only place pass
// elevations live).

const FT = 3.28084;

export default function Snow({ gfs, grid, location, layer }) {
  const { system } = useUnits();
  const data = gfs?.data;
  let body = null;

  if (data?.hourly?.time?.length) {
    const h = data.hourly;
    const i = nearestHourIndex(h.time, data.utc_offset_seconds);
    const i18 = Math.min(h.time.length, i + 18);

    const snow18cm = (h.snowfall || []).slice(i, i18).reduce((a, b) => a + (b || 0), 0);
    const depthM = h.snow_depth?.[i] ?? null;
    const fzM = h.freezing_level_height?.[i] ?? null;
    const snowAmt = grid?.data ? pickGridValue(grid.data, 'snowfallAmount') : null; // mm of snow

    // Daily snowfall totals (cm) from the model.
    const daily = {};
    for (let k = 0; k < h.time.length; k++) {
      const day = h.time[k].slice(0, 10);
      daily[day] = (daily[day] || 0) + (h.snowfall?.[k] || 0);
    }
    const days = Object.entries(daily).filter(([, v]) => v > 0.05);

    body = (
      <>
        <div className="diag-grid">
          <Metric label="Snow next 18 h (GFS)" value={display('snowDepth', snow18cm, system)} />
          <Metric label="Current snow depth (GFS)" value={depthM != null ? display('snowDepth', depthM * 100, system) : null} />
          <Metric label="Freezing level (GFS)" value={fzM != null ? display('height', fzM, system) : null} />
          <Metric label="NWS snowfall (period)" value={snowAmt?.value != null ? display('snowDepth', snowAmt.value / 10, system) : null} />
        </div>

        {days.length > 0 && (
          <>
            <div className="diag-section-title">Daily snowfall (GFS)</div>
            <div className="diag-grid">
              {days.map(([day, cm]) => (
                <Metric
                  key={day}
                  label={new Date(day + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                  value={display('snowDepth', cm, system)}
                />
              ))}
            </div>
          </>
        )}

        <PassTable layer={layer} location={location} system={system} />
      </>
    );
  }

  return (
    <Panel title="Snow" sub="amounts · depth · freezing level · passes">
      <ResourceState resource={gfs}>{body}</ResourceState>
    </Panel>
  );
}

function PassTable({ layer, location, system }) {
  const passes = layer?.passes || [];
  const tahoe = isTahoeArea(location.lat, location.lon);
  if (!passes.length && !tahoe) return null;

  const series = layer?.snowLevel?.series?.ok ? layer.snowLevel.series.value : [];
  const now = layer?.now ?? Date.now();
  const H = 3600_000;
  const cur = series.find((p) => p.t <= now && p.t + H > now) ?? null;
  // Next 18 h of the merged series: a level exists only where NWS publishes one
  // or (derived) where precipitation falls within ±3 h — so an empty window
  // means no rain/snow line applies, and the per-pass verdicts are withheld.
  const ahead = series.filter((p) => p.t >= now - H && p.t < now + 18 * H && p.ft != null);
  // Same gate as before the revamp (≥ 0.2 mm in 18 h), now on the
  // freshest-run hours the meteogram plots rather than GFS alone.
  const wet = layer?.suite?.ok
    ? bestHourly(layer.suite.value)
        .filter((x) => x.t >= now - H && x.t < now + 18 * H)
        .reduce((sum, x) => sum + (x.pick?.h.precip ?? 0), 0) >= 0.2
    : false;
  const level = cur?.ft ?? ahead[0]?.ft ?? null;
  const src = cur?.ft != null ? cur.source : ahead[0]?.source;
  const elev = (ft) => display('elevation', ft / FT, system);

  const rows = [
    ...(tahoe ? [{ id: 'lake', name: 'Lake level', ft: TAHOE_LAKE_FT }] : []),
    ...passes.map((p) => ({ id: p.id, name: `${p.displayName} (${p.route})`, ft: p.elevationFt })),
  ];

  return (
    <>
      <div className="diag-section-title">Passes within 40 mi — snow level now</div>
      {level == null ? (
        <div className="obs-note">No snow level for this hour ({cur?.reason ?? 'unavailable'}). The meteogram’s snow lane shows when one applies.</div>
      ) : !wet ? (
        <div className="obs-note">
          Snow level would sit near {display('height', level / FT, system)} ({src}), but no model shows precipitation in the next
          18 h — no rain/snow line applies right now.
        </div>
      ) : (
        <>
          <div className="snow-context">
            {rows.map((r) => (
              <SnowRow key={r.id} name={`${r.name}, ${elev(r.ft)}`} ft={r.ft} snowLevelFt={level} />
            ))}
          </div>
          <div className="obs-note">
            Snow level ≈ {display('height', level / FT, system)} ({src === 'derived' ? 'derived — NWS has no value this hour' : 'official NWS'}): at or above
            it, snow; below it, rain. Crossing times are on the meteogram.
          </div>
        </>
      )}
    </>
  );
}

function Metric({ label, value, sub }) {
  return (
    <div className={`metric${value == null ? ' na' : ''}`}>
      <div className="m-label">{label}</div>
      <div className="m-value">{value ?? 'n/a'}</div>
      {sub ? <div className="m-sub">{sub}</div> : null}
    </div>
  );
}

function SnowRow({ name, ft, snowLevelFt }) {
  const snow = snowLevelFt <= ft;
  return (
    <div className="snow-row">
      <span>{name}</span>
      <span className={snow ? 'tag-snow' : 'tag-rain'}>{snow ? '❄ snow' : '🌧 rain'}</span>
    </div>
  );
}
