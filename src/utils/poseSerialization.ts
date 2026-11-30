import { ArmatureState } from '../types/rig';

export const POSE_SAVE_FORMAT = 'bitruvius-pose';
export const POSE_SAVE_VERSION = 1;

export interface BitruviusPoseSave {
  format: typeof POSE_SAVE_FORMAT;
  version: typeof POSE_SAVE_VERSION;
  createdAt: string;
  armature: ArmatureState;
}

export function serializePose(armature: ArmatureState, pretty = true): string {
  const save: BitruviusPoseSave = {
    format: POSE_SAVE_FORMAT,
    version: POSE_SAVE_VERSION,
    createdAt: new Date().toISOString(),
    armature: structuredClone(armature),
  };
  return pretty ? JSON.stringify(save, null, 2) : JSON.stringify(save);
}

export function deserializePose(input: string): ArmatureState {
  const parsed: unknown = JSON.parse(input);
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid pose save');
  const save = parsed as Partial<BitruviusPoseSave>;
  if (save.format !== POSE_SAVE_FORMAT || save.version !== POSE_SAVE_VERSION) {
    throw new Error('Unsupported Bitruvius pose save format');
  }
  if (!save.armature || typeof save.armature !== 'object' || !save.armature.joints) {
    throw new Error('Pose save is missing armature data');
  }
  return structuredClone(save.armature);
}

export function serializeLottiePose(armature: ArmatureState): string {
  const keyframes = Object.fromEntries(
    Object.entries(armature.joints).map(([id, joint]) => [id, [joint.localAngle, joint.localAngle]])
  );
  return JSON.stringify({
    v: '5.7.0',
    fr: 24,
    ip: 0,
    op: 2,
    nm: 'Bitruvius Pose',
    meta: { source: POSE_SAVE_FORMAT, version: POSE_SAVE_VERSION },
    armature: { rootX: armature.rootX, rootY: armature.rootY, rootRotation: armature.rootRotation },
    joints: keyframes,
  }, null, 2);
}
