import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useUnits } from '../lib/unitsContext.jsx';
import { compass8, display, displayParts, fToC, toDisplay } from '../lib/units.js';
import { precipFill, tempFill } from '../lib/palette.js';
import {
  DEWPOINT_COLOR,
  GUST_HATCH_MS,
  MODEL_STYLE,
  NWS_COLOR,
  arrowStride,
  crossingsInWindow,
  meteogramData,
  meteogramWindow,
  midnightsIn,
  niceTicks,
  placeRow,
  precipColor,
  shortPassName,
  skyIcon,
  spreadBand,
  spreadY,
  strideFor,
  textWidth,
} from '../lib/meteogram.js';
import { clock, clockDay, dayName, dayNameOfDate, localHour } from '../lib/localClock.js';
import { worstLevel } from '../lib/agreement.js';
import { dormantCheck } from '../lib/snowLevel.js';

// THE METEOGRAM — one shared time axis, six lanes, every model.
//
//   1 SKY      the old ConditionStrip (signature element) as per-hour cells:
//              precipitation in the radar ramp over a temperature tint, hatched
//              where gusts run high, with a weather icon on top
//   2 TEMP     one line per model (toggle chips), dew point, NWS official, and
//              a translucent band = min/max of the VISIBLE models
//   3 PRECIP   best-hour rate bars coloured by type and intensity + NWS PoP
//   4 WIND     arrows every 3 h (pointing where the wind BLOWS, labelled with
//              where it comes FROM) above a gust line
//   5 SNOW     the merged snow level (official; derived dashed only where NWS
//              has no value), pass + location reference lines, crossings
//   6 CAPE     J/kg with 100/200 gridlines
//
// Layout rule: lane titles and every callout live in a title row ABOVE their
// lane's plot, axis ticks in the left column, reference labels in the right
// gutter — so no label can sit on a line, a bar, or another label (callouts
// in a row are de-overlapped by placeRow; gutter labels by spreadY).
//
// No layout shift: the SVG's height depends only on which lanes are shown,
// never on the data values or the width, and the skeleton is the same height.

const H = 3600_000;
// A literal, not var(--font-data): SVG presentation attributes do not resolve
// custom properties. Same stack as --font-data.
const FONT = '"IBM Plex Mono", ui-monospace, "Cascadia Mono", Consolas, monospace';
const ROW = 16; // lane title row
const HALO = { stroke: '#151C25', strokeWidth: 3, strokeLinejoin: 'round', paintOrder: 'stroke' };
const GAP = 10;

const LANES = {
  top: 14,
  sky: 24,
  temp: ROW + 104,
  precip: ROW + 64 + 13,
  wind: ROW + 30 + 56 + 13,
  snow: ROW + 128,
  snowDormant: ROW + 18,
  cape: ROW + 48,
  axis: 30,
};

export function meteogramHeight(dormant) {
  const lanes = ['top', 'sky', 'temp', 'precip', 'wind', dormant ? 'snowDormant' : 'snow', 'cape', 'axis'];
  return lanes.reduce((a, k) => a + LANES[k], 0) + GAP * (lanes.length - 2);
}

function usePrefersReducedMotion() {
  const [r, setR] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!m) return undefined;
    const f = () => setR(m.matches);
    m.addEventListener?.('change', f);
    return () => m.removeEventListener?.('change', f);
  }, []);
  return r;
}

/** Path through points, breaking at nulls. pts: [[x, y|null]] */
function linePath(pts) {
  let d = '';
  let pen = false;
  for (const [x, y] of pts) {
    if (y == null || !Number.isFinite(y)) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  }
  return d;
}

