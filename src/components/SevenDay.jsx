import { useMemo } from 'react';
import { useUnits } from '../lib/unitsContext.jsx';
import { display, displayParts } from '../lib/units.js';
import { AGREEMENT_COLOR, AGREEMENT_WORD, agreementTitle, buildSevenDay, nwsOnlyStrips } from '../lib/sevenDay.js';
import { localDateStr } from '../lib/localClock.js';
import { precipColor } from '../lib/meteogram.js';
import LiveValue from './LiveValue.jsx';

// 7-DAY — official NWS highs/lows and icon per day, the 8 three-hour precip
// blocks and onset/end sentence (from the SAME freshest-run hours the
// meteogram plots), and a derived ensemble-agreement bar.
//
// Each day is a real <button aria-pressed>: pressing it switches the
// meteogram to that day's 24-h view and scrolls to it.

const BLOCK_LABEL = { none: 'dry', rain: 'rain', snow: 'snow', mix: 'mix' };
const BLOCK_COLOR = { rain: precipColor('rain', 1.5), snow: precipColor('snow', 1), mix: precipColor('mix', 1.5) };
const FT_PER_M = 3.28084;

export default function SevenDay({ layer, forecast, location, selectedDay, onSelectDay }) {
  const { system } = useUnits();
  const suite = layer?.suite?.ok ? layer.suite.value : null;
  const modelStrips = layer?.strips?.ok ? layer.strips.value : null;
  const stripsError = layer?.strips && !layer.strips.ok ? layer.strips.error : null;
  const nws = forecast?.data;
  const strips = useMemo(
    () => modelStrips ?? (stripsError && nws?.length ? nwsOnlyStrips(nws) : null),
    [modelStrips, stripsError, nws],
  );

  const days = useMemo(() => {
    if (!strips) return null;
    return buildSevenDay({
      strips,
      agreement: layer.agreement?.ok ? layer.agreement.value : null,
      periods: forecast?.data || [],
      today: localDateStr(layer.now, suite?.utcOffsetSec ?? 0),
    });
  }, [strips, layer, forecast?.data, suite]);

  const fp = layer?.forecastPoint;
  const elev = (ft) => (ft == null ? '—' : display('elevation', ft / FT_PER_M, system));
  const tempNum = (c) => (c == null ? '—' : `${displayParts('temperature', c, system).num}°`);
  const fmtT = (c) => display('temperature', c, system);
  const fmtP = (mm) => display('precipAmount', mm, system);

  return (
    <section className="panel panel-official seven-day" aria-label="7-day forecast">
      <div className="panel-head">
        <span className="panel-title">7-Day</span>
        <span className="sd-chip" title="Elevation of the selected location (Open-Meteo terrain)">
          for {location?.name || 'this location'} · {elev(fp?.locationFt)}
        </span>
        <span
          className={`sd-chip${fp?.flag === 'amber' ? ' is-amber' : ''}`}
          title={fp?.summary || 'NWS forecast grid-cell elevation'}
        >
          NWS grid cell {elev(fp?.gridFt)}
          {fp?.flag === 'amber' && ` · Δ ${fp.deltaFt > 0 ? '+' : ''}${display('elevation', fp.deltaFt / FT_PER_M, system)}`}
        </span>
        <span className="panel-sub">NWS temps · model precip timing · ensemble agreement (derived)</span>
      </div>
      <div className="panel-body">
        {!days ? (
          <div className="state sd-skeleton">
            {layer?.strips && !layer.strips.ok ? (
              <span className="error">⚠ Model timing unavailable: {layer.strips.error}</span>
            ) : (
              <>
                <span className="spinner" /> Loading 7-day…
              </>
            )}
          </div>
        ) : (
          <div className="sd-list">
            {stripsError && <p className="mtn-warn">⚠ Official NWS days only. Hourly model timing is unavailable: {stripsError}</p>}
            <div className="sd-axis" aria-hidden="true">
              <span />
              <span />
              <span />
              <span className="sd-axis-blocks">
                {['12A', '3A', '6A', '9A', '12P', '3P', '6P', '9P'].map((h) => (
                  <span key={h}>{h}</span>
                ))}
              </span>
              <span />
            </div>
            {days.map((d) => {
              const pressed = selectedDay === d.date;
              const a = d.agreement;
              return (
                <button
                  key={d.date}
                  type="button"
                  className="sd-day"
                  aria-pressed={pressed}
                  onClick={() => onSelectDay(pressed ? null : d.date)}
                  title={`${d.shortForecast ?? ''}${d.nightForecast ? ` · night: ${d.nightForecast}` : ''}\nShow ${d.name} in the meteogram`}
                >
                  <span className="sd-name">
                    <strong>{d.name}</strong>
                    <small>{Number(d.date.slice(5, 7))}/{Number(d.date.slice(8, 10))}</small>
                  </span>
                  <span className="sd-icon">
                    {d.icon ? <img src={d.icon} alt={d.shortForecast || ''} width="36" height="36" /> : <span className="sd-noicon">—</span>}
                  </span>
                  <span className="sd-temps" aria-label={`High ${d.hiC == null ? 'not available' : fmtT(d.hiC)}, low ${d.loC == null ? 'not available' : fmtT(d.loC)}`}>
                    <LiveValue value={tempNum(d.hiC)} className="sd-hi" />
                    <LiveValue value={tempNum(d.loC)} className="sd-lo" />
                  </span>
                  <span className="sd-main">
                    <span className="sd-blocks" role="img" aria-label={`3-hour precipitation blocks: ${d.blocks.map((b) => BLOCK_LABEL[b.type] ?? b.type).join(', ')}`}>
                      {d.blocks.map((b, i) => (
                        <span
                          key={i}
                          className={`sd-block b-${b.type}${b.missing ? ' is-missing' : ''}`}
                          style={b.type !== 'none' ? { background: BLOCK_COLOR[b.type] } : undefined}
                        />
                      ))}
                    </span>
                    <span className="sd-sentence">
                      {d.sentence} <span className="sd-src">· {d.source}</span>
                    </span>
                  </span>
                  <span className="sd-agree" title={agreementTitle(a, fmtT, fmtP)}>
                    <span className="sd-agree-bar" aria-hidden="true">
                      <span style={{ width: a?.level === 'high' ? '100%' : a?.level === 'med' ? '62%' : a?.level === 'low' ? '28%' : 0, background: AGREEMENT_COLOR[a?.level] }} />
                    </span>
                    <span className="sd-agree-word">{a?.level ? AGREEMENT_WORD[a.level] : 'n/a'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <p className="obs-note">
          Highs/lows and icons: official NWS. Blocks: 3-hour precipitation type from the freshest model run (rain · snow · mix;
          blank = dry), at each day’s coarsest native step. Agreement: GEFS + AIGEFS ensemble members (derived) — hover for
          the spread. Select a day to open it in the meteogram.
        </p>
      </div>
    </section>
  );
}
