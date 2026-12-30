import { useEffect, useRef, useState } from 'react';

// One roadside camera still. Loads only while on screen and only while the tab
// is visible, then refreshes at the pace the operator publishes. The picture is
// the operator's own, straight from their server; nothing is stored or proxied.

const STALE_MIN = 30;

export default function RoadCam({ cam, domId, highlighted }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  const [bucket, setBucket] = useState(null);
  const [state, setState] = useState('loading'); // loading | ok | offline | error
  const [ageMin, setAgeMin] = useState(null);
  const every = cam.everyMin * 60_000;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.isIntersecting)), { rootMargin: '150px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!seen) return;
    const tick = () => {
      if (!document.hidden) setBucket(Math.floor(Date.now() / every));
    };
    tick();
    const t = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [seen, every]);

  const src = bucket == null ? null : `${cam.src}?t=${bucket}`;

  // Caltrans sends Last-Modified over CORS, so a frozen camera can be called
  // out. NDOT does not; its pictures carry no age here.
  useEffect(() => {
    if (!src || cam.op !== 'Caltrans') return;
    let dead = false;
    fetch(src, { method: 'HEAD', signal: AbortSignal.timeout(10_000) })
      .then((r) => Date.parse(r.headers.get('last-modified')))
      .then((t) => !dead && setAgeMin(Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 60_000)) : null))
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [src, cam.op]);

  const onLoad = (e) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    // NDOT answers a dead camera with a 540×330 "No live camera feed" card and HTTP 200.
    setState(cam.op === 'NDOT' && w === 540 && h === 330 ? 'offline' : 'ok');
  };

  const old = ageMin != null && ageMin > STALE_MIN;
  const age = ageMin == null ? null : ageMin < 1 ? 'just now' : ageMin < 90 ? `${ageMin} min ago` : `${Math.round(ageMin / 60)} h ago`;

  return (
    <a
      ref={ref}
      id={domId}
      className={`cam cam-${state}${highlighted ? ' is-picked' : ''}`}
      href={cam.page}
      target="_blank"
      rel="noreferrer"
      title={cam.live ? `${cam.name}: open live video at Caltrans` : `${cam.name}: open ${cam.op}’s site`}
    >
      <span className="cam-pic">
        {src && <img src={src} alt={`${cam.name}, ${cam.op} road camera`} onLoad={onLoad} onError={() => setState('error')} />}
        {state === 'loading' && <span className="cam-msg">Loading…</span>}
        {state === 'offline' && <span className="cam-msg">Camera offline at NDOT</span>}
        {state === 'error' && <span className="cam-msg">No picture from {cam.op}</span>}
        {cam.live && <span className="cam-live">▶ video</span>}
      </span>
      <span className="cam-cap">
        <strong>{cam.name}</strong>
        <small>
          {cam.ft ? `${cam.ft.toLocaleString()} ft · ` : ''}
          {cam.op}
          {age && state === 'ok' && <span className={old ? 'cam-old' : undefined}> · {age}</span>}
        </small>
      </span>
    </a>
  );
}