export default function Meteogram({ layer, nwsHourly, day = null, onClearDay, sectionId }) {
  const { system } = useUnits();
  const uid = useId().replace(/:/g, '');
  const wrapRef = useRef(null);
  const [W, setW] = useState(1000);
  const [hidden, setHidden] = useState(() => new Set());
  const [hover, setHover] = useState(null);
  const reduced = usePrefersReducedMotion();

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    setW(Math.max(300, Math.round(el.getBoundingClientRect().width)));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const suite = layer?.suite?.ok ? layer.suite.value : null;
  const now = layer?.now ?? Date.now();

  const model = useMemo(() => {
    if (!suite) return null;
    const off = suite.utcOffsetSec ?? 0;
    const window = meteogramWindow({ now, day, off });
    const nwsRows = (nwsHourly || [])
      .map((p) => ({
        t: Date.parse(p.startTime),
        T: p.temperatureUnit === 'C' ? p.temperature : fToC(p.temperature),
        pop: p.probabilityOfPrecipitation?.value ?? null,
      }))
      .filter((p) => Number.isFinite(p.t));
    const d = meteogramData({
      suite,
      nowcast: layer.nowcast?.ok ? layer.nowcast.value : null,
      snowSeries: layer.snowLevel?.series?.ok ? layer.snowLevel.series.value : [],
      nwsHourly: nwsRows,
      window,
      now,
    });
    return { off, window, d };
  }, [suite, layer, nwsHourly, day, now]);

  // Dormant is judged over THIS window (next 48 h, or the clicked day), on the
  // ungated snow-level series: min snow level > here + 3,000 ft. No precip test.
  const dormantInfo = useMemo(() => {
    const locFtD = layer?.forecastPoint?.locationFt ?? (suite?.elevationM != null ? suite.elevationM * 3.28084 : null);
    if (!model || !layer?.snowLevel?.ungated?.ok) return layer?.dormant ?? null;
    return dormantCheck({ snowLevels: layer.snowLevel.ungated.value, locationFt: locFtD, t0: model.window.t0, t1: model.window.t1 });
  }, [model, layer, suite]);
  const dormant = !!dormantInfo?.dormant;
  const height = meteogramHeight(dormant);

  // ---- Header chips -------------------------------------------------------
  const windowLabel = day ? `${dayNameOfDate(day)} ${Number(day.slice(8, 10))} · 24 h` : 'Next 48 h';
  const runChip = model
    ? model.d.chosenModels
        .map((m) => (layer.chips || []).find((c) => c.model === m))
        .filter(Boolean)
    : [];
  const agreementBadge = useMemo(() => {
    if (!model || !layer?.agreement?.ok) return null;
    const dates = new Set(model.d.rows.map((r) => new Date(r.t + model.off * 1000).toISOString().slice(0, 10)));
    const lv = layer.agreement.value.days.filter((x) => dates.has(x.date) && x.level).map((x) => x.level);
    return lv.length ? worstLevel(...lv) : null;
  }, [model, layer]);

  const visible = model ? model.d.models.filter((m) => !hidden.has(m)) : [];
  const toggle = (m) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(m)) n.delete(m);
      else n.add(m);
      return n;
    });

  return (
    <section className="panel panel-official meteogram" id={sectionId} aria-label="Meteogram">
      <div className="panel-head mg-head">
        <span className="panel-title">Meteogram</span>
        <span className="mg-chip mg-chip-window">{windowLabel}</span>
        {model && (
          <span className="mg-chip" title="Model supplying each hour (freshest run first) and its NATIVE output step — not the interpolated 1 h">
            {model.d.chosenModels.join('→') || '—'} · {model.d.stepLabel || '—'} native
          </span>
        )}
        {runChip.map((c) => (
          <span key={c.id} className={`mg-chip run-${c.status}`} title={`${c.model} run initialised ${c.initUTC ?? '—'} (${c.status})`}>
            {c.model} {c.initUTC ? `${c.initUTC.slice(11, 13)}Z` : '—'}
          </span>
        ))}
        {agreementBadge && (
          <span className={`mg-chip agree-${agreementBadge}`} title="Ensemble agreement (GEFS + AIGEFS) for the days shown — derived">
            Agreement: {agreementBadge === 'med' ? 'MED' : agreementBadge.toUpperCase()}
          </span>
        )}
        {day && (
          <button type="button" className="mg-back" onClick={onClearDay}>
            ← Next 48 h
          </button>
        )}
      </div>
      <div className="panel-body">
        <div className="mg-models" role="group" aria-label="Models shown on the temperature lane">
          {(model?.d.models || ['RRFS', 'HRRR', 'NBM', 'AIGFS', 'GFS']).map((m) => (
            <button
              key={m}
              type="button"
              className="mg-model"
              aria-pressed={!hidden.has(m)}
              style={{ '--mc': MODEL_STYLE[m]?.color }}
              onClick={() => toggle(m)}
            >
              {m}
            </button>
          ))}
        </div>
        <div ref={wrapRef} className="mg-wrap" style={{ height }} onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}>
          {!model ? (
            <div className="state" style={{ height }}>
              {layer?.suite && !layer.suite.ok ? (
                <span className="error">⚠ Model suite unavailable: {layer.suite.error}</span>
              ) : (
                <>
                  <span className="spinner" /> Loading model data…
                </>
              )}
            </div>
          ) : (
            <Chart
              W={W}
              height={height}
              uid={uid}
              model={model}
              visible={visible}
              layer={layer}
              now={now}
              system={system}
              dormant={dormant}
              dormantInfo={dormantInfo}
              reduced={reduced}
              hover={hover}
              setHover={setHover}
            />
          )}
        </div>
        <p className="mg-caption">
          ⓘ <strong>CAPE</strong> (energy available to rising air): under 100 J/kg weak · 100–1,000 thunder possible · over 1,000
          strong. <strong>Snow level</strong> = official NWS where published; dashed = derived from the RRFS wet-bulb-zero height,
          shown only where NWS has no value and precipitation falls within ±3 h. Wind arrows point where the wind blows; the
          label is where it comes from. Hover or tap any hour for every model’s values.
        </p>
      </div>
    </section>
  );
}

