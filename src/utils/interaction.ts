export type PoseInteractionMode = 'ik' | 'fk';

export function classifyPoseInteraction(shiftKey: boolean): PoseInteractionMode {
  return shiftKey ? 'fk' : 'ik';
}
