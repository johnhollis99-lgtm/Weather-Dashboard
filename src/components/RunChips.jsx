// Model-run chips for the header: which run of each model is on screen, and
// whether it is fresh, stale (older than that model's expected cadence +
// publication lag) or missing. Status is carried by text and a shape mark as
// well as colour: ● fresh, ◐ stale, ○ missing.
const MARK = { fresh: '●', stale: '◐', missing: '○' };

function age(min) {
  if (min == null) return '';
  if (min < 90) return `${Math.round(min)} min old`;
  return `${(min / 60).toFixed(min < 600 ? 1 : 0)} h old`;
}

export default function RunChips({ layer }) {
  const chips = layer?.chips;
  if (!chips?.length) {
    return (
      <div className="run-chips" aria-label="Model runs">
        <span className="run-chip run-missing">{layer?.metaError ? 'Model runs: unavailable' : 'Model runs…'}</span>
      </div>
    );
  }
  return (
    <div className="run-chips" role="list" aria-label="Model runs on screen">
      {chips.map((c) => (
        <span
          key={c.id}
          role="listitem"
          className={`run-chip run-${c.status}`}
          title={
            c.initUTC
              ? `${c.model}: run initialised ${c.initUTC.slice(0, 16).replace('T', ' ')}Z · ${age(c.ageMin)} · ${c.status}` +
                (c.status === 'stale' ? ` (expected within ${Math.round(c.staleAfterMin / 60)} h)` : '')
              : `${c.model}: no run metadata — ${c.status}`
          }
        >
          <span aria-hidden="true">{MARK[c.status] ?? '?'}</span> {c.model}{' '}
          {c.initUTC ? `${c.initUTC.slice(11, 13)}Z` : '—'}
          <span className="sr-only"> {c.status}</span>
        </span>
      ))}
    </div>
  );
}