function Chart({ W, height, uid, model, visible, layer, now, system, dormant, dormantInfo, reduced, hover, setHover }) {
  const { off, window: win, d } = model;
  const narrow = W < 640;
  const L = narrow ? 38 : 64;
  const R = narrow ? 70 : 104;
  const PW = W - L - R;
  const pxH = PW / win.hours;
  const x = (t) => L + ((t - win.t0) / H) * pxH;
  const xc = (t) => x(t) + pxH / 2; // centre of the hour
  const fs = narrow ? 9 : 10;
  const conv = (q, v) => toDisplay(q, v, system);

  // Vertical stack.
  let y = 0;
  const lane = (k) => {
    const top = y;
    y += LANES[k] + (k === 'top' ? 0 : GAP);
    return top;
  };
  const yTop = lane('top');
  const ySky = lane('sky');
  const yTemp = lane('temp');
  const yPrecip = lane('precip');
  const yWind = lane('wind');
  const ySnow = lane(dormant ? 'snowDormant' : 'snow');
  const yCape = lane('cape');
  const yAxis = y - GAP;
  const plotBottom = yAxis;

  const rows = d.rows;
  const hourStride = strideFor(pxH, 40);
  const iconStride = win.hours <= 24 ? strideFor(pxH, 16, [1, 2, 3]) : strideFor(pxH, 18, [1, 2, 3, 6]);
  const midnights = midnightsIn(win.t0, win.t1, off);
  const when = (t) => clockDay(t, off, now, { short: true });

  // ---- Title row helper: title at left, callouts de-overlapped to its right.
  const titleRow = (top, title, sub, callouts) => {
    const titleW = textWidth(title, fs) + (sub ? textWidth(` ${sub}`, fs - 1) : 0);
    const placed = placeRow(callouts.map((c) => ({ ...c, fontPx: fs })), { xmin: Math.max(L, titleW + 12), xmax: W - 4 });
    return (
      <g>
        <text x={0} y={top + 11} fontFamily={FONT} {...HALO} fontSize={fs} fontWeight="700" fill="#A3B3C4">
          {title}
          {sub && (
            <tspan fontWeight="400" fontSize={fs - 1} fill="#6F8399">
              {' '}
              {sub}
            </tspan>
          )}
        </text>
        {placed.map((p) => (
          <text key={p.text} x={p.x} y={top + 11} fontFamily={FONT} {...HALO} fontSize={fs} fontWeight="600" fill={p.color}>
            {p.text}
          </text>
        ))}
      </g>
    );
  };

  const yTicks = (top, h, lo, hi, ticks, fmtTick) =>
    ticks.map((v) => {
      const yy = top + h - ((v - lo) / (hi - lo)) * h;
      return (
        <g key={v}>
          <line x1={L} x2={W - R} y1={yy} y2={yy} stroke="#1E2C3D" />
          {yy - top >= 5 && (
            <text x={L - 5} y={yy + 3} textAnchor="end" fontFamily={FONT} {...HALO} fontSize={fs - 1} fill="#6F8399">
              {fmtTick(v)}
            </text>
          )}
        </g>
      );
    });

  // ======================= 1. SKY =======================
  const sky = rows.map((r) => {
    const p = r.best?.h;
    const mmH = p?.precip ?? 0;
    return { t: r.t, temp: tempFill(p?.T ?? null), precip: mmH > 0.05 ? precipFill(mmH) : null, windy: (p?.gust ?? 0) >= GUST_HATCH_MS, icon: skyIcon(p?.wcode, localHour(r.t, off)) };
  });

  // ======================= 2. TEMP =======================
  const tH = LANES.temp - ROW;
  const tTop = yTemp + ROW;
  const tVals = [];
  for (const r of rows) {
    for (const m of visible) if (r.byModel[m]?.T != null) tVals.push(conv('temperature', r.byModel[m].T));
    if (r.best?.h.Td != null) tVals.push(conv('temperature', r.best.h.Td));
    if (r.nws?.T != null) tVals.push(conv('temperature', r.nws.T));
  }
  const tTicks = tVals.length ? niceTicks(Math.min(...tVals) - 2, Math.max(...tVals) + 2, 3) : [0, 10];
  const tLo = Math.min(tTicks[0], tVals.length ? Math.min(...tVals) - 1 : 0);
  const tHi = Math.max(tTicks.at(-1), tVals.length ? Math.max(...tVals) + 1 : 10);
  const ty = (c) => (c == null ? null : tTop + tH - ((conv('temperature', c) - tLo) / (tHi - tLo)) * tH);
  const band = spreadBand(rows, visible);
  const bandPath = (() => {
    const segs = [];
    let cur = [];
    band.forEach((b, i) => {
      if (b) cur.push([xc(rows[i].t), ty(b.max), ty(b.min)]);
      else if (cur.length) segs.push(cur), (cur = []);
    });
    if (cur.length) segs.push(cur);
    return segs
      .filter((s) => s.length > 1)
      .map((s) => `M${s.map(([xx, a]) => `${xx.toFixed(1)} ${a.toFixed(1)}`).join('L')}L${[...s].reverse().map(([xx, , b]) => `${xx.toFixed(1)} ${b.toFixed(1)}`).join('L')}Z`)
      .join('');
  })();
  // Callouts: high and low of the visible-model mean, quoting the model range at that hour.
  const meanAt = rows.map((r) => {
    const vs = visible.map((m) => r.byModel[m]?.T).filter((v) => v != null);
    return vs.length ? { t: r.t, mean: vs.reduce((a, b) => a + b, 0) / vs.length, lo: Math.min(...vs), hi: Math.max(...vs) } : null;
  });
  const tempText = (v) => displayParts('temperature', v, system).num + '°';
  const extreme = (pick) => {
    const pts = meanAt.filter(Boolean);
    if (!pts.length) return null;
    const p = pts.reduce((m, q) => (pick(q.mean, m.mean) ? q : m), pts[0]);
    const rng = tempText(p.lo) === tempText(p.hi) ? tempText(p.lo) : `${tempText(p.lo).slice(0, -1)}–${tempText(p.hi)}`;
    return { t: p.t, rng };
  };
  const tLow = extreme((a, b) => a < b);
  const tHigh = extreme((a, b) => a > b);

  // ======================= 3. PRECIP =======================
  const pH = LANES.precip - ROW - 13;
  const pTop = yPrecip + ROW;
  const pVals = rows.map((r) => r.best?.h.precip ?? 0);
  const peakIdx = pVals.reduce((m, v, i) => (v > pVals[m] ? i : m), 0);
  const peakMm = pVals[peakIdx] ?? 0;
  const pMaxDisp = Math.max(conv('precipRate', peakMm) * 1.15, conv('precipRate', 2.54));
  const pTicks = niceTicks(0, pMaxDisp, 2).filter((v) => v > 0);
  const pHi = Math.max(pMaxDisp, pTicks.at(-1) ?? pMaxDisp);
  const py = (mm) => pTop + pH - (conv('precipRate', mm) / pHi) * pH;
  const popStride = strideFor(pxH, narrow ? 30 : 34, [1, 2, 3, 6, 12]);

  // ======================= 4. WIND =======================
  const wArrowTop = yWind + ROW;
  const gTop = wArrowTop + 30;
  const gH = 56;
  const gustMs = rows.map((r) => r.best?.h.gust ?? null);
  const gPeakIdx = gustMs.reduce((m, v, i) => (v != null && (gustMs[m] == null || v > gustMs[m]) ? i : m), 0);
  const gPeak = gustMs[gPeakIdx];
  const gTicks = system === 'metric' ? [10, 20, 30] : [25, 50, 75];
  const gHi = Math.max(gTicks.at(-1), gPeak != null ? conv('windSurface', gPeak) * 1.1 : 0);
  const gy = (ms) => (ms == null ? null : gTop + gH - (conv('windSurface', ms) / gHi) * gH);
  const aStride = arrowStride(pxH);
  const arrows = rows.filter((r) => Math.round((r.t - win.t0) / H) % aStride === 0 && r.best?.h.wdir != null);

  // ======================= 5. SNOW LEVEL =======================
  const sTop = ySnow + ROW;
  const sH = LANES.snow - ROW;
  const passes = layer.passes || [];
  const locFt = layer.forecastPoint?.locationFt ?? (layer.suite?.value?.elevationM != null ? layer.suite.value.elevationM * 3.28084 : null);
  const snowPts = rows.map((r) => r.snow).filter((p) => p && p.ft != null);
  const refs = [
    ...(locFt != null ? [{ id: 'here', label: 'Here', elevationFt: locFt, color: '#9BDDFF', dash: '2 3' }] : []),
    ...passes.map((p) => ({ id: p.id, label: shortPassName(p.displayName), name: p.displayName, elevationFt: p.elevationFt, color: '#FF8A8A', dash: '4 3' })),
  ];
  const sVals = [...snowPts.map((p) => p.ft), ...refs.map((r) => r.elevationFt)];
  // Ticks are chosen in the DISPLAY unit (round metres in metric), then mapped
  // back to feet for positioning.
  const ftToU = (ft) => (system === 'metric' ? ft / 3.28084 : ft);
  const uToFt = (u) => (system === 'metric' ? u * 3.28084 : u);
  const sTicksRaw = (sVals.length ? niceTicks(ftToU(Math.min(...sVals) - 300), ftToU(Math.max(...sVals) + 300), 3) : [0, ftToU(1000)]).map(uToFt);
  const sLo = Math.min(sTicksRaw[0], ...sVals.map((v) => v - 300));
  const sHi = Math.max(sTicksRaw.at(-1), ...sVals.map((v) => v + 300));
  const sy = (ft) => sTop + sH - ((ft - sLo) / (sHi - sLo)) * sH;
  const crossings = crossingsInWindow(rows.map((r) => r.snow), refs.filter((r) => r.id !== 'here').map((r) => ({ ...r, name: r.label })), win);
  const snowMin = snowPts.length ? snowPts.reduce((m, p) => (p.ft < m.ft ? p : m), snowPts[0]) : null;
  const snowMax = snowPts.length ? snowPts.reduce((m, p) => (p.ft > m.ft ? p : m), snowPts[0]) : null;
  const elevText = (ft) => display('elevation', ft / 3.28084, system);
  const heightText = (ft) => display('height', ft / 3.28084, system);
  const refLabels = spreadY(
    refs.map((r) => ({ ...r, y: sy(r.elevationFt), h: fs + 2 })),
    { min: sTop, max: sTop + sH },
  );
  const snowSegs = (() => {
    // official solid, derived dashed — consecutive same-source runs.
    const segs = [];
    let cur = null;
    rows.forEach((r) => {
      const p = r.snow;
      if (!p || p.ft == null) {
        cur = null;
        return;
      }
      if (!cur || cur.source !== p.source) {
        const prev = cur?.pts.at(-1);
        cur = { source: p.source, pts: prev ? [prev] : [] };
        segs.push(cur);
      }
      cur.pts.push([xc(r.t), sy(p.ft)]);
    });
    return segs;
  })();
  const snowLinePts = rows.map((r) => [xc(r.t), r.snow?.ft != null ? sy(r.snow.ft) : null]);

  // ======================= 6. CAPE =======================
  const cTop = yCape + ROW;
  const cH = LANES.cape - ROW;
  const capeVals = rows.map((r) => r.best?.h.cape ?? null);
  const cPeakIdx = capeVals.reduce((m, v, i) => (v != null && (capeVals[m] == null || v > capeVals[m]) ? i : m), 0);
  const cPeak = capeVals[cPeakIdx] ?? 0;
  const cHi = Math.max(250, cPeak * 1.15);
  const cTicks = [100, 200, ...(cHi > 1000 ? [1000] : [])];
  const cy = (v) => cTop + cH - (v / cHi) * cH;
  const capeWord = cPeak < 100 ? 'weak' : cPeak < 1000 ? 'thunder possible' : 'strong';
  const capeTitle =
    'CAPE (Convective Available Potential Energy): buoyant energy for a rising air parcel. Under 100 J/kg weak; 100–1,000 thunder possible; over 1,000 strong.';

  // ---- Hover --------------------------------------------------------------
  const svgRef = useRef(null);
  const onMove = (e) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    if (px < L || px > W - R) return;
    setHover(Math.max(0, Math.min(rows.length - 1, Math.floor((px - L) / pxH))));
  };
  const hr = hover != null ? rows[hover] : null;

  const nowX = now >= win.t0 && now < win.t1 ? x(now) : null;
  const ncX0 = d.nowcastEnd != null ? Math.max(L, x(d.nowcastStart)) : null;
  const ncX1 = d.nowcastEnd != null ? Math.min(W - R, x(d.nowcastEnd)) : null;
  const glow = reduced ? undefined : `url(#glow-${uid})`;

  return (
    <>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${height}`}
        width={W}
        height={height}
        className="mg-svg"
        role="img"
        aria-label={`Meteogram, ${clockDay(win.t0, off, now)} to ${clockDay(win.t1, off, now)}: temperature by model with spread band, precipitation rate by type, wind, snow level, CAPE.`}
        onPointerMove={onMove}
        onPointerDown={onMove}
      >
        <defs>
          <filter id={`glow-${uid}`} x="-5%" y="-50%" width="110%" height="200%">
            <feGaussianBlur stdDeviation="2.2" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <pattern id={`hatch-${uid}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" stroke="rgba(255,255,255,.55)" strokeWidth="1.4" />
          </pattern>
          <clipPath id={`plot-${uid}`}>
            <rect x={L} y={0} width={PW} height={height} />
          </clipPath>
        </defs>

        {/* Nowcast window: the 15-min products' ACTUAL reach. */}
        {ncX0 != null && ncX1 > ncX0 && (
          <g>
            <rect x={ncX0} y={yTop + 12} width={ncX1 - ncX0} height={plotBottom - yTop - 12} fill="#5CC8FF" opacity="0.05" />
            <text x={ncX0 + 4} y={yTop + 10} fontFamily={FONT} {...HALO} fontSize={fs - 1} fill="#5CC8FF">
              {textWidth(`15-min nowcast · to ${when(d.nowcastEnd)}`, fs - 1) < ncX1 - ncX0 ? `15-min nowcast · to ${when(d.nowcastEnd)}` : '15-min'}
            </text>
          </g>
        )}

        {/* Day boundaries + hour grid through every lane. */}
        <g>
          {rows.map((r, i) =>
            i % hourStride === 0 ? <line key={r.t} x1={x(r.t)} x2={x(r.t)} y1={ySky} y2={plotBottom} stroke="#141F2E" /> : null,
          )}
          {midnights.map((m) => (
            <line key={m} x1={x(m)} x2={x(m)} y1={ySky} y2={plotBottom + 14} stroke="#2A3B52" />
          ))}
        </g>

        {/* ---------- 1. SKY ---------- */}
        <text x={0} y={ySky + 15} fontFamily={FONT} {...HALO} fontSize={fs} fontWeight="700" fill="#A3B3C4">
          SKY
        </text>
        <g>
          {sky.map((c) => (
            <g key={c.t}>
              <rect x={x(c.t)} y={ySky} width={pxH + 0.5} height={LANES.sky} fill={c.temp || '#1A2533'} opacity="0.55" />
              {c.precip && <rect x={x(c.t)} y={ySky} width={pxH + 0.5} height={LANES.sky} fill={c.precip} opacity="0.85" />}
              {c.windy && <rect x={x(c.t)} y={ySky} width={pxH + 0.5} height={LANES.sky} fill={`url(#hatch-${uid})`} />}
            </g>
          ))}
          {sky.map((c, i) =>
            i % iconStride === 0 && c.icon ? (
              <text key={`i${c.t}`} x={xc(c.t)} y={ySky + 17} textAnchor="middle" fontSize={narrow ? 11 : 13}>
                {c.icon}
              </text>
            ) : null,
          )}
        </g>

        {/* ---------- 2. TEMP ---------- */}
        {titleRow(yTemp, `TEMP ${displayParts('temperature', 0, system).unit}`, narrow ? '' : 'band = model spread · green = dew pt · dotted = NWS', [
          ...(tLow ? [{ x: xc(tLow.t), text: `low ${tLow.rng} ${when(tLow.t)}`, color: '#9BDDFF', priority: 2 }] : []),
          ...(tHigh ? [{ x: xc(tHigh.t), text: `high ${tHigh.rng} ${when(tHigh.t)}`, color: '#FFC870', priority: 1 }] : []),
        ])}
        {yTicks(tTop, tH, tLo, tHi, tTicks, (v) => `${Math.round(v)}°`)}
        <g clipPath={`url(#plot-${uid})`}>
          {bandPath && <path d={bandPath} fill="rgba(183,156,255,.20)" />}
          <path d={linePath(rows.map((r) => [xc(r.t), ty(r.best?.h.Td ?? null)]))} fill="none" stroke={DEWPOINT_COLOR} strokeWidth="1.5" />
          <path d={linePath(rows.map((r) => [xc(r.t), ty(r.nws?.T ?? null)]))} fill="none" stroke={NWS_COLOR} strokeWidth="1.2" strokeDasharray="1 3" opacity="0.8" />
          {[...visible].reverse().map((m) => {
            const s = MODEL_STYLE[m] || {};
            return (
              <path
                key={m}
                d={linePath(rows.map((r) => [xc(r.t), ty(r.byModel[m]?.T ?? null)]))}
                fill="none"
                stroke={s.color}
                strokeWidth={s.width}
                strokeDasharray={s.dash}
                filter={s.glow ? glow : undefined}
              />
            );
          })}
        </g>

        {/* ---------- 3. PRECIP ---------- */}
        {titleRow(
          yPrecip,
          `PRECIP ${displayParts('precipRate', 0, system).unit}`,
          narrow ? '' : 'rain green→yellow · snow blue→violet · mix pink',
          peakMm >= 0.05
            ? [{ x: xc(rows[peakIdx].t), text: `peak ${displayParts('precipRate', peakMm, system).text} ${rows[peakIdx].phase} · ${when(rows[peakIdx].t)}`, color: precipColor(rows[peakIdx].phase, peakMm), priority: 2 }]
            : [{ x: L + PW / 2, text: 'dry in every chosen hour', color: '#6F8399', priority: 1 }],
        )}
        {yTicks(pTop, pH, 0, pHi, pTicks, (v) => (system === 'metric' ? v.toFixed(1) : v.toFixed(2)))}
        <line x1={L} x2={W - R} y1={pTop + pH} y2={pTop + pH} stroke="#243244" />
        <g>
          {rows.map((r) => {
            const mm = r.best?.h.precip ?? 0;
            if (mm < 0.05) return null;
            const top = py(mm);
            return <rect key={r.t} x={x(r.t) + pxH * 0.12} y={top} width={Math.max(1, pxH * 0.76)} height={pTop + pH - top} rx={Math.min(2, pxH / 4)} fill={precipColor(r.phase === 'none' ? 'rain' : r.phase, mm)} />;
          })}
        </g>
        <text x={L - 5} y={pTop + pH + 11} textAnchor="end" fontFamily={FONT} {...HALO} fontSize={fs - 1} fill="#6F8399">
          PoP
        </text>
        {rows.map((r, i) =>
          i % popStride === 0 && r.nws?.pop != null && xc(r.t) - textWidth(`${r.nws.pop}%`, fs - 1) / 2 >= L + 2 ? (
            <text key={`pop${r.t}`} x={xc(r.t)} y={pTop + pH + 11} textAnchor="middle" fontFamily={FONT} {...HALO} fontSize={fs - 1} fill="#8FB4D4">
              {r.nws.pop}%
            </text>
          ) : null,
        )}

        {/* ---------- 4. WIND ---------- */}
        {titleRow(
          yWind,
          `WIND ${displayParts('windSurface', 0, system).unit}`,
          narrow ? '' : 'arrows = mean wind · line = gusts',
          gPeak != null
            ? [{ x: xc(rows[gPeakIdx].t), text: `gusts ${displayParts('windSurface', gPeak, system).text} ${compass8(rows[gPeakIdx].best?.h.wdir)} · ${when(rows[gPeakIdx].t)}`, color: '#FFC870', priority: 2 }]
            : [],
        )}
        {arrows.map((r) => {
          const dir = r.best.h.wdir;
          const to = ((dir + 180) % 360) * (Math.PI / 180); // the way it BLOWS
          const cx = xc(r.t);
          const cy0 = wArrowTop + 8;
          const len = 7;
          const dx = Math.sin(to) * len;
          const dy = -Math.cos(to) * len;
          const spd = displayParts('windSurface', r.best.h.wspd, system).num;
          return (
            <g key={`a${r.t}`}>
              <line x1={cx - dx} y1={cy0 - dy} x2={cx + dx} y2={cy0 + dy} stroke="#C9D6E3" strokeWidth="1.5" />
              <path
                d={`M${cx + dx} ${cy0 + dy} L${cx + dx - Math.sin(to - 0.5) * 5} ${cy0 + dy + Math.cos(to - 0.5) * 5} M${cx + dx} ${cy0 + dy} L${cx + dx - Math.sin(to + 0.5) * 5} ${cy0 + dy + Math.cos(to + 0.5) * 5}`}
                stroke="#C9D6E3"
                strokeWidth="1.5"
                fill="none"
              />
              <text x={cx} y={wArrowTop + 27} textAnchor="middle" fontFamily={FONT} {...HALO} fontSize={fs - 1} fill="#C9D6E3">
                {compass8(dir)} {spd}
              </text>
            </g>
          );
        })}
        {yTicks(gTop, gH, 0, gHi, gTicks, (v) => String(v))}
        <path d={linePath(rows.map((r, i) => [xc(r.t), gy(gustMs[i])]))} fill="none" stroke="#FFB547" strokeWidth="2" filter={glow} clipPath={`url(#plot-${uid})`} />
        <text x={L} y={gTop + gH + 11} fontFamily={FONT} {...HALO} fontSize={fs - 1} fill="#8FB4D4">
          Direction = where the wind comes from
        </text>

        {/* ---------- 5. SNOW LEVEL ---------- */}
        {dormant ? (
          <g>
            <text x={0} y={ySnow + 11} fontFamily={FONT} {...HALO} fontSize={fs} fontWeight="700" fill="#A3B3C4">
              SNOW LEVEL
            </text>
            <text x={0} y={ySnow + ROW + 12} fontFamily={FONT} {...HALO} fontSize={fs} fill="#8FB4D4">
              <title>{dormantText(dormantInfo, locFt, system)}</title>
              {fitText(dormantText(dormantInfo, locFt, system), W, fs)}
            </text>
          </g>
        ) : (
          <g>
            {titleRow(
              ySnow,
              `SNOW LEVEL ${displayParts('height', 0, system).unit}`,
              narrow ? '' : `${layer.snowLevelSource === 'derived' ? 'derived (no NWS value)' : 'official NWS · dashed = derived'} · snow above the line, rain below`,
              [
                ...crossings.map((c, i) => ({ x: xc(c.t), text: `snow reaches ${c.label} ~${when(c.t)}`, color: '#FF8A8A', priority: 10 - i })),
                ...(snowMin ? [{ x: xc(snowMin.t), text: `low ${heightText(snowMin.ft)} ${when(snowMin.t)}`, color: '#E3A8FF', priority: 1 }] : []),
                ...(snowMax ? [{ x: xc(snowMax.t), text: `high ${heightText(snowMax.ft)} ${when(snowMax.t)}`, color: '#C9D6E3', priority: 0 }] : []),
              ],
            )}
            {snowPts.length ? (
              <g clipPath={`url(#plot-${uid})`}>
                <path d={areaPath(snowLinePts, sTop)} fill="#C7B8FF" opacity="0.10" />
                <path d={areaPath(snowLinePts, sTop + sH)} fill="#2BB673" opacity="0.07" />
              </g>
            ) : (
              <text x={L + 4} y={sTop + sH / 2} fontFamily={FONT} {...HALO} fontSize={fs} fill="#6F8399">
                No snow level for these hours ({rows.find((r) => r.snow?.reason)?.snow.reason ?? 'unavailable'}).
              </text>
            )}
            {yTicks(sTop, sH, sLo, sHi, sTicksRaw, (v) => Math.round(ftToU(v)).toLocaleString('en-US'))}
            {refs.map((r) => (
              <line key={r.id} x1={L} x2={W - R} y1={sy(r.elevationFt)} y2={sy(r.elevationFt)} stroke={r.color} strokeDasharray={r.dash} opacity="0.75" />
            ))}
            {refLabels.map((r) => (
              <g key={`lbl-${r.id}`}>
                {Math.abs(r.y - r.y0) > 1 && <line x1={W - R} y1={r.y0} x2={W - R + 5} y2={r.y} stroke={r.color} opacity="0.6" />}
                <text x={W - R + 7} y={r.y + 3} fontFamily={FONT} {...HALO} fontSize={fs - 1} fontWeight="600" fill={r.color}>
                  <title>{`${r.name ?? 'This location'} — ${elevText(r.elevationFt)}`}</title>
                  {r.label} {Math.round(system === 'metric' ? r.elevationFt / 3.28084 : r.elevationFt).toLocaleString('en-US')}
                </text>
              </g>
            ))}
            <g clipPath={`url(#plot-${uid})`}>
              {snowSegs.map((s, i) => (
                <path
                  key={i}
                  d={linePath(s.pts)}
                  fill="none"
                  stroke="#E3D9FF"
                  strokeWidth="2.4"
                  strokeDasharray={s.source === 'derived' ? '5 4' : undefined}
                  filter={s.source === 'official' ? glow : undefined}
                />
              ))}
              {crossings.map((c) => (
                <circle key={`c${c.id}`} cx={xc(c.t)} cy={sy(c.elevationFt)} r="4" fill="#FF6B6B" stroke="#0B121B" />
              ))}
              {snowMin && <circle cx={xc(snowMin.t)} cy={sy(snowMin.ft)} r="3.5" fill="#E3A8FF" />}
            </g>
          </g>
        )}

        {/* ---------- 6. CAPE ---------- */}
        <g>
          <title>{capeTitle}</title>
          {titleRow(yCape, 'CAPE J/kg', narrow ? '' : '<100 weak · 100–1,000 thunder possible · >1,000 strong', [
            { x: xc(rows[cPeakIdx].t), text: `peak ${display('cape', cPeak, system)} · ${when(rows[cPeakIdx].t)} (${capeWord})`, color: '#FFC870', priority: 1 },
          ])}
          {yTicks(cTop, cH, 0, cHi, cTicks, (v) => v.toLocaleString('en-US'))}
          <line x1={L} x2={W - R} y1={cTop + cH} y2={cTop + cH} stroke="#243244" />
          <path d={areaPath(rows.map((r, i) => [xc(r.t), capeVals[i] != null ? cy(capeVals[i]) : null]), cTop + cH)} fill="#FFB547" opacity="0.55" clipPath={`url(#plot-${uid})`} />
        </g>

        {/* ---------- Time axis ---------- */}
        <g fontFamily={FONT} {...HALO}>
          {rows.map((r, i) =>
            i % hourStride === 0 ? (
              <text key={`h${r.t}`} {...HALO} x={x(r.t)} y={yAxis + 11} textAnchor={i === 0 ? 'start' : 'middle'} fontSize={fs - 1} fill="#8FB4D4">
                {clock(r.t, off, { short: true })}
              </text>
            ) : null,
          )}
          {[win.t0, ...midnights].map((m, i) => {
            const label = `${dayName(m, off).toUpperCase()} ${new Date(m + off * 1000).getUTCDate()}`;
            const nextX = i < midnights.length ? x(midnights[i]) : W - R;
            if (i === 0 && midnights.length && nextX - x(m) < textWidth(label, fs) + 8) return null; // no room before the first midnight
            return (
              <text key={`d${m}`} {...HALO} x={x(m) + (i === 0 ? 0 : 3)} y={yAxis + 26} fontSize={fs} fontWeight="700" fill="#E7EEF5">
                {label}
              </text>
            );
          })}
        </g>

        {nowX != null && <line x1={nowX} x2={nowX} y1={ySky} y2={plotBottom} stroke="#7CF0B5" strokeWidth="1" strokeDasharray="2 2" opacity="0.7" />}
        {hr && <line x1={xc(hr.t)} x2={xc(hr.t)} y1={ySky} y2={plotBottom} stroke="#E7EEF5" strokeWidth="1" opacity="0.5" />}
        <rect x={L} y={0} width={PW} height={height} fill="transparent" />
      </svg>
      {hr && <Tooltip row={hr} visible={visible} off={off} now={now} system={system} x={xc(hr.t)} W={W} />}
    </>
  );
}

