import { useEffect, useMemo, useState } from 'react';
import Section from './Section.jsx';
import Sparkline from './Sparkline.jsx';
import WindArrow from './WindArrow.jsx';
import { loadMountains } from '../api/mountains.js';
import { REGIONS, WIND_HOLD_MPH, gridFlag } from '../lib/resorts.js';
import { SNOW_TRACE_CM } from '../lib/mountains.js';
import { sortByDistance } from '../lib/geo.js';
import { initsFromChips } from '../lib/modelSuite.js';
import { clockDay } from '../lib/localClock.js';
import { compass8, display, displayParts } from '../lib/units.js';
import { useUnits } from '../lib/unitsContext.jsx';

// MOUNTAINS — one card per resort (src/lib/resorts.js), nearest first.
// Observed snow (SNOTEL / CDEC) beside model snow at base AND summit
// (Open-Meteo, `elevation=` per point, freshest-run chain), a derived
// wind-hold risk, a rain-at-base flag, and the NWS grid-vs-terrain check.
// Lift status is link-out only (see resorts.js for why).

const FT_PER_M = 3.28084;

export default function Mountains({ location, layer, refreshKey, defaultOpen, sectionId = 'mountains' }) {
  const { system } = useUnits();
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [region, setRegion] = useState('All');
  const initsKey = JSON.stringify(layer?.chips ? initsFromChips(layer.chips) : {});

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    loadMountains({ inits: JSON.parse(initsKey) })
      .then((data) => !cancelled && setState({ loading: false, error: null, data }))
      .catch((e) => !cancelled && setState({ loading: false, error: String(e.message || e), data: null }));
    return () => {
      cancelled = true;
    };
  }, [refreshKey, initsKey]);

  const cards = useMemo(() => {
    const all = state.data?.cards ?? [];
    const sorted = sortByDistance(all, location.lat, location.lon, (c) => [c.resort.base.lat, c.resort.base.lon]);
    return region === 'All' ? sorted : sorted.filter((c) => c.resort.region === region);
  }, [state.data, location.lat, location.lon, region]);

  const summary = useMemo(() => mountainsSummary(state, cards, system), [state, cards, system]);
  const errs = state.data ? Object.entries(state.data.errors).filter(([, v]) => v) : [];

  return (
    <Section
      id={sectionId}
      title="Mountains"
      kicker="ski resorts · observed · models"
      note="Observed snow from SNOTEL/CDEC; model snow at each resort's base and summit elevation (freshest run first, range across models). Wind-hold risk and rain-at-base are derived — not the resort's call. Lift status: the resort's own page."
      collapsible
      defaultOpen={defaultOpen}
      summary={summary}
    >
      <div className="col-12">
        <div className="mtn-bar" role="group" aria-label="Filter resorts by region">
          {['All', ...REGIONS].map((r) => (
            <button key={r} type="button" className={`mtn-chip${region === r ? ' active' : ''}`} aria-pressed={region === r} onClick={() => setRegion(r)}>
              {r}
            </button>
          ))}
          <span className="mtn-bar-note">nearest first</span>
        </div>
        {errs.length > 0 && (
          <p className="mtn-warn">
            ⚠ Partly unavailable: {errs.map(([k, v]) => `${k} (${v})`).join(' · ')}
          </p>
        )}
      </div>
      {state.error && (
        <div className="col-12">
          <div className="state error">⚠ Mountains unavailable: {state.error}</div>
        </div>
      )}
      {!state.data && !state.error && (
        <div className="col-12">
          <div className="state">
            <span className="spinner" /> Loading resorts…
          </div>
        </div>
      )}
      {cards.map((c) => (
        <div className="col-4" key={c.resort.id}>
          {c.offSeason ? <OffSeasonCard c={c} system={system} /> : <ResortCard c={c} system={system} now={state.data.now} />}
        </div>
      ))}
    </Section>
  );
}

// ---------------------------------------------------------------------------

const snow = (cm, system) => displayParts('snowDepth', cm, system);
const snowRange = (s, system) => {
  if (!s || s.minCm == null) return '—';
  const lo = snow(s.minCm, system).num;
  const hi = snow(s.maxCm, system);
  return lo === hi.num ? hi.text : `${lo}–${hi.text}`;
};
const elev = (ft, system) => display('elevation', ft / FT_PER_M, system);
const miles = (mi) => (mi == null ? '' : `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`);

function Links({ r }) {
  return (
    <span className="mtn-links">
      <a href={r.snowReportUrl} target="_blank" rel="noreferrer">
        Snow report ↗
      </a>
      {r.liftStatusUrl !== r.snowReportUrl && (
        <a href={r.liftStatusUrl} target="_blank" rel="noreferrer">
          Lifts ↗
        </a>
      )}
    </span>
  );
}

