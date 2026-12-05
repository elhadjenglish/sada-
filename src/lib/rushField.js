// Geometry of the falling-word field (pure, unit-tested). The look is in src/components/RushField.jsx.

/** Horizontal lane centre in % of the field: 23% / 50% / 77% for 3 lanes (unchanged). */
export const laneX = (lane, lanes = 3) => 50 + (lane - (lanes - 1) / 2) * 27;

/** Vertical offset in px for progress y (0 = top, 1 = ground). Same place as the old `top: calc(y*100% - y*52px)`. */
export const fallPx = (y, h) => y * (h - 52);
export const topCss = (y) => `calc(${y * 100}% - ${y * 52}px)`;

/** Where a word sits. Uses transform (no layout work per frame) once the field height is known. */
export function slotStyle(x, y, h) {
  return h > 0
    ? { left: `${x}%`, top: 0, transform: `translate3d(-50%, ${fallPx(y, h)}px, 0)` }
    : { left: `${x}%`, top: topCss(y), transform: 'translateX(-50%)' };
}

/** Size class for long words (unchanged thresholds). */
export const sizeCls = (text) => (text.length > 12 ? ' xl' : text.length > 9 ? ' long' : '');