function areaPath(pts, baseY) {
  // Closed areas between the line and baseY, one per non-null run.
  let d = '';
  let run = [];
  const flush = () => {
    if (run.length > 1) d += `M${run[0][0].toFixed(1)} ${baseY}L${run.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}L${run.at(-1)[0].toFixed(1)} ${baseY}Z`;
    run = [];
  };
  for (const p of pts) {
    if (p[1] == null) flush();
    else run.push(p);
  }
  flush();
  return d;
}

// The dormant sentence, formatted through the units registry (the summary
// string from snowLevel.js is feet-only).
function dormantText(d, locFt, system) {
  if (d?.minSnowLevelFt == null || locFt == null) return d?.summary ?? '';
  const h = (ft) => display('height', ft / 3.28084, system);
  return (
    `Quiet: the snow level stays at or above ${h(d.minSnowLevelFt)} (${h(d.minSnowLevelFt - locFt)} above here) ` +
    'through this window.'
  );
}

function fitText(s, W, fs) {
  const max = Math.floor(W / (fs * 0.62)) - 1;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function Tooltip({ row, visible, off, now, system, x, W }) {
  const b = row.best?.h;
  const t = (v) => (v == null ? '—' : `${displayParts('temperature', v, system).num}°`);
  const w = (v) => (v == null ? '—' : displayParts('windSurface', v, system).num);
  const left = Math.max(4, Math.min(W - 244, x + 12));
  return (
    <div className="mg-tip" style={{ left }} role="status" aria-live="polite">
      <div className="mg-tip-time">
        {clockDay(row.t, off, now)} <span>· best {row.best?.model ?? '—'}</span>
      </div>
      {b && (
        <div className="mg-tip-wind">
          {compass8(b.wdir)} {display('windSurface', b.wspd, system)}, gusts {w(b.gust)}
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th />
            <th>T {displayParts('temperature', 0, system).unit}</th>
            <th>Td</th>
            <th>precip</th>
            <th>gust</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((m) => {
            const h = row.byModel[m];
            return (
              <tr key={m}>
                <th style={{ color: MODEL_STYLE[m]?.color }}>{m}</th>
                <td>{t(h?.T)}</td>
                <td>{t(h?.Td)}</td>
                <td>{h?.precip != null ? displayParts('precipRate', h.precip, system).num : '—'}</td>
                <td>{w(h?.gust)}</td>
              </tr>
            );
          })}
          {row.nws && (
            <tr>
              <th>NWS</th>
              <td>{t(row.nws.T)}</td>
              <td />
              <td>{row.nws.pop != null ? `${row.nws.pop}%` : '—'}</td>
              <td />
            </tr>
          )}
        </tbody>
      </table>
      <div className="mg-tip-foot">
        Snow level{' '}
        {row.snow?.ft != null ? `${display('height', row.snow.ft / 3.28084, system)} (${row.snow.source})` : `— ${row.snow?.reason ?? ''}`}
        {b?.cape != null && ` · CAPE ${display('cape', b.cape, system)}`}
        {row.best && ` · ${row.phase === 'none' ? 'dry' : row.phase}`}
      </div>
    </div>
  );
}