function Head({ c }) {
  const r = c.resort;
  return (
    <div className="panel-head mtn-head">
      <span className="panel-title">{r.name}</span>
      <span className="mtn-region">{r.region}</span>
      {c.distanceMi != null && <span className="panel-sub">{miles(c.distanceMi)}</span>}
    </div>
  );
}

function ObsLine({ c, system, now }) {
  const st = c.station;
  const o = c.obs;
  if (!st) {
    return (
      <div className="mtn-obs">
        <span className="mtn-label">Observed</span> <span className="mtn-modelonly">model-only — no snow station near this resort</span>
      </div>
    );
  }
  const src = `${st.network} ${st.name} · ${elev(st.elevationFt, system)} · ${miles(st.distanceMi)} away`;
  if (!o?.kind) {
    return (
      <div className="mtn-obs">
        <span className="mtn-label">Observed</span> <span className="mtn-dim">— {o?.error || o?.note || 'no current reading'}</span>
        <div className="mtn-src">{src}</div>
      </div>
    );
  }
  const ch = o.change24Cm;
  const chTxt = ch == null ? '24 h change —' : `${ch > 0 ? '+' : ch < 0 ? '−' : '±'}${snow(Math.abs(ch), system).text} in 24 h`;
  const asOf = clockDay(o.asOf, c.utcOffsetSec, now);
  return (
    <div className="mtn-obs">
      <span className="mtn-label">{o.kind === 'swe' ? 'Observed SWE' : 'Observed depth'}</span>{' '}
      <strong className="mtn-big">{snow(o.cm, system).text}</strong> <span className="mtn-dim">{chTxt}</span>{' '}
      <span className="mtn-asof">as of {asOf}</span>
      {st.weak && (
        <span className="chip mtn-weak" title={`Station is more than 3 mi from the resort — its depth is not the resort's depth.`}>
          weak match
        </span>
      )}
      {o.kind === 'swe' && <div className="mtn-src">{o.note}</div>}
      <div className="mtn-src">{src}</div>
    </div>
  );
}

function SnowTable({ c, system }) {
  const row = (label, ft, p) => (
    <tr>
      <th scope="row">
        {label} <span className="mtn-dim">{elev(ft, system)}</span>
      </th>
      <td title={p ? `best: ${p.next24.bestCm == null ? '—' : snow(p.next24.bestCm, system).text} (${p.next24.bestModels.join('→')})` : ''}>{snowRange(p?.next24, system)}</td>
      <td title={p ? `best: ${p.next72.bestCm == null ? '—' : snow(p.next72.bestCm, system).text} · models: ${p.next72.byModel.map((m) => m.model).join(', ')}` : ''}>{snowRange(p?.next72, system)}</td>
      <td>{p?.past24.bestCm == null ? '—' : snow(p.past24.bestCm, system).text}</td>
    </tr>
  );
  return (
    <table className="mtn-table">
      <caption>Model snowfall — range across models</caption>
      <thead>
        <tr>
          <th />
          <th scope="col">next 24 h</th>
          <th scope="col">next 72 h</th>
          <th scope="col">
            past 24 h <span className="mtn-dim">model est.</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {row('Summit', c.resort.summit.elevationFt, c.summit)}
        {row('Base', c.resort.base.elevationFt, c.base)}
      </tbody>
    </table>
  );
}

function GustLine({ c, system, now }) {
  const g = c.gust;
  if (!g) return <div className="mtn-row mtn-dim">Summit gust — unavailable</div>;
  const w = displayParts('wind', g.ms, system);
  const label = { low: 'LOW', mod: 'MOD', high: 'HIGH' }[g.risk];
  return (
    <div className="mtn-row mtn-gust">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <WindArrow cx={15} cy={15} dirFrom={g.dirFrom} len={10} color="var(--ink-0)" strokeWidth={1.8} />
      </svg>
      <span>
        <span className="mtn-label">Summit gust peak</span>{' '}
        <strong>
          {compass8(g.dirFrom)} {w.text}
        </strong>{' '}
        <span className="mtn-dim">{clockDay(g.t, c.utcOffsetSec, now, { short: true })} · next 24 h</span>
      </span>
      <span
        className={`chip chip-derived mtn-hold mtn-hold-${g.risk}`}
        title={`Derived wind-hold risk from the model summit gust: LOW < ${WIND_HOLD_MPH.mod} mph · MOD ${WIND_HOLD_MPH.mod}–${WIND_HOLD_MPH.high} · HIGH > ${WIND_HOLD_MPH.high}. Model gusts understate exposed ridges. Derived — not the resort's call.`}
      >
        wind hold {label} · derived
      </span>
    </div>
  );
}

