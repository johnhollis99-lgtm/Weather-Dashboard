import { useEffect, useId, useRef, useState } from 'react';
import { LEVEL_LABEL, levelAt } from '../lib/roads.js';

// The drive as an elevation profile, coloured by what is required where.
// Camera dots sit on the line; pressing one jumps to its picture. The Nevada
// leg is drawn dashed and grey: there is no status feed for it.

export const LEVEL_COLOR = {
  clear: '#2BB673',
  unknown: '#7c8c9a',
  r1: '#E8D23A',
  r2: '#FFA23A',
  r3: '#FF7A3D',
  held: '#FF7A3D',
  closed: '#FF5C5C',
};
const NO_REPORT = '#5e6e7d';

const H = 178;
const PAD = { l: 10, r: 10, t: 40, b: 16 };

export default function RoadProfile({ corridor, status, cams = [], onPick }) {
  const wrap = useRef(null);
  const [w, setW] = useState(520);
  const hatch = `road-hatch-${useId().replace(/[^\w-]/g, '')}`;

  useEffect(() => {
    if (!wrap.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const ca = corridor.profile;
  const nv = corridor.nevada ? [ca.at(-1), ...corridor.nevada.profile] : [];
  const all = [...ca, ...nv.slice(1)];
  const x0 = all[0][0];
  const x1 = all.at(-1)[0];
  const lo = Math.min(...all.map((p) => p[1])) - 400;
  const hi = Math.max(...all.map((p) => p[1]));
  const X = (mp) => PAD.l + ((mp - x0) / (x1 - x0)) * (w - PAD.l - PAD.r);
  const Y = (ft) => PAD.t + (1 - (ft - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const ftAt = (mp) => {
    const i = Math.max(1, all.findIndex((p) => p[0] >= mp));
    const [a, b] = [all[i - 1], all[i]];
    return a[1] + ((b[1] - a[1]) * (mp - a[0])) / (b[0] - a[0] || 1);
  };

  // Cut the California leg into half-mile pieces and merge equal neighbours.
  const segs = [];
  const endCa = ca.at(-1)[0];
  for (let m = x0; m < endCa; m += 0.5) {
    const level = levelAt(status, m + 0.25);
    const to = Math.min(m + 0.5, endCa);
    const last = segs.at(-1);
    if (last?.level === level) last.to = to;
    else segs.push({ level, from: m, to });
  }
  const path = (from, to) => {
    const mids = all.filter((p) => p[0] > from && p[0] < to);
    return [[from, ftAt(from)], ...mids, [to, ftAt(to)]].map(([m, f], i) => `${i ? 'L' : 'M'}${X(m).toFixed(1)},${Y(f).toFixed(1)}`).join('');
  };
  const floor = H - PAD.b;
  const area = (from, to) => `${path(from, to)}L${X(to).toFixed(1)},${floor}L${X(from).toFixed(1)},${floor}Z`;

  // Place names, dropping any that would collide with one already placed.
  const labels = [];
  const wanted = all.filter((p) => p[2]).sort((a, b) => b[1] - a[1]); // summits first
  for (const [mp, ft, name] of wanted) {
    const half = name.length * 2.9 + 4;
    const cx = Math.min(w - half - 2, Math.max(half + 2, X(mp)));
    // Clear the highest ground under the whole width of the name, not just its own point.
    const mpAt = (x) => x0 + ((x - PAD.l) / (w - PAD.l - PAD.r)) * (x1 - x0);
    const [ma, mb] = [Math.max(x0, mpAt(cx - half)), Math.min(x1, mpAt(cx + half))];
    const top = Math.max(ft, ftAt(ma), ftAt(mb), ...all.filter((p) => p[0] >= ma && p[0] <= mb).map((p) => p[1]));
    const y = Y(top) - 21;
    if (labels.some((l) => Math.abs(l.cx - cx) < l.half + half && Math.abs(l.y - y) < 23)) continue;
    labels.push({ mp, ft, name, cx, y, half });
  }

  const said = segs.map((s) => `${s.level ? LEVEL_LABEL[s.level] : 'No report'} from mile ${Math.round(s.from - x0)} to ${Math.round(s.to - x0)}`).join('; ');

  return (
    <div className="road-profile" ref={wrap}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="group" aria-label={`Elevation profile, ${corridor.from} to ${corridor.to}. ${said}.`}>
        <defs>
          <pattern id={hatch} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" fill={LEVEL_COLOR.closed} opacity="0.16" />
            <rect width="2.5" height="7" fill={LEVEL_COLOR.closed} opacity="0.55" />
          </pattern>
        </defs>
        {segs.map((s) => (
          <g key={s.from}>
            <path d={area(s.from, s.to)} fill={s.level === 'closed' ? `url(#${hatch})` : LEVEL_COLOR[s.level] ?? NO_REPORT} opacity={s.level === 'closed' ? 1 : 0.2} />
            <path d={path(s.from, s.to)} fill="none" stroke={LEVEL_COLOR[s.level] ?? NO_REPORT} strokeWidth="3" strokeLinejoin="round" />
          </g>
        ))}
        {nv.length > 0 && (
          <g>
            <path d={area(endCa, x1)} fill="var(--ink-2)" opacity="0.1" />
            <path d={path(endCa, x1)} fill="none" stroke="var(--ink-2)" strokeWidth="2" strokeDasharray="5 4" />
            <line x1={X(endCa)} x2={X(endCa)} y1={PAD.t} y2={floor} stroke="var(--ink-2)" strokeDasharray="2 3" />
            <text className="rp-nv" x={(X(endCa) + X(x1)) / 2} y={floor - 6} textAnchor="middle">
              NEVADA
            </text>
          </g>
        )}
        {segs
          .filter((s) => s.level && X(s.to) - X(s.from) > 46)
          .map((s) => (
            <text key={`t${s.from}`} className="rp-level" x={(X(s.from) + X(s.to)) / 2} y={floor - 6} textAnchor="middle" fill={LEVEL_COLOR[s.level]}>
              {s.level === 'closed' ? 'CLOSED' : LEVEL_LABEL[s.level].replace(' chains', '')}
            </text>
          ))}
        {labels.map((l) => (
          <text key={l.name} className="rp-name" x={l.cx} y={l.y} textAnchor="middle">
            {l.name}
            <tspan className="rp-ft" x={l.cx} dy="11">
              {l.ft.toLocaleString()} ft
            </tspan>
          </text>
        ))}
        {cams
          .filter((c) => c.mp != null && c.mp >= x0 && c.mp <= x1)
          .map((c) => (
            <g
              key={c.id}
              className="rp-cam"
              role="button"
              tabIndex={0}
              aria-label={`Show ${c.name} camera`}
              onClick={() => onPick?.(c.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick?.(c.id))}
            >
              <title>{`Camera: ${c.name}`}</title>
              <circle cx={X(c.mp)} cy={Y(ftAt(c.mp))} r="11" fill="transparent" />
              <circle className="rp-dot" cx={X(c.mp)} cy={Y(ftAt(c.mp))} r="4" />
            </g>
          ))}
      </svg>
    </div>
  );
}
