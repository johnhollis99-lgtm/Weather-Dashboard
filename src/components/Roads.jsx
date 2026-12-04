import { useEffect, useState } from 'react';
import Panel from './Panel.jsx';
import EmbedFrame from './EmbedFrame.jsx';
import { roadState } from '../lib/locations.js';

const NDOT_URL = 'https://www.nvroads.com/';
const CALTRANS_URL = 'https://quickmap.dot.ca.gov/';

// Road conditions.
//  - Caltrans QuickMap (quickmap.dot.ca.gov) — embeds directly (no X-Frame-Options).
//  - NDOT 511 (nvroads.com) — a LINK-OUT tile, not an embed. nvroads.com draws
//    its map with a Google Maps key restricted to NDOT's own domain, so any
//    copy served from here (we used to proxy it through /api/ndot) fails with
//    RefererNotAllowedMapError: the page shell loads, and the map never does.
//    No header-stripping fixes a referer-locked key, and we don't use keyed
//    sources, so the honest thing is a tile that opens the real site.
// Tahoe straddles both → default Caltrans (most passes are CA-side) with an NDOT
// toggle. Outside CA/NV we note that road data is only wired for CA/NV.
export default function Roads({ location }) {
  const state = roadState(location.lat, location.lon, location.name);
  const [src, setSrc] = useState(state === 'NV' ? 'ndot' : 'caltrans');

  useEffect(() => {
    setSrc(roadState(location.lat, location.lon, location.name) === 'NV' ? 'ndot' : 'caltrans');
  }, [location.lat, location.lon, location.name]);

  const wired = state === 'CA' || state === 'NV';
  const ext = src === 'caltrans' ? CALTRANS_URL : NDOT_URL;

  return (
    <Panel title="Road Conditions" sub={src === 'caltrans' ? 'Caltrans QuickMap (CA)' : 'NDOT 511 (NV) — opens in a new tab'}>
      <div className="btn-row" style={{ marginBottom: 8 }}>
        <button className={src === 'caltrans' ? 'active' : ''} onClick={() => setSrc('caltrans')}>Caltrans QuickMap (CA)</button>
        <button className={src === 'ndot' ? 'active' : ''} onClick={() => setSrc('ndot')}>NDOT 511 (NV)</button>
        <a href={ext} target="_blank" rel="noreferrer" style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: 13 }}>
          Open full site ↗
        </a>
      </div>

      {!wired && (
        <div className="finding watch" style={{ marginBottom: 8 }}>
          <div className="f-title">Road data is wired for CA/NV only</div>
          <div style={{ fontSize: 13 }}>
            You're viewing <strong>{location.name}</strong> ({state || 'outside CA/NV'}). Showing the CA/NV maps below; for
            this state, consult its DOT/511 service.
          </div>
        </div>
      )}

      {src === 'caltrans' ? (
        <EmbedFrame src={CALTRANS_URL} title="Caltrans QuickMap" externalUrl={CALTRANS_URL} />
      ) : (
        <NdotTile />
      )}
    </Panel>
  );
}

// Two distinct things, kept visibly distinct:
//   1. the link-out to NDOT's own map (works; it just can't be embedded), and
//   2. NDOT road-status DATA (chain controls / closures for Mt Rose, Spooner,
//      Kingsbury), which is NOT CONFIGURED — NDOT's 511 data feed requires a
//      developer key and this dashboard is keyless-only. That is a deliberate
//      unwired state, not an outage, so it must not read like an error.
function NdotTile() {
  return (
    <div className="embed-fallback">
      <p className="link-note">
        NDOT's 511 map can't be shown inside this dashboard: its map layer is locked to NDOT's own website. Open it
        directly for Nevada chain controls, closures and road cameras.
      </p>
      <div className="link-row" style={{ marginBottom: 10 }}>
        <a className="link-cta" href={NDOT_URL} target="_blank" rel="noreferrer">
          🛣 NDOT 511 — nvroads.com ↗
        </a>
      </div>
      <div className="state" data-state="not-configured">
        {/* One inline span: .state is a flex row, so bare text + <strong> would
            otherwise lay out as three separate columns. */}
        <span>
          ○ NDOT road-status data: <strong>not configured</strong> — NDOT's data feed requires a developer key, and
          this dashboard uses keyless sources only. Nevada pass status is available on nvroads.com above.
        </span>
      </div>
    </div>
  );
}
