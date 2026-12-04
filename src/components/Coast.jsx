import { useEffect, useMemo, useState } from 'react';
import Section from './Section.jsx';
import Sparkline from './Sparkline.jsx';
import WindArrow from './WindArrow.jsx';
import { loadCoast } from '../api/coast.js';
import { sortByDistance } from '../lib/geo.js';
import {
  CALIB_MAX,
  CALIB_MIN,
  CALIB_RAW_MAX,
  CALIB_RAW_MIN,
  REGIME_DEG,
  UNRELIABLE_NOTE,
  GLASSY_MPH,
  MARINE_PEAK_MODEL,
  OFFSHORE_MAX_DEG,
  ONSHORE_MIN_DEG,
  SPREAD_DEG,
  EDGE_SOFT_DEG,
} from '../lib/surf.js';
import { clockDay } from '../lib/localClock.js';
import { officialPeak } from '../lib/srf.js';
import { compass8, display, displayParts, toDisplay } from '../lib/units.js';
import { useUnits } from '../lib/unitsContext.jsx';

// COAST — one surf card per spot (src/lib/surfSpots.js), nearest first.
// HEADLINE = the OFFICIAL NWS Surf Zone Forecast height for the periods it
// covers. The DERIVED model (Komar–Gaughan on unshadowed offshore swell, peak
// period, × the spot's exposure) gives only a trend + sparkline there, and a
// range CALIBRATED to NWS past the SRF horizon (surfOutlook, src/lib/surf.js).
// Where the model barely sees surf, the spot's exposure note replaces "flat".
// Plus the nearest live buoy (observation only), RRFS wind classified against
// the beach, and CO-OPS tides.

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
      note="Headline: NWS Surf Zone Forecast (LOX / SGX), official. Derived: Komar–Gaughan on unshadowed offshore swell (Open-Meteo Marine, DWD GWAM peak period), × the spot's exposure (headlands, Channel Islands shadow, refraction) — trend only while NWS has a number, calibrated to NWS beyond its horizon. Buoy = live observation, not an input. Wind from RRFS; tides from NOAA CO-OPS predictions."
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
      <td title={s.periodKind === 'peak' ? `peak period (${s.model}); mean ${s.meanPeriodS ?? '—'} s` : `mean period (${s.model}) — no peak period published`}>
        {s.periodS == null ? '—' : `${Math.round(s.periodS)} s ${s.periodKind === 'peak' ? 'pk' : 'mean'}`}
      </td>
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
          <Official srf={c.srf} current={c.outlook?.current} system={system} off={off} now={now} />
          <Derived c={c} system={system} />
        </div>
        <Beyond c={c} system={system} />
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
            <Swell label={c.swell?.primary?.model === MARINE_PEAK_MODEL ? 'Swell' : 'Primary'} s={c.swell?.primary} system={system} />
            <Swell label="Secondary" s={c.swell?.secondary} system={system} />
          </tbody>
        </table>
        <div className="mtn-spark">
          <span className="mtn-label">Derived breaking height, next 72 h (shape)</span>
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

// NWS official: the period covering now is the headline, later periods below
// it, NWS's own period names. A number only when the parser recognised the
// text's start; otherwise the NWS words verbatim, and the product link always.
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

const TREND_ARROW = { building: '↗', steady: '→', fading: '↘' };

