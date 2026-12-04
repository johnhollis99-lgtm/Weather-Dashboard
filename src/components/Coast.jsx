import { useEffect, useMemo, useState } from 'react';
import Section from './Section.jsx';
import Sparkline from './Sparkline.jsx';
import WindArrow from './WindArrow.jsx';
import { loadCoast } from '../api/coast.js';
import { sortByDistance } from '../lib/geo.js';
import { GLASSY_MPH, OFFSHORE_MAX_DEG, ONSHORE_MIN_DEG, SPREAD_DEG, EDGE_SOFT_DEG } from '../lib/surf.js';
import { clockDay } from '../lib/localClock.js';
import { compass8, display, displayParts, toDisplay } from '../lib/units.js';
import { useUnits } from '../lib/unitsContext.jsx';

// COAST — one surf card per spot (src/lib/surfSpots.js), nearest first.
// The OFFICIAL NWS Surf Zone Forecast height beside a DERIVED breaking-height
// range (Komar–Gaughan on unshadowed offshore swell × the spot's exposure),
// the nearest live buoy (NDBC / CDIP, observation only), RRFS wind classified
// against the beach, and CO-OPS tides.

const M_TO_FT = 3.28084;
// Breaking range: whole units from 1 up (it is an estimate), one decimal below.
const brk = (ft, system) => {
  const v = toDisplay('waveHeight', ft / M_TO_FT, system);
  return v < 1 ? v.toFixed(1) : String(Math.round(v));
};
const brkRange = (b, system) => {
  const lo = brk(b.lowFt, system);
  const hi = brk(b.highFt, system);
  const u = displayParts('waveHeight', 1, system).unit;
  return lo === hi ? `~${hi} ${u}` : `${lo}–${hi} ${u}`;
};

const WIND_TIP =
  `Relative to the beach: offshore = wind from within ${OFFSHORE_MAX_DEG}° of straight off the land; ` +
  `onshore = within ${180 - ONSHORE_MIN_DEG}° of straight off the sea; cross in between; glassy under ${GLASSY_MPH} mph from any direction.`;

export default function Coast({ location, refreshKey, defaultOpen, sectionId = 'coast' }) {
  const { system } = useUnits();
  const [state, setState] = useState({ loading: true, error: null, data: null });

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    loadCoast()
      .then((data) => !cancelled && setState({ loading: false, error: null, data }))
      .catch((e) => !cancelled && setState({ loading: false, error: String(e.message || e), data: null }));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const cards = useMemo(
    () => sortByDistance(state.data?.cards ?? [], location.lat, location.lon, (c) => [c.spot.lat, c.spot.lon]),
    [state.data, location.lat, location.lon],
  );
  const summary = useMemo(() => coastSummary(state, cards, system), [state, cards, system]);
  const errs = state.data ? Object.entries(state.data.errors).filter(([, v]) => v) : [];

  return (
    <Section
      id={sectionId}
      title="Coast"
      kicker="surf · observed · models · derived"
      note="Official surf height from the NWS Surf Zone Forecast (LOX / SGX). Derived breaking height: Komar–Gaughan on unshadowed offshore swell (Open-Meteo Marine), × the spot's exposure (headlands, Channel Islands shadow, refraction) — applied once. Buoy = live observation, not an input. Wind from RRFS; tides from NOAA CO-OPS predictions."
      collapsible
      defaultOpen={defaultOpen}
      summary={summary}
    >
      {errs.length > 0 && (
        <div className="col-12">
          <p className="mtn-warn">⚠ Partly unavailable: {errs.map(([k, v]) => `${k} (${v})`).join(' · ')}</p>
        </div>
      )}
      {state.error && (
        <div className="col-12">
          <div className="state error">⚠ Coast unavailable: {state.error}</div>
        </div>
      )}
      {!state.data && !state.error && (
        <div className="col-12">
          <div className="state">
            <span className="spinner" /> Loading surf spots…
          </div>
        </div>
      )}
      {cards.map((c) => (
        <div className="col-4" key={c.spot.id}>
          <SpotCard c={c} system={system} now={state.data.now} />
        </div>
      ))}
    </Section>
  );
}

const wh = (m, system) => display('waveHeight', m, system);

