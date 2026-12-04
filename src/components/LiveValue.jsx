import { useEffect, useRef, useState } from 'react';

// A readout that CROSS-FADES when its value changes — i.e. on the 5-minute
// refresh — and does nothing on first render. The old content is laid over
// the new one (absolutely positioned, aria-hidden) and fades out while the new
// fades in, ≤ 300 ms. Readouts use tabular numerals, so the swap does not
// reflow its neighbours; the box is always sized by the NEW content.
//
// `value` is what is compared (a number or string); `children` is what is
// shown (defaults to the value). Under prefers-reduced-motion the swap is
// instant: no overlay is mounted at all.
const FADE_MS = 300;
const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function LiveValue({ value, children, className }) {
  const content = children ?? value;
  const last = useRef({ value, content });
  const [fading, setFading] = useState(null);

  // Detect a change against the PREVIOUS commit (the effect below has not yet
  // overwritten last.current.content when this one runs).
  useEffect(() => {
    if (Object.is(last.current.value, value)) return;
    const prev = last.current.content;
    last.current.value = value;
    if (!reduced()) setFading({ content: prev, k: (fading?.k ?? 0) + 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  useEffect(() => {
    last.current.content = content;
  });
  useEffect(() => {
    if (!fading) return undefined;
    const t = setTimeout(() => setFading(null), FADE_MS);
    return () => clearTimeout(t);
  }, [fading]);

  return (
    <span className={`live-value${className ? ` ${className}` : ''}`}>
      <span className={fading ? 'lv-new lv-in' : 'lv-new'} key={fading ? `n${fading.k}` : 'n'}>
        {content}
      </span>
      {fading && (
        <span className="lv-old" aria-hidden="true">
          {fading.content}
        </span>
      )}
    </span>
  );
}
