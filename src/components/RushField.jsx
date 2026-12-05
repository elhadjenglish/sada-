// Shared pieces of the falling-word field, used by Free Play (Rush), Worlds and Duel.
// Only the LOOK lives here: lanes, timing, word order and scoring stay in the game engines.
//
// Performance: a word is moved with transform (translate3d) on its own layer, never with top/left changes, so
// the browser doesn't recompute layout every frame. Animations use transform and opacity only.
import { Fragment, useLayoutEffect, useRef, useState } from 'react';

import { laneX, fallPx, topCss, slotStyle, sizeCls } from '../lib/rushField.js';

export { laneX, fallPx, slotStyle, sizeCls };

/** Measures the field height (px). Returns [refCallback, height]. Height 0 until measured. */
export function useFieldHeight() {
  const [el, setEl] = useState(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    if (!el) return undefined;
    const measure = () => setH(el.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, h];
}

/**
 * One falling word. Three layers so each animation has its own job:
 *   .rw-slot  position (changes every frame)
 *   .rw-move  idle sway, or a short wiggle after a wrong answer (danger ring lives here too)
 *   .rw       the visible word: entrance pop, gold shine, heart beat
 */
export function FallWord({ x, y, h, cls, danger, wiggle, children }) {
  return (
    <div className={`rw-slot${danger ? ' danger' : ''}`} style={slotStyle(x, y, h)}>
      <div className={`rw-move${wiggle ? ' wiggle' : ''}`}>
        <span className={`rw ${cls}`}>{children}</span>
      </div>
    </div>
  );
}

/**
 * Feedback layer: score labels, word "ghosts" (the word bursting after a hit, sinking after a miss)
 * and full-field flashes (golden slow time, heart recovered, fever).
 * Entry: { id, x, y, text, cls, ghost?: { x, text, kind }, flash?: 'gold'|'heart'|'fever', label? }
 */
export function FxLayer({ fx }) {
  return fx.map((e) => (
    <Fragment key={e.id}>
      {e.flash && (
        <div className={`rush-flash ${e.flash}`} aria-hidden="true">{e.label && <b>{e.label}</b>}</div>
      )}
      {e.ghost && (
        <div className={`rw-slot rw-ghost ${e.cls}`} style={{ left: `${e.ghost.x}%`, top: topCss(e.y), transform: 'translateX(-50%)' }} aria-hidden="true">
          <span className={`rw ${e.ghost.kind || 'plain'}`}>{e.ghost.text}</span>
        </div>
      )}
      {e.text && <span className={`rush-fx ${e.cls}${e.ghost ? ' over' : ''}`} style={{ left: `${e.x}%`, top: topCss(e.y) }}>{e.text}</span>}
    </Fragment>
  ));
}

/** Hearts in the HUD: the heart just lost drops, a heart won back pops in. */
export function Hearts({ lives, max }) {
  const prev = useRef(lives);
  const mark = useRef({ i: -1, kind: '', n: 0 });
  if (lives !== prev.current) {
    const lost = lives < prev.current;
    mark.current = { i: lost ? lives : lives - 1, kind: lost ? 'drop' : 'gain', n: mark.current.n + 1 };
    prev.current = lives;
  }
  const m = mark.current;
  return (
    <span className="rush-lives" aria-label={`${lives} lives`}>
      {Array.from({ length: max }, (_, i) => (
        <i key={i === m.i ? `${i}-${m.n}` : i} className={`${i < lives ? 'on' : ''}${i === m.i ? ` ${m.kind}` : ''}`}>♥</i>
      ))}
    </span>
  );
}