function RainLine({ c, system, now }) {
  const r = c.rainAtBase;
  if (!r || r.flag === false) return null;
  if (r.flag == null) return <div className="mtn-row mtn-dim">Rain at base: cannot judge — {r.reason}</div>;
  return (
    <div className="mtn-row mtn-rain" title="Derived: hours where the base is wet and the derived snow level (RRFS wet-bulb-zero − 1,000 ft) stands above the base elevation.">
      ☔ <strong>Rain at base</strong> from {clockDay(r.firstT, c.utcOffsetSec, now, { short: true })} — snow level up to{' '}
      {display('height', r.maxSnowLevelFt / FT_PER_M, system)} vs base {elev(c.resort.base.elevationFt, system)} ({r.hours} h) <span className="mtn-dim">derived</span>
    </div>
  );
}

// NWS grid cell vs the resort's terrain. The amber grid-vs-terrain chip marks
// NWS-SOURCED values only (the 7-day highs/lows, for instance), because only
// those describe the grid cell's ground. Nothing on a resort card is NWS-
// sourced — the snow numbers are model output computed AT each point's own
// elevation — so here the cells are a neutral reference line and the delta
// lives in the tooltip, where it says what it would affect.
function GridLine({ c, system }) {
  const p = (which) => {
    const x = c.resort[which];
    const d = x.gridDeltaFt;
    const delta = `${d > 0 ? '+' : d < 0 ? '−' : '±'}${display('elevation', Math.abs(d) / FT_PER_M, system)}`;
    const off = gridFlag(d) === 'amber';
    return (
      <span
        className="mtn-grid"
        title={
          `NWS grid ${x.grid.wfo} ${x.grid.x},${x.grid.y}: cell terrain ${elev(x.grid.elevationFt, system)} vs this point ${elev(x.elevationFt, system)} (Δ ${delta}). ` +
          (off
            ? 'More than 500 ft apart: an NWS point forecast here describes different ground. '
            : 'Within 500 ft. ') +
          'The model snow numbers on this card are computed at the point itself, not on the grid cell.'
        }
      >
        {which} {elev(x.grid.elevationFt, system)}
      </span>
    );
  };
  return (
    <div className="mtn-row mtn-gridline">
      <span className="mtn-label">NWS grid cells</span> {p('base')} {p('summit')}
    </div>
  );
}

function ResortCard({ c, system, now }) {
  const r = c.resort;
  const last = c.spark?.length ? c.spark.at(-1) : null;
  return (
    <section className="panel mtn-card" aria-label={r.name}>
      <Head c={c} />
      <div className="panel-body">
        <ObsLine c={c} system={system} now={now} />
        <SnowTable c={c} system={system} />
        <div className="mtn-spark">
          <span className="mtn-label">Summit snow, next 72 h (cumulative, best model)</span>
          {/* Sparkline auto-scales; below a trace that would draw noise as a storm. */}
          {last != null && last >= SNOW_TRACE_CM ? (
            <>
              <Sparkline values={c.spark} label={`Cumulative summit snowfall over the next 72 hours: ${snow(last, system).text}`} height={28} />
              <span className="mtn-dim">{snow(last, system).text}</span>
            </>
          ) : (
            <span className="mtn-dim">{last == null ? '—' : 'no snow in the best model'}</span>
          )}
        </div>
        <GustLine c={c} system={system} now={now} />
        <RainLine c={c} system={system} now={now} />
        <GridLine c={c} system={system} />
        <div className="mtn-foot">
          {r.areas && <span className="mtn-dim">{r.areas.join(' + ')} · </span>}
          <Links r={r} />
        </div>
      </div>
    </section>
  );
}

function OffSeasonCard({ c, system }) {
  return (
    <section className="panel mtn-card mtn-off" aria-label={`${c.resort.name} — off-season`}>
      <Head c={c} />
      <div className="panel-body">
        <div className="mtn-off-line">
          Off-season / no snow — depth {snow(c.obs?.kind === 'depth' ? c.obs.cm : c.modelDepthCm ?? 0, system).text}
          {c.obs?.kind === 'depth' ? '' : ' (model)'}, no model snow at the summit in the next 72 h.
        </div>
        <div className="mtn-foot">
          <Links r={c.resort} />
        </div>
      </div>
    </section>
  );
}

function mountainsSummary(state, cards, system) {
  if (state.error) return 'Unavailable';
  if (!state.data) return 'Loading…';
  const live = cards.filter((c) => !c.offSeason);
  const top = live
    .filter((c) => c.summit?.next72.maxCm != null)
    .sort((a, b) => b.summit.next72.maxCm - a.summit.next72.maxCm)[0];
  const parts = [];
  if (cards[0]) parts.push(`Nearest ${cards[0].resort.name}${cards[0].distanceMi != null ? ` (${miles(cards[0].distanceMi)})` : ''}`);
  if (top && top.summit.next72.maxCm >= 0.25) parts.push(`most snow 72 h: ${top.resort.name} ${snowRange(top.summit.next72, system)}`);
  const holds = cards.filter((c) => c.gust?.risk === 'high').length;
  if (holds) parts.push(`${holds} HIGH wind-hold`);
  return parts.join(' · ');
}
