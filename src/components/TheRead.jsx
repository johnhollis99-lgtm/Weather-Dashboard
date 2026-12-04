import { useMemo } from 'react';
import { useUnits } from '../lib/unitsContext.jsx';
import { bestHourly } from '../lib/modelSuite.js';
import { buildRead } from '../lib/theRead.js';
import { analyze } from '../lib/analysis.js';
import { fmt } from '../lib/units.js';

// THE READ — one rule-based headline, up to three bullets, and hazard chips.
// No LLM: every word comes from theRead.js rules over the model data layer
// (timing strips' freshest-run hours, merged snow level, pass crossings,
// RRFS-vs-HRRR onset, peak gust, ensemble agreement).
//
// Chips carry provenance in TEXT, not only colour: official NWS alerts say
// "NWS", derived hazards say "derived" and are hatched like every other
// derived surface on the page. Alerts are never filtered here — every parsed
// alert gets a chip, and the full-width banner above still shows them.
//
// What the old Analysis and Hazards panels carried that is not a headline
// (the ingredient findings, every derived hazard with its %, NWS max PoP/PoT)
// lives in the "How this was read" disclosure, so nothing was lost.

const LEVEL_CLASS = { High: 'warn', Moderate: 'watch', Low: 'info', None: 'good' };

export default function TheRead({ layer, alerts, hazards, diag, sum, location, loading }) {
  const { system } = useUnits();
  const suite = layer?.suite?.ok ? layer.suite.value : null;

  const read = useMemo(() => {
    if (!suite) return null;
    return buildRead({
      best: bestHourly(suite),
      suite,
      snowSeries: layer.snowLevel?.series?.ok ? layer.snowLevel.series.value : [],
      crossings: layer.crossings || [],
      passes: layer.passes || [],
      locationFt: layer.forecastPoint?.locationFt ?? null,
      agreement: layer.agreement?.ok ? layer.agreement.value : null,
      alerts: alerts || [],
      hazards: hazards || [],
      strips: layer.strips?.ok ? layer.strips.value : [],
      now: layer.now,
      system,
    });
  }, [suite, layer, alerts, hazards, system]);

  const analysis = useMemo(() => (diag ? analyze(diag, sum, location, undefined, { system }) : null), [diag, sum, location, system]);

  return (
    <section className="panel panel-derived the-read" aria-label="The Read">
      <div className="panel-head">
        <span className="panel-title">The Read</span>
        <span className="panel-badge" title="Computed or interpreted in-app — not official output">
          Derived
        </span>
        <span className="panel-sub">rule-based · next 48 h · not an official forecast</span>
      </div>
      <div className="panel-body">
        {!read ? (
          <div className="state read-skeleton">
            {layer?.suite && !layer.suite.ok ? (
              <span className="error">⚠ Model suite unavailable — no read: {layer.suite.error}</span>
            ) : (
              <>
                <span className="spinner" /> {loading ? 'Reading the models…' : 'Awaiting model data…'}
              </>
            )}
          </div>
        ) : (
          <>
            <p className="read-headline">
              {read.headline.map((p, i) => (p.em ? <em key={i}>{p.text}</em> : <span key={i}>{p.text}</span>))}
            </p>
            {read.bullets.length > 0 && (
              <ul className="read-bullets">
                {read.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            <div className="read-chips" role="list" aria-label="Hazards">
              {read.chips.map((c, i) => (
                <span
                  key={`${c.label}-${i}`}
                  role="listitem"
                  className={`read-chip chip-${c.kind}${c.tier ? ` tier-${c.tier}` : ''}`}
                  title={c.title || undefined}
                >
                  <span className="chip-src">{c.kind === 'official' ? 'NWS' : 'derived'}</span>
                  {c.label}
                </span>
              ))}
            </div>
          </>
        )}

        <details className="read-reasoning">
          <summary>How this was read — ingredients, derived 18-h hazards, NWS probabilities</summary>
          {analysis && (
            <>
              <div className="synthesis">{analysis.synthesis}</div>
              {analysis.findings.map((f, i) => (
                <div className={`finding ${f.level}`} key={i}>
                  <div className="f-title">{f.title}</div>
                  <div>{f.text}</div>
                </div>
              ))}
            </>
          )}
          <div className="diag-section-title">Derived 18-hour hazard assessment — not an official probability</div>
          {(hazards || []).length ? (
            hazards.map((h) => (
              <div className={`finding ${LEVEL_CLASS[h.level] || 'info'}`} key={h.hazard}>
                <div className="f-title">
                  {h.hazard}: {h.level} <span className="m-unit">(~{h.pct}%)</span>
                </div>
                <div>{h.reason}</div>
              </div>
            ))
          ) : (
            <div className="state">Awaiting diagnostics…</div>
          )}
          <div className="diag-section-title">Official NWS probabilities (max, next 18 h)</div>
          <div className="diag-grid">
            <div className="metric">
              <div className="m-label">Precipitation</div>
              <div className="m-value">{sum?.maxPoP != null ? `${fmt(sum.maxPoP)}%` : 'n/a'}</div>
            </div>
            <div className="metric">
              <div className="m-label">Thunder</div>
              <div className="m-value">{sum?.maxPoT != null ? `${fmt(sum.maxPoT)}%` : 'n/a'}</div>
            </div>
          </div>
        </details>
      </div>
    </section>
  );
}
