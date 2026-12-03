import { useEffect, useRef, useState } from 'react';
import Panel from './Panel.jsx';

// Model forecast maps — latest full model runs (precip, precip type, wind) from
// Tropical Tidbits, routed through the local proxy (/api/model) which adds the
// required Referer and resolves the latest available run. Frame slider steps the
// forecast hour; play animates the run.
//
// hourStep: TT frame N is forecast hour N × hourStep. Read off TT's own pages
// (2026-12-03): GFS frame 3 = f018, frame 28 = f168; ECMWF frame 8 = f024;
// RRFS frame 84 = f084. Frame 1 is the first forecast hour, NOT f000 — the
// previous `(frame - 1) * 3` labelled GFS frame 3 as f006 when it is f018.
const MODELS = [
  { code: 'gfs', label: 'GFS', hourStep: 6 },
  { code: 'rrfs', label: 'RRFS', hourStep: 1 },
  { code: 'ecmwf', label: 'ECMWF', hourStep: 3 },
];
const FIELDS = [
  { code: 'mslp_pcpn', label: 'Precip + MSLP' },
  { code: 'ref_frzn', label: 'Precip type (radar)' },
  { code: 'mslp_wind', label: '10 m Wind' },
  { code: 'apcpn', label: 'Total precip' },
];
// Where a model publishes a field under a different TT product name. RRFS has no
// plain mslp_pcpn (404 in every region); its precip+MSLP map is mslp_pcpn_frzn.
const FIELD_ALIASES = {
  rrfs: { mslp_pcpn: 'mslp_pcpn_frzn' },
};
const WEST_CONUS = [{ code: 'wus', label: 'Western US' }, { code: 'us', label: 'CONUS' }];
const REGIONS = {
  gfs: WEST_CONUS,
  rrfs: WEST_CONUS,
  ecmwf: WEST_CONUS,
};

export default function ModelMaps({ location, refreshKey }) {
  const western = location.lon <= -104;
  const [model, setModel] = useState('gfs');
  const [field, setField] = useState('mslp_pcpn');
  const [region, setRegion] = useState(western ? 'wus' : 'us');
  const [frame, setFrame] = useState(3);
  const [playing, setPlaying] = useState(false);
  const [info, setInfo] = useState(null); // { run, label, maxFrame }
  const [err, setErr] = useState(false);
  const [infoErr, setInfoErr] = useState(false);
  const regionOpts = REGIONS[model];
  const maxFrame = info?.maxFrame || 41;
  const hourStep = MODELS.find((m) => m.code === model).hourStep;
  const fieldCode = FIELD_ALIASES[model]?.[field] || field;

  // Keep region valid for the selected model.
  useEffect(() => {
    if (!regionOpts.some((r) => r.code === region)) setRegion(regionOpts[0].code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  // Drop the previous model's run on switch. Without this the old run stamp was
  // requested against the new model until model-info answered, and a model that
  // failed to resolve kept the previous model's "12Z 3 Dec run" in its header.
  // Keyed on model only, so the 5-minute refresh does not flash the spinner.
  useEffect(() => setInfo(null), [model]);

  // Resolve the latest run for the selected model.
  useEffect(() => {
    let cancel = false;
    setInfoErr(false);
    fetch(`/api/model-info?model=${model}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancel) return;
        if (j.found) {
          setInfo(j);
          setFrame((f) => Math.min(f, j.maxFrame));
        } else setInfoErr(true);
      })
      .catch(() => !cancel && setInfoErr(true));
    return () => { cancel = true; };
  }, [model, refreshKey]);

  useEffect(() => setErr(false), [model, field, region, frame, info?.run]);

  // Animation.
  const timer = useRef(null);
  useEffect(() => {
    if (!playing) return;
    timer.current = setInterval(() => setFrame((f) => (f >= maxFrame ? 1 : f + 1)), 700);
    return () => clearInterval(timer.current);
  }, [playing, maxFrame]);

  const fhr = frame * hourStep;
  const run = info?.run;
  const src = run
    ? `/api/model?model=${model}&field=${fieldCode}&region=${region}&frame=${frame}&run=${run}`
    : null;

  return (
    <Panel title="Model Forecast Maps" sub={info?.label ? `${model.toUpperCase()} ${info.label} run` : 'latest model run'}>
      <div className="btn-row" style={{ marginBottom: 6 }}>
        {MODELS.map((m) => (
          <button key={m.code} className={model === m.code ? 'active' : ''} onClick={() => setModel(m.code)}>{m.label}</button>
        ))}
        <span style={{ width: 12 }} />
        {regionOpts.map((r) => (
          <button key={r.code} className={region === r.code ? 'active' : ''} onClick={() => setRegion(r.code)}>{r.label}</button>
        ))}
      </div>
      <div className="btn-row" style={{ marginBottom: 10 }}>
        {FIELDS.map((f) => (
          <button key={f.code} className={field === f.code ? 'active' : ''} onClick={() => setField(f.code)}>{f.label}</button>
        ))}
      </div>

      {infoErr ? (
        <div className="state error">⚠ Could not resolve the latest {model.toUpperCase()} run via proxy.</div>
      ) : !run ? (
        <div className="state"><span className="spinner" /> Finding latest run…</div>
      ) : (
        <>
          <div className="img-frame">
            {err ? (
              <div className="state error">⚠ Map unavailable for {model.toUpperCase()} {field} f{fhr.toString().padStart(3, '0')} ({src})</div>
            ) : (
              <img src={src} alt={`${model} ${field} f${fhr}`} onError={() => setErr(true)} />
            )}
          </div>
          <div className="timeline">
            <button onClick={() => setPlaying((p) => !p)}>{playing ? '⏸ Pause' : '▶ Play'}</button>
            <input type="range" min={1} max={maxFrame} value={frame} onChange={(e) => { setPlaying(false); setFrame(Number(e.target.value)); }} />
            <span className="frame-label">f{fhr.toString().padStart(3, '0')} · +{fhr} h</span>
          </div>
          <div className="obs-note">
            {model.toUpperCase()} {info.label} run · Tropical Tidbits (proxied inline) · frame steps{' '}
            {hourStep === 1 ? 'hourly' : `${hourStep}-hourly`}.
          </div>
        </>
      )}
    </Panel>
  );
}
