import { useCallback, useState } from 'react';
import Section from './Section.jsx';
import RoadCam from './RoadCam.jsx';
import RoadProfile, { LEVEL_COLOR } from './RoadProfile.jsx';
import { ALTERNATES, CAMERA_LINKS, CAMERA_VIEWS, CORRIDORS, NDOT_CAMS_URL, NEVADA_ROADS } from '../lib/corridors.js';
import { LEVEL_LABEL, LEVEL_MEANS, statusSentence } from '../lib/roads.js';
import { display } from '../lib/units.js';
import { useUnits } from '../lib/unitsContext.jsx';

// ROADS & CAMERAS — the drives into South Lake Tahoe. What Caltrans reports
// (closures first, then chain controls), drawn on the elevation of the road,
// with the cameras along it. Decisions live in lib/roads.js, places in
// lib/corridors.js.

const QUICKMAP = 'https://quickmap.dot.ca.gov/';
const fmtTime = (t) => {
  const d = new Date(t);
  const day = { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' };
  const time = d.toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' });
  const same = d.toLocaleDateString('en-US', day) === new Date().toLocaleDateString('en-US', day);
  return same ? time : `${d.toLocaleDateString('en-US', day)}, ${time}`;
};

function Badge({ level, small }) {
  return (
    <span className={`road-badge${small ? ' is-small' : ''}`} data-level={level} style={{ '--lv': LEVEL_COLOR[level] }}>
      {LEVEL_LABEL[level]}
    </span>
  );
}

/** Slim strip under the alerts: every route at a glance, from anywhere on the page. */
export function RoadStrip({ roads }) {
  if (!roads.data) return null;
  const routes = [...CORRIDORS.map((c) => ({ ...c, short: c.route })), ...ALTERNATES.map((c) => ({ ...c, short: c.title }))];
  return (
    <a className="road-strip" href="#roads" aria-label="Tahoe road status. Go to Roads and Cameras">
      <span className="road-strip-label">Tahoe roads</span>
      {routes.map((c) => (
        <span key={c.id} className="road-strip-item">
          {c.short} <Badge level={roads.data.status[c.id].level} small />
        </span>
      ))}
    </a>
  );
}

export default function RoadsCameras({ roads }) {
  const [view, setView] = useState('us50');
  const [picked, setPicked] = useState(null);

  const pick = useCallback((viewId, camId) => {
    setView(viewId);
    setPicked(camId);
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => document.getElementById(`cam-${viewId}-${camId}`)?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })),
    );
  }, []);

  const data = roads.data;
  const current = CAMERA_VIEWS.find((v) => v.id === view);
  const summary = data ? CORRIDORS.map((c) => `${c.route} ${LEVEL_LABEL[data.status[c.id].level].toLowerCase()}`).join(' · ') : 'Loading…';

  return (
    <Section
      id="roads"
      title="Roads &amp; Cameras"
      kicker="caltrans · ndot"
      note="Closures, chain controls and highway signs reported by Caltrans, with live road cameras. The worst report on a route sets its status."
      collapsible
      summary={summary}
    >
      {!data && (
        <div className="col-12">
          <div className="state">
            <span className="spinner" /> Loading Caltrans road status…
          </div>
        </div>
      )}
      {data &&
        CORRIDORS.map((c) => (
          <div className="col-6" key={c.id}>
            <CorridorCard corridor={c} status={data.status[c.id]} onPick={(camId) => pick(c.id, camId)} />
          </div>
        ))}
      {data && (
        <div className="col-12">
          <section className="panel" aria-label="Other roads into the basin">
            <div className="panel-head">
              <span className="panel-title">Other ways in</span>
              <span className="panel-sub">Caltrans</span>
            </div>
            <div className="panel-body road-alts">
              {ALTERNATES.map((c) => (
                <div key={c.id} className="road-alt">
                  <div className="road-alt-head">
                    <strong>{c.title}</strong> <Badge level={data.status[c.id].level} small />
                  </div>
                  <small>{statusSentence(data.status[c.id], fmtTime)}</small>
                </div>
              ))}
              <div className="road-alt">
                <div className="road-alt-head">
                  <strong>Nevada side</strong> <span className="road-badge is-small is-none">No feed</span>
                </div>
                <small>
                  {NEVADA_ROADS.join(', ')}: use the cameras below or{' '}
                  <a href="https://www.nvroads.com/" target="_blank" rel="noreferrer">
                    nvroads.com ↗
                  </a>
                </small>
              </div>
            </div>
          </section>
        </div>
      )}

      <div className="col-12">
        <section className="panel" aria-label="Road cameras">
          <div className="panel-head cam-head">
            <span className="panel-title">Cameras</span>
            <div className="mtn-bar" role="group" aria-label="Choose cameras">
              {CAMERA_VIEWS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className={`mtn-chip${v.id === view ? ' active' : ''}`}
                  aria-pressed={v.id === view}
                  onClick={() => {
                    setView(v.id);
                    setPicked(null);
                  }}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
          <div className="panel-body">
            <div className="cam-grid">
              {current.cams.map((c) => (
                <RoadCam key={`${view}-${c.id}`} cam={c} domId={`cam-${view}-${c.id}`} highlighted={picked === c.id} />
              ))}
            </div>
            <p className="obs-note">
              Pictures come straight from Caltrans (every 1–5 min) and{' '}
              <a href={NDOT_CAMS_URL} target="_blank" rel="noreferrer">
                Nevada DOT
              </a>
              . Lenses ice over in storms. Select a Caltrans US-50 picture for live video.
            </p>
            <div className="cam-links">
              {CAMERA_LINKS.map((g) => (
                <div key={g.group}>
                  <div className="diag-section-title">{g.group}</div>
                  <ul>
                    {g.links.map((l) => (
                      <li key={l.url}>
                        <a href={l.url} target="_blank" rel="noreferrer">
                          {l.name} ↗
                        </a>
                        {l.by !== l.name && <small> {l.by}</small>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </Section>
  );
}

function CorridorCard({ corridor, status: s, onPick }) {
  const { system } = useUnits();
  // Ten signs often carry one message; say it once, with where it is shown.
  const byText = new Map();
  for (const x of s.signs) {
    const t = x.pages.join(' / ');
    byText.set(t, [...(byText.get(t) || []), x.place]);
  }
  const signs = [...byText];
  const cams = CAMERA_VIEWS.find((v) => v.id === corridor.id)?.cams ?? [];

  return (
    <section className="panel road-card" data-level={s.level} aria-label={corridor.title}>
      <div className="panel-head">
        <span className="panel-title">{corridor.title}</span>
        <span className="panel-sub">
          {corridor.from} → {corridor.to}
        </span>
      </div>
      <div className="panel-body">
        <div className="road-verdict">
          <Badge level={s.level} />
          <p>{statusSentence(s, fmtTime)}</p>
        </div>
        {LEVEL_MEANS[s.level] && <p className="road-means">{LEVEL_MEANS[s.level]}</p>}
        <RoadProfile corridor={corridor} status={s} cams={cams} onPick={onPick} />

        {corridor.nevada && (
          <p className="road-line">
            <strong>Nevada leg not covered:</strong> {corridor.nevada.label}. Check{' '}
            <a href="https://www.nvroads.com/" target="_blank" rel="noreferrer">
              nvroads.com ↗
            </a>
          </p>
        )}
        {s.pendingFull.map((x) => (
          <p className="road-line" key={x.id}>
            <strong>{x.state === 'scheduled' ? 'Full closure scheduled' : 'Full closure listed, not confirmed'}:</strong> {x.from}
            {x.to && x.to !== x.from ? ` to ${x.to}` : ''}
            {x.start ? `, from ${fmtTime(x.start)}` : ''} ({x.work.toLowerCase()})
          </p>
        ))}
        {s.trucks.length > 0 && (
          <p className="road-line">
            <strong>Trucks:</strong> {s.trucks.join('; ')}
          </p>
        )}
        {s.weather.length > 0 && (
          <div className="road-wx" aria-label="Road weather stations">
            {s.weather.map((x) => (
              <span key={x.id} className={x.tempC != null && x.tempC <= 0 ? 'is-freezing' : undefined}>
                {x.name} <strong>{x.tempC != null ? display('temperature', x.tempC, system) : '—'}</strong>
                {x.gustMs != null && ` gust ${display('wind', x.gustMs, system)}`}
              </span>
            ))}
          </div>
        )}
        {signs.length > 0 && (
          <details className="road-signs" open={signs.length <= 2}>
            <summary>
              {s.signs.length} highway sign{s.signs.length > 1 ? 's' : ''} lit
            </summary>
            <ul>
              {signs.map(([t, places]) => (
                <li key={t}>
                  <span className="road-sign">{t}</span> <small>{places.join(', ')}</small>
                </li>
              ))}
            </ul>
          </details>
        )}
        {s.works.length > 0 && (
          <details className="road-signs">
            <summary>
              {s.works.length} lane restriction{s.works.length > 1 ? 's' : ''}
            </summary>
            <ul>
              {s.works.map((x) => (
                <li key={x.id}>
                  {x.type}: {x.from}
                  {x.to && x.to !== x.from ? ` to ${x.to}` : ''} <small>{x.work.toLowerCase()}{x.delayMin ? `, about ${x.delayMin} min delay` : ''}</small>
                </li>
              ))}
            </ul>
          </details>
        )}
        {s.gaps.length > 0 && <p className="mtn-warn">⚠ Incomplete: {s.gaps.join('; ')}</p>}
        <p className="obs-note">
          {s.asOf ? `Caltrans report built ${fmtTime(s.asOf)}. ` : ''}Conditions change faster than any feed:{' '}
          <a href={QUICKMAP} target="_blank" rel="noreferrer">
            QuickMap ↗
          </a>{' '}
          or call 1-800-427-7623 before you drive.
        </p>
      </div>
    </section>
  );
}