function Swell({ label, s, system }) {
  if (!s || s.heightM == null) return null;
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{wh(s.heightM, system)}</td>
      <td>{s.periodS == null ? '—' : `${Math.round(s.periodS)} s`}</td>
      <td title={`${Math.round(s.dirFrom)}°`}>{compass8(s.dirFrom)}</td>
    </tr>
  );
}

function SpotCard({ c, system, now }) {
  const sp = c.spot;
  const off = c.utcOffsetSec;
  const b = c.breaking;
  const y = c.buoy;
  const w = c.wind;
  const wind = w ? displayParts('wind', w.wspd, system) : null;
  return (
    <section className="panel mtn-card surf-card" aria-label={sp.name}>
      <div className="panel-head mtn-head">
        <span className="panel-title">{sp.name}</span>
        <span className="mtn-region">{sp.site}</span>
        {c.distanceMi != null && <span className="panel-sub">{c.distanceMi < 10 ? c.distanceMi.toFixed(1) : Math.round(c.distanceMi)} mi</span>}
      </div>
      <div className="panel-body">
        <div className="surf-heights">
          <Official srf={c.srf} system={system} off={off} now={now} />
          <div className="surf-break" title={breakTip(b, sp)}>
            <span className="mtn-label">Breaking height</span>
            <strong className="mtn-big">{b?.lowFt == null ? '—' : b.flat ? 'flat' : brkRange(b, system)}</strong>
            <span className="chip chip-derived">derived</span>
          </div>
        </div>
        <table className="mtn-table surf-table">
          <caption>
            Offshore swell — unshadowed, {c.offshore ? `${c.offshore.name} (${c.offshore.cellLat.toFixed(2)}°, ${c.offshore.cellLon.toFixed(2)}°)` : 'Open-Meteo Marine'}
          </caption>
          <thead>
            <tr>
              <th />
              <th scope="col">height</th>
              <th scope="col">period</th>
              <th scope="col">from</th>
            </tr>
          </thead>
          <tbody>
            <Swell label="Primary" s={c.swell?.primary} system={system} />
            <Swell label="Secondary" s={c.swell?.secondary} system={system} />
          </tbody>
        </table>
        <div className="mtn-spark">
          <span className="mtn-label">Derived breaking height, next 72 h</span>
          <Sparkline values={c.breakSpark} label="Derived breaking height, next 72 hours" height={26} />
        </div>

        <div className="mtn-obs">
          <span className="mtn-label">Buoy</span>{' '}
          {y?.buoyId ? (
            <>
              <strong>{y.buoyId}</strong> {wh(y.wvhtM, system)} @ {y.dpdS != null ? `${y.dpdS} s` : y.apdS != null ? `${y.apdS} s avg` : '—'} {compass8(y.mwdDeg)}
              {y.wtmpC != null && <> · water {display('temperature', y.wtmpC, system)}</>} <span className="mtn-asof">as of {clockDay(y.t, off, now)}</span>
            </>
          ) : (
            <span className="mtn-dim">— no current buoy reading</span>
          )}
          {y?.skipped?.length > 0 && <div className="mtn-src">skipped {y.skipped.map((k) => `${k.buoyId}: ${k.reason}`).join(' · ')}</div>}
        </div>

        <div className="mtn-row mtn-gust" title={WIND_TIP}>
          {w && (
            <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
              <WindArrow cx={15} cy={15} dirFrom={w.wdir} len={10} color="var(--ink-0)" strokeWidth={1.8} />
            </svg>
          )}
          <span>
            <span className="mtn-label">Wind (RRFS)</span>{' '}
            <strong>{w ? `${compass8(w.wdir)} ${wind.text}` : '—'}</strong>
          </span>
          {w?.cls && <span className={`surf-wind surf-wind-${w.cls}`}>{w.cls}</span>}
        </div>

        <div className="mtn-row surf-tide">
          <span className="mtn-label">Tide</span>{' '}
          {c.tides?.high || c.tides?.low ? (
            <span>
              {[c.tides.high, c.tides.low]
                .filter(Boolean)
                .sort((p, q) => p.t - q.t)
                .map((e) => `${e.type === 'H' ? 'High' : 'Low'} ${clockDay(e.t, off, now, { short: true })} ${wh(e.m, system)}`)
                .join(' · ')}
            </span>
          ) : (
            <span className="mtn-dim">—</span>
          )}
          <Sparkline values={(c.tideSpark || []).map((p) => p.m)} nowIndex={0} label="Predicted tide, next 24 hours" height={24} />
          <span className="mtn-src">CO-OPS {sp.tideStation.id} {sp.tideStation.name}</span>
        </div>
        <p className="mtn-src surf-notes">{sp.shadowNotes}</p>
      </div>
    </section>
  );
}

