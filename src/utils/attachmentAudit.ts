import type { ComputedJoint, JointId } from '../types/rig';
import { applyAffine } from './kinematics';
import { JOINT_SPECS } from '../data/digitalRig';
const ATTACHMENTS: JointId[] = JOINT_SPECS.filter(spec => spec.parentId).map(spec => spec.id);
/** Checks mandatory mechanical attachment, independent of optional feedback or magnets. */
export function auditJointAttachments(joints: Record<JointId, ComputedJoint>, tolerance=.25) {
  const faults = ATTACHMENTS.flatMap(id => {
    const joint=joints[id], parentId=joint.spec.parentId;
    if (!parentId) return [];
    const expected=applyAffine(joints[parentId].boneMatrix,...joint.spec.restPivot);
    const distance=Math.hypot(joint.x-expected.x,joint.y-expected.y);
    return distance>tolerance ? [{jointId:id,parentId,distance,expected,actual:{x:joint.x,y:joint.y}}] : [];
  });
  // A computed socket can look closed while the painted fixed-length link misses it.
  for (const id of ['braceR','braceL','clavOuterR','clavOuterL'] as const) {
    const bone=joints[id];
    if (!bone.spec.restTip) continue;
    const actual=applyAffine(bone.boneMatrix,...bone.spec.restTip);
    const expected={x:bone.endX,y:bone.endY};
    const distance=Math.hypot(actual.x-expected.x,actual.y-expected.y);
    if(distance>tolerance)faults.push({jointId:id,parentId:bone.spec.parentId!,distance,expected,actual});
  }
  return faults;
}
