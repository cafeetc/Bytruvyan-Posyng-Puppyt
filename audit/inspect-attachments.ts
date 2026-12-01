import fs from 'node:fs';
import { computeArmature, applyAffine } from '../src/utils/kinematics';
import { JOINT_SPEC_MAP } from '../src/data/digitalRig';
import type { ArmatureState,JointId } from '../src/types/rig';
const finding=JSON.parse(fs.readFileSync('audit/taffy-neck-separation-capture.json','utf8'));
const state=finding.actual as ArmatureState, joints=computeArmature(state);
for(const id of ['lumbar','swivelR','swivelL','neck','braceR','braceL'] as JointId[]){
 const spec=JOINT_SPEC_MAP[id],parent=joints[spec.parentId!];
 const expected=applyAffine(parent.boneMatrix,...spec.restPivot);
 console.log(id,{actual:{x:joints[id].x,y:joints[id].y},expected,gap:Math.hypot(joints[id].x-expected.x,joints[id].y-expected.y)});
}
console.log('neck gap to thorax',Math.hypot(joints.neck.x-joints.thorax.x,joints.neck.y-joints.thorax.y));
