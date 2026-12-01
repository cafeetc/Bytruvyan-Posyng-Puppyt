import type { Point2D } from '../types/rig';
// Reference FK HTML: unchanged total collar reach, unequal links meet at the crossover.
const half = Math.hypot(49.5, 2.5) * 1.12;
const difference = Math.hypot(99,267) - 272;
export const COLLAR_INNER_SVG = half + difference/2;
export const COLLAR_OUTER_SVG = half - difference/2;

/** Circle-circle intersection with explicit infeasibility; never stretches either link. */
export function intersectCollarLinks(a: Point2D, b: Point2D, inner: number, outer: number,
  foldSign: 1|-1, upHint: Point2D) {
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
  if (d < 1e-9 || d > inner+outer+1e-6 || d < Math.abs(inner-outer)-1e-6) return null;
  const ux=dx/d,uy=dy/d;
  const along=(inner*inner-outer*outer+d*d)/(2*d);
  const h=Math.sqrt(Math.max(0,inner*inner-along*along));
  const sign=(-uy*(upHint.x-a.x)+ux*(upHint.y-a.y))>=0 ? 1 : -1;
  return {x:a.x+along*ux-foldSign*sign*h*uy,y:a.y+along*uy+foldSign*sign*h*ux};
}
