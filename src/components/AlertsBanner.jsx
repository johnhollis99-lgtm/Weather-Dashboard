import { localTime } from '../lib/units.js';

// Active NWS alerts — full width, under the header.
//
// "No alerts" and "the alerts fetch failed" used to render identically (both
// `return null`), which is the most dangerous silent failure on the dashboard:
// an absent banner reads as "nothing is wrong" when it may mean "we don't
// know". Failure is stated explicitly; the all-clear is stated quietly.
//
// Alerts arrive already parsed (lib/alerts.js): every one is shown — never
// filtered or suppressed — sorted warning → watch → advisory → statement.
// An elevation qualifier ("above 7000 feet") is shown in NWS's own words; when
// the parse is ambiguous, the WHAT paragraph is shown verbatim and flagged.
const when = (iso) => (iso ? localTime(iso, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null);

export default function AlertsBanner({ alerts, parsed }) {
  const { data, loading, error } = alerts || {};

  if (error && !data) {
    return (
      <div className="alerts-banner alerts-banner-error" role="alert">
        <div className="alert-item">
          <span className="alert-event">⚠ Alert feed unavailable</span>
          <span className="alert-sev">
            Could not reach api.weather.gov — this is <strong>not</strong> an all-clear. Check NWS directly.
          </span>
          <div className="alert-desc">{String(error)}</div>
        </div>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="alerts-banner alerts-banner-quiet">
        <div className="state">
          <span className="spinner" /> Checking for active NWS alerts…
        </div>
      </div>
    );
  }

  if (!parsed?.length) {
    return (
      <div className="alerts-banner alerts-banner-quiet">
        <span className="alerts-clear">✓ No active NWS alerts for this location</span>
      </div>
    );
  }

  return (
    <div className="alerts-banner" role={parsed.some((a) => a.rank === 0) ? 'alert' : undefined}>
      {parsed.map((a) => (
        <div className={`alert-item tier-${a.tier}`} key={a.id}>
          <span className="alert-tier">{a.tier === 'unknown' ? 'NWS alert' : a.tier}</span>
          <span className="alert-event">{a.event}</span>
          <span className="alert-sev">
            {[when(a.onset), when(a.ends)].filter(Boolean).join(' → ')}
            {a.severity ? ` · ${a.severity}` : ''}
          </span>
          {a.headline && <div className="alert-desc">{a.headline}</div>}
          {a.qualifier && (
            <div className={`alert-qual${a.qualifier.ambiguous ? ' is-ambiguous' : ''}`}>
              {a.qualifier.ambiguous ? 'NWS text (elevation-dependent, shown verbatim): ' : ''}
              <q>{a.qualifier.text}</q>
            </div>
          )}
          {a.reasons.length > 0 && <div className="alert-note">Parser note: {a.reasons.join('; ')}.</div>}
          {a.area && <div className="alert-area">{a.area}</div>}
        </div>
      ))}
    </div>
  );
}