// NWS official: the zone's first two periods, NWS's own period names. A number
// only when the parser recognised the text's start; otherwise the NWS words
// verbatim, and the product link always.
const ftRange = (lo, hi, system) => {
  const u = displayParts('waveHeight', 1, system).unit;
  const cv = (ft) => {
    const v = toDisplay('waveHeight', ft / M_TO_FT, system);
    return system === 'imperial' ? String(Math.round(v)) : v.toFixed(1);
  };
  return lo === hi ? `${cv(hi)} ${u}` : `${cv(lo)}–${cv(hi)} ${u}`;
};
function officialText(h, system) {
  if (!h) return null;
  if (h.hi === 0) return 'flat';
  let t = ftRange(h.lo, h.hi, system);
  if (h.trend) t += ` → ${ftRange(h.trend.lo, h.trend.hi, system)}`;
  return t;
}

function Official({ srf, system, off, now }) {
  if (!srf) return null;
  const link = srf.pageUrl && (
    <a className="mtn-src" href={srf.pageUrl} target="_blank" rel="noreferrer">
      NWS {srf.office} surf forecast ↗
    </a>
  );
  if (!srf.found) {
    return (
      <div className="surf-official">
        <span className="mtn-label">NWS surf</span>
        <span className="mtn-dim">{srf.error ? `unavailable (${srf.error})` : `zone ${srf.zone} not in the latest product`}</span>
        {link}
      </div>
    );
  }
  const [p0, p1] = srf.periods;
  return (
    <div className="surf-official" title={srf.periods.map((p) => `${p.name}: ${p.text ?? '—'}`).join('\n')}>
      <span className="mtn-label">{p0?.name ?? 'NWS surf'}</span>
      <strong className="mtn-big">{officialText(p0?.height, system) ?? <span className="surf-raw">{p0?.text ?? '—'}</span>}</strong>
      <span className="chip chip-official">NWS official</span>
      {p0?.height?.setsFt != null && <span className="mtn-src">sets to {ftRange(p0.height.setsFt, p0.height.setsFt, system)}</span>}
      {p1 && (
        <span className="mtn-src">
          {p1.name}: {officialText(p1.height, system) ?? p1.text ?? '—'}
        </span>
      )}
      <span className="mtn-src">
        {srf.zoneName} · issued {Number.isFinite(srf.issuedAt) ? clockDay(srf.issuedAt, off, now, { short: true }) : srf.issued} · {link}
      </span>
    </div>
  );
}

function breakTip(b, sp) {
  const head =
    `Derived: Komar–Gaughan Hb = 0.39·g^0.2·(T·H0²)^0.4 per offshore swell component, × exposure: land window ` +
    `${sp.swellWindow[0]}–${sp.swellWindow[1]}° (fading over ${EDGE_SOFT_DEG}° past each headland), island shadow (${sp.shadows.map((a) => `${a.by} ${a.from}–${a.to}°`).join(', ')}), ` +
    `√cos refraction falloff from the beach-facing ${sp.beachAzimuth}°, averaged over ±${SPREAD_DEG}° of swell spread. ` +
    'Range: mean wave (0.64·Hs) to significant wave.';
  if (!b?.parts?.length) return head;
  return `${head} Exposure now: ${b.parts.map((p) => `${compass8(p.dirFrom)} ${p.exposure.toFixed(2)}`).join(', ')}.`;
}

function coastSummary(state, cards, system) {
  if (state.error) return 'Unavailable';
  if (!state.data) return 'Loading…';
  const best = cards.filter((c) => c.breaking?.highFt != null).sort((a, b) => b.breaking.highFt - a.breaking.highFt)[0];
  const near = cards[0];
  const parts = [];
  if (near) parts.push(`Nearest ${near.spot.name}${near.breaking?.highFt != null ? ` ${brkRange(near.breaking, system)}` : ''}${near.wind?.cls ? `, ${near.wind.cls}` : ''}`);
  if (best && best !== near) parts.push(`biggest: ${best.spot.name} ${brkRange(best.breaking, system)}`);
  return parts.join(' · ');
}
