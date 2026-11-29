export type PoseInteractionMode = 'ik' | 'fk';

import type { ComputedJoint, JointId, Point2D } from '../types/rig';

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
