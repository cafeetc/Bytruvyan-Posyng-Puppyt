import { Point2D } from '../types/rig';
import { desaturateHex } from './colorPalette';

export type PencilSide = 'R' | 'L';

export type PencilStopTuple = readonly [string, string, string];

export interface PencilStroke {
  id: string;
  side: PencilSide;
  stops: PencilStopTuple;
  points: Point2D[];
  createdAt: number;
}

export const PENCIL_STORAGE_KEY = 'bitruvius.pencilStrokes.v1';

/**
 * Screen-left arm is anatomical Right ('R'): purple -> green -> dark purple.
 * Screen-right arm is anatomical Left ('L'): complementary green -> purple -> dark green.
 */
export const PENCIL_LEFT_STOPS: PencilStopTuple = ['#A855F7', '#22C55E', '#3B0764'];
export const PENCIL_RIGHT_STOPS: PencilStopTuple = ['#22C55E', '#A855F7', '#14532D'];

export const PENCIL_LEAVE_HAND_THRESHOLD_PX = 14;
export const PENCIL_MIN_POINT_STEP_PX = 3;

export function getPencilPaletteForSide(side: PencilSide): PencilStopTuple {
  return side === 'R' ? PENCIL_LEFT_STOPS : PENCIL_RIGHT_STOPS;
}

export function resolvePencilDisplayStops(
  stops: PencilStopTuple,
  greyscaleMode: boolean,
  isActivelyDrawing = false
): PencilStopTuple {
  if (!greyscaleMode || isActivelyDrawing) {
    return stops;
  }
  return [
    desaturateHex(stops[0], 0.34),
    desaturateHex(stops[1], 0.34),
    desaturateHex(stops[2], 0.34),
  ];
}

export function hasLaserLeftHand(
  tipPos: Point2D,
  cursorPos: Point2D,
  isPinnedOutsideCircle: boolean,
  leaveThresholdPx: number = PENCIL_LEAVE_HAND_THRESHOLD_PX
): boolean {
  if (isPinnedOutsideCircle) return true;
  return Math.hypot(cursorPos.x - tipPos.x, cursorPos.y - tipPos.y) >= leaveThresholdPx;
}

export function appendPencilPoint(
  strokes: readonly PencilStroke[],
  activeStrokeId: string,
  side: PencilSide,
  point: Point2D,
  minStepPx: number = PENCIL_MIN_POINT_STEP_PX,
  nowMs: number = Date.now()
): PencilStroke[] {
  const cleanPoint: Point2D = {
    x: Number(point.x.toFixed(2)),
    y: Number(point.y.toFixed(2)),
  };
  const idx = strokes.findIndex((s) => s.id === activeStrokeId);
  if (idx === -1) {
    const created: PencilStroke = {
      id: activeStrokeId,
      side,
      stops: getPencilPaletteForSide(side),
      points: [cleanPoint],
      createdAt: nowMs,
    };
    return [...strokes, created];
  }

  const existing = strokes[idx];
  const last = existing.points[existing.points.length - 1];
  if (last && Math.hypot(cleanPoint.x - last.x, cleanPoint.y - last.y) < minStepPx) {
    return strokes as PencilStroke[];
  }

  const nextStroke: PencilStroke = {
    ...existing,
    points: [...existing.points, cleanPoint],
  };
  const copy = [...strokes];
  copy[idx] = nextStroke;
  return copy;
}

export function buildStrokePathD(points: readonly Point2D[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(2)} ${p.y.toFixed(2)} L ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }
  const cmds: string[] = [`M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`];
  for (let i = 1; i < points.length; i++) {
    cmds.push(`L ${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}`);
  }
  return cmds.join(' ');
}

function isValidPoint(value: unknown): value is Point2D {
  if (!value || typeof value !== 'object') return false;
  const pt = value as Record<string, unknown>;
  return typeof pt.x === 'number' && Number.isFinite(pt.x) && typeof pt.y === 'number' && Number.isFinite(pt.y);
}

export function parsePencilStrokes(raw: string | null | undefined): PencilStroke[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: PencilStroke[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const side: PencilSide | null = obj.side === 'R' || obj.side === 'L' ? obj.side : null;
      if (!side || typeof obj.id !== 'string' || !Array.isArray(obj.points)) continue;
      const validPoints = obj.points.filter(isValidPoint).map((p) => ({ x: p.x, y: p.y }));
      if (validPoints.length === 0) continue;
      out.push({
        id: obj.id,
        side,
        stops: getPencilPaletteForSide(side),
        points: validPoints,
        createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : 0,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function loadPencilStrokes(storage?: Pick<Storage, 'getItem'> | null): PencilStroke[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return [];
    return parsePencilStrokes(store.getItem(PENCIL_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function savePencilStrokes(
  strokes: readonly PencilStroke[],
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    store.setItem(PENCIL_STORAGE_KEY, JSON.stringify(strokes));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}
