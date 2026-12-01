import type { Point2D } from '../types/rig';

export interface JointMagnetPart {
  key: string;
  parentKey?: string;
  center: Point2D;
  radius: number;
  parentCenter?: Point2D;
  parentRadius?: number;
}
export type JointMagnetOffsets = Record<string, Point2D>;

/** Exponential settling, in seconds. Only touching parent/child discs can acquire. */
export function settleJointMagnets(parts: JointMagnetPart[], previous: JointMagnetOffsets, dt: number): JointMagnetOffsets {
  const next: JointMagnetOffsets = {};
  const byKey = new Map(parts.map(part => [part.key, part]));
  const resolving = new Set<string>();
  const alpha = 1 - Math.exp(-Math.min(.05, Math.max(0, dt)) / .075);
  function resolve(part: JointMagnetPart): Point2D {
    if (next[part.key]) return next[part.key];
    if (resolving.has(part.key)) return { x: 0, y: 0 };
    resolving.add(part.key);
    const parent = part.parentKey ? byKey.get(part.parentKey) : undefined;
    const inherited = parent ? resolve(parent) : { x: 0, y: 0 };
    const old = previous[part.key] ?? { x: 0, y: 0 };
    let target = { x: inherited.x, y: inherited.y };
    if (part.parentCenter && parent) {
      // Test authored discs before correction: unrelated or separated parts never attract.
      const gap = Math.hypot(part.center.x - part.parentCenter.x, part.center.y - part.parentCenter.y);
      if (gap <= part.radius + (part.parentRadius ?? 0) + 1e-6) {
        target = { x: inherited.x + part.parentCenter.x - part.center.x,
          y: inherited.y + part.parentCenter.y - part.center.y };
      }
    }
    const x = old.x + (target.x - old.x) * alpha;
    const y = old.y + (target.y - old.y) * alpha;
    next[part.key] = { x: Math.abs(x-target.x)<.005 ? target.x : x,
      y: Math.abs(y-target.y)<.005 ? target.y : y };
    resolving.delete(part.key);
    return next[part.key];
  }
  for (const part of parts) resolve(part);
  return next;
}