// Derived half of the heights row. While NWS has a number: trend only (no ft).
// Without an official number: the derived range. Exposure note replaces "flat".
function Derived({ c, system }) {
  const b = c.breaking;
  const tip = breakTip(b, c.spot);
  if (c.exposureNote) {
    return (
      <div className="surf-break" title={tip}>
        <span className="mtn-label">Derived</span>
        <span className="surf-note">{c.exposureNote}</span>
        <span className="chip chip-derived">derived</span>
        {(c.trend === 'building' || c.trend === 'fading') && (
          <span className="mtn-src">
            {TREND_ARROW[c.trend]} {c.trend} next 24 h
          </span>
        )}
      </div>
    );
  }
  if (c.outlook) {
    return (
      <div className="surf-break" title={tip}>
        <span className="mtn-label">Derived trend</span>
        <strong className="mtn-big">
          {c.trend ? (
            <>
              <span aria-hidden="true">{TREND_ARROW[c.trend]}</span> {c.trend}
            </>
          ) : (
            '—'
          )}
        </strong>
        <span className="chip chip-derived">derived</span>
      </div>
    );
  }
  return (
    <div className="surf-break" title={tip}>
      <span className="mtn-label">Breaking height</span>
      <strong className="mtn-big">{b?.lowFt == null ? '—' : brkRange(b, system)}</strong>
      <span className="chip chip-derived">derived</span>
      {c.trend && TREND_ARROW[c.trend] && <span className="mtn-src">{TREND_ARROW[c.trend]} {c.trend}</span>}
    </div>
  );
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayName = (t, offSec) => WD[new Date(t + offSec * 1000).getUTCDay()];

// Past the SRF horizon, one entry per local day: the calibrated range, or —
// when the model is unreliable for this spot/swell (raw factor out of band, or
// the swell regime changed since the calibration period) — no number, only the
// day's trend arrow and UNRELIABLE_NOTE. Below the floor the exposure note on
// the card already stands in, so the row is omitted.
const BEYOND_WHY = {
  'out-of-range': (k) => `calibration withheld: raw factor ×${k.raw?.toFixed(2)} is outside ${CALIB_RAW_MIN}–${CALIB_RAW_MAX}`,
  regime: (k, d) => `calibration withheld: swell from ${Math.round(d.dirFrom ?? NaN)}° vs ${Math.round(k.dirFrom ?? NaN)}° in the NWS period (> ${REGIME_DEG}° apart)`,
  'no-overlap': () => 'no NWS period overlaps the model, so this is the raw derived range',
  'no-data': () => 'raw derived range (no calibration data)',
};
function Beyond({ c, system }) {
  const o = c.outlook;
  if (!o?.beyond?.length) return null;
  const k = o.calib;
  if (!k.ok && k.reason === 'below-floor') return null;
  const name = (d) => dayName(d.dayStart, c.utcOffsetSec);
  const anyCal = o.beyond.some((d) => d.calibrated);
  const unreliable = o.beyond.some((d) => d.lowFt == null);
  const calTip = k.ok
    ? `Calibrated: derived × ${k.factor.toFixed(2)}${k.clipped ? ` (raw ${k.raw.toFixed(2)}, clipped to ${CALIB_MIN}–${CALIB_MAX})` : ''} = NWS ${k.period.name} midpoint ${k.officialMidFt.toFixed(1)} ft (its peak range) ÷ derived midpoint ${k.derivedMidFt.toFixed(1)} ft (upper quartile of that period's hours). Each day: upper quartile of its hours.`
    : null;
  const tip = [calTip, ...o.beyond.filter((d) => d.reason).map((d) => `${name(d)}: ${BEYOND_WHY[d.reason]?.(k, d) ?? d.reason}`)].filter(Boolean).join('\n');
  return (
    <div className="mtn-row surf-beyond" title={tip}>
      <span className="mtn-label">Past NWS horizon</span>{' '}
      <strong>
        {o.beyond
          .map((d) =>
            d.lowFt != null
              ? `${name(d)} ${brkRange(d, system)}`
              : `${name(d)} ${d.trend ? `${TREND_ARROW[d.trend]} ${d.trend}` : '—'}`,
          )
          .join(' · ')}
      </strong>{' '}
      <span className="chip chip-derived">{anyCal ? 'derived, calibrated to NWS' : 'derived'}</span>
      {unreliable && <span className="surf-note">{UNRELIABLE_NOTE}</span>}
    </div>
  );
}

function Official({ srf, current, system, off, now }) {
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
  const p0 = current ?? srf.periods[0];
  const rest = srf.periods.filter((p) => p !== p0 && (!p.window || !p0?.window || p.window.start >= p0.window.start));
  const names = srf.names?.join(' + ') || srf.zoneName;
  return (
    <div className="surf-official" title={srf.periods.map((p) => `${p.name}: ${p.text ?? '—'}`).join('\n')}>
      <span className="mtn-label">{p0?.name ?? 'NWS surf'}</span>
      <strong className="mtn-big">{officialText(p0?.height, system) ?? <span className="surf-raw">{p0?.text ?? '—'}</span>}</strong>
      <span className="chip chip-official">NWS official</span>
      {srf.zoneWide && (
        <span className="mtn-src surf-zonewide" title={`One NWS number for all of: ${names}, not this break alone.`}>
          zone-wide · {names}
        </span>
      )}
      {p0?.height?.setsFt != null && <span className="mtn-src">sets to {ftRange(p0.height.setsFt, p0.height.setsFt, system)}</span>}
      {rest.map((p) => (
        <span className="mtn-src" key={p.name}>
          {p.name}: {officialText(p.height, system) ?? p.text ?? '—'}
        </span>
      ))}
      <span className="mtn-src">
        issued {Number.isFinite(srf.issuedAt) ? clockDay(srf.issuedAt, off, now, { short: true }) : srf.issued} · {link}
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
  // Official number where NWS has one (the headline), else the derived range.
  const headline = (c) => {
    const h = c.outlook?.current?.height;
    if (h) return { hi: officialPeak(h).hi, text: `${officialText(h, system)} NWS` };
    if (c.breaking?.highFt != null && !c.exposureNote) return { hi: c.breaking.highFt, text: `${brkRange(c.breaking, system)} derived` };
    return null;
  };
  const near = cards[0];
  const best = cards.map((c) => ({ c, h: headline(c) })).filter((x) => x.h).sort((a, b) => b.h.hi - a.h.hi)[0];
  const parts = [];
  if (near) {
    const h = headline(near);
    parts.push(`Nearest ${near.spot.name}${h ? ` ${h.text}` : ''}${near.trend && TREND_ARROW[near.trend] ? ` ${TREND_ARROW[near.trend]}` : ''}${near.wind?.cls ? `, ${near.wind.cls}` : ''}`);
  }
  if (best && best.c !== near) parts.push(`biggest: ${best.c.spot.name} ${best.h.text}`);
  return parts.join(' · ');
}
