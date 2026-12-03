// The app's one wind glyph (2026-12-03): an arrow pointing where the wind
// BLOWS, labelled with the 8-point compass direction it comes FROM and the
// speed in the display unit ("SW 35"). Replaces every knot barb — the
// meteogram's wind lane drew this first; the station model, the skew-T wind
// column, and the Mountains/Coast cards reuse it so the mark reads the same
// everywhere.
//
// Pure SVG <g>: drop it inside any <svg>. `dirFrom` is meteorological degrees
// (where the wind comes FROM); `label` is pre-formatted by the caller through
// the units registry so this file never converts anything.

export function arrowGeometry(cx, cy, dirFrom, len) {
  const to = ((dirFrom + 180) % 360) * (Math.PI / 180); // the way it blows
  const dx = Math.sin(to) * len;
  const dy = -Math.cos(to) * len;
  const head = Math.max(3, len * 0.7);
  const tipX = cx + dx;
  const tipY = cy + dy;
  const h1 = [tipX - Math.sin(to - 0.5) * head, tipY + Math.cos(to - 0.5) * head];
  const h2 = [tipX - Math.sin(to + 0.5) * head, tipY + Math.cos(to + 0.5) * head];
  return { tail: [cx - dx, cy - dy], tip: [tipX, tipY], h1, h2 };
}

export default function WindArrow({
  cx,
  cy,
  dirFrom,
  label,
  title,
  len = 7,
  color = '#C9D6E3',
  labelColor,
  fontSize = 10,
  labelDy = 19,
  labelAnchor = 'middle',
  labelDx = 0,
  strokeWidth = 1.5,
  className,
}) {
  if (dirFrom == null || !Number.isFinite(dirFrom)) return null;
  const g = arrowGeometry(cx, cy, dirFrom, len);
  return (
    <g className={className}>
      {title && <title>{title}</title>}
      <line x1={g.tail[0]} y1={g.tail[1]} x2={g.tip[0]} y2={g.tip[1]} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path
        d={`M${g.tip[0]} ${g.tip[1]} L${g.h1[0]} ${g.h1[1]} M${g.tip[0]} ${g.tip[1]} L${g.h2[0]} ${g.h2[1]}`}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        fill="none"
      />
      {label && (
        <text
          x={cx + labelDx}
          y={cy + labelDy}
          textAnchor={labelAnchor}
          fontSize={fontSize}
          fill={labelColor || color}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {label}
        </text>
      )}
    </g>
  );
}
