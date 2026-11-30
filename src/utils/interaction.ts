export type PoseInteractionMode = 'ik' | 'fk';

import type { ComputedJoint, JointId, Point2D } from '../types/rig';
import type { PencilStroke } from './pencilStrokes';

export function classifyPoseInteraction(shiftKey: boolean): PoseInteractionMode {
  return shiftKey ? 'fk' : 'ik';
}

export function findNearestJointId(
  point: Point2D,
  joints: Record<JointId, ComputedJoint>
): JointId | null {
  let nearest: JointId | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const [id, joint] of Object.entries(joints) as [JointId, ComputedJoint][]) {
    const distance = Math.hypot(point.x - joint.x, point.y - joint.y);
    if (distance < nearestDistance) {
      nearest = id;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export type AnatomicalZoomRegion =
  | 'waist-pivot'
  | 'faceplate'
  | 'handR'
  | 'handL'
  | 'feet';

/**
 * Anatomical Zoom Rule:
 * - Directly hovering on waist -> zoom to the pivot between upper and lower (lumbar/pelvis).
 * - Above waist -> zoom toward nearest hand (handR or handL) or the faceplate (lip).
 * - Below waist -> zoom toward feet (ankleR, ankleL, or feet midpoint).
 */
export function computeAnatomicalZoomTarget(options: {
  cursorWorld: Point2D;
  computedJoints: Record<JointId, ComputedJoint>;
  waistHoverThresholdPx?: number;
}): {
  target: Point2D;
  region: AnatomicalZoomRegion;
} {
  const { cursorWorld, computedJoints, waistHoverThresholdPx = 45 } = options;
  const waist = computedJoints.lumbar ?? computedJoints.pelvis;
  const distWaist = Math.hypot(cursorWorld.x - waist.x, cursorWorld.y - waist.y);

  // Directly hovering on the waist: pivot between upper and lower
  if (distWaist <= waistHoverThresholdPx) {
    return {
      target: { x: waist.x, y: waist.y },
      region: 'waist-pivot',
    };
  }

  // Above waist: nearest hand or faceplate
  if (cursorWorld.y < waist.y) {
    const lip = computedJoints.lip;
    const handR = computedJoints.handR;
    const handL = computedJoints.handL;
    const candidates = [
      {
        point: { x: lip.x, y: lip.y },
        region: 'faceplate' as const,
        dist: Math.hypot(cursorWorld.x - lip.x, cursorWorld.y - lip.y),
      },
      {
        point: { x: handR.x, y: handR.y },
        region: 'handR' as const,
        dist: Math.hypot(cursorWorld.x - handR.x, cursorWorld.y - handR.y),
      },
      {
        point: { x: handL.x, y: handL.y },
        region: 'handL' as const,
        dist: Math.hypot(cursorWorld.x - handL.x, cursorWorld.y - handL.y),
      },
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    return {
      target: candidates[0].point,
      region: candidates[0].region,
    };
  }

  // Below waist: zoom toward feet
  const footR = computedJoints.footR ?? computedJoints.toeR;
  const footL = computedJoints.footL ?? computedJoints.toeL;
  const distR = footR ? Math.hypot(cursorWorld.x - footR.x, cursorWorld.y - footR.y) : Number.POSITIVE_INFINITY;
  const distL = footL ? Math.hypot(cursorWorld.x - footL.x, cursorWorld.y - footL.y) : Number.POSITIVE_INFINITY;
  const nearestFoot = distR <= distL ? (footR ?? footL) : (footL ?? footR);
  const target = nearestFoot ? { x: nearestFoot.x, y: nearestFoot.y } : { x: waist.x, y: waist.y + 300 };

  return {
    target,
    region: 'feet',
  };
}

/**
 * Secret Eraser Mode: removes strokes or segments within radius of the eraser point.
 */
export function erasePencilStrokesNearPoint(
  strokes: readonly PencilStroke[],
  erasePoint: Point2D,
  radiusPx = 24
): PencilStroke[] {
  const r2 = radiusPx * radiusPx;
  const nextStrokes: PencilStroke[] = [];

  for (const stroke of strokes) {
    // Check if any point in stroke is within radius
    const hasHit = stroke.points.some(
      (p) => (p.x - erasePoint.x) ** 2 + (p.y - erasePoint.y) ** 2 <= r2
    );
    if (!hasHit) {
      nextStrokes.push(stroke);
      continue;
    }

    // Split or filter stroke points outside radius
    const remainingPoints = stroke.points.filter(
      (p) => (p.x - erasePoint.x) ** 2 + (p.y - erasePoint.y) ** 2 > r2
    );
    if (remainingPoints.length > 1) {
      nextStrokes.push({
        ...stroke,
        points: remainingPoints,
      });
    }
  }

  return nextStrokes;
}

