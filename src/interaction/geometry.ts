import type { Point2D } from '../types/rig';
export const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
export function segmentDistance(point: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return distance(point, { x: a.x + t * dx, y: a.y + t * dy });
}
/** Circle/rectangle area intersection, evaluated in world coordinates, independent of zoom. */
export function circleRectOverlap(center: Point2D, radius: number, rect: { x: number; y: number; width: number; height: number }): number {
  // Midpoint integration is deterministic and bounded; only used for two intro targets.
  const steps = 128, left = Math.max(rect.x, center.x - radius), right = Math.min(rect.x + rect.width, center.x + radius);
  if (right <= left) return 0;
  const dx = (right - left) / steps;
  let area = 0;
  for (let i = 0; i < steps; i++) {
    const x = left + (i + .5) * dx, half = Math.sqrt(Math.max(0, radius * radius - (x - center.x) ** 2));
    area += Math.max(0, Math.min(rect.y + rect.height, center.y + half) - Math.max(rect.y, center.y - half)) * dx;
  }
  return area / (rect.width * rect.height);
}
export const JUMP_FRAME_MS = 1000 / 24;
export const JUMP_DURATION_MS = JUMP_FRAME_MS * 8;
/** Williams, The Animator's Survival Kit, “Timing and spacing” and “Weight on a jump”.
 * Our authored parabola/height and eight-frame duration are project choices, not Williams formulas.
 * Rigid plates keep their lengths; weight is communicated by spacing and contact. */
export function jumpOffset(elapsed: number, height: number): number {
  const t = Math.max(0, Math.min(1, elapsed / JUMP_DURATION_MS));
  return t === 0 || t === 1 ? 0 : -4 * height * t * (1 - t);
}
export function isJumpArmed(loin: Point2D, groundY: number, shinLength: number): boolean {
  return loin.y <= groundY && groundY - loin.y < shinLength && shinLength > 0;
}
export function editableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, button, [contenteditable="true"]'));
}
