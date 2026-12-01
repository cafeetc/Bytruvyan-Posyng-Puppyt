import test from 'node:test';
import assert from 'node:assert/strict';
import finding from '../../audit/taffy-neck-separation-capture.json';
import { computeArmature, createPosePreset } from './kinematics';
import { auditJointAttachments } from './attachmentAudit';
import type { ArmatureState } from '../types/rig';

test('recorded TAFFY neck translation cannot detach the navel or collars',()=>{
  const joints=computeArmature(finding.actual as ArmatureState);
  assert.deepEqual(auditJointAttachments(joints),[]);
  assert.ok(Math.hypot(joints.neck.x-joints.thorax.x,joints.neck.y-joints.thorax.y)<1e-6);
});
test('neck/spine attachments remain closed through rotation, scale, lift and old magnet offsets',()=>{
  for(const angle of [-65,0,65]) {
    const state=createPosePreset('tpose');
    state.rootRotation=angle; state.joints.lumbar.localAngle=angle/2;
    state.joints.thorax.localAngle=angle/3;state.joints.neck.localAngle=angle/2;
    state.joints.lumbar.scaleLength=1.2;
    state.neckLift=23; state.neckCollarSeparation={x:60,y:-40};
    state.shoulderSwivelSeparation={x:-20,y:30};
    const joints=computeArmature(state);
    assert.deepEqual(auditJointAttachments(joints),[]);
    assert.ok(Math.hypot(joints.neck.x-joints.thorax.x,joints.neck.y-joints.thorax.y)<1e-6);
  }
});
test('attachment detector records the first detached joint with exact coordinates',()=>{
  const joints=computeArmature(createPosePreset('tpose'));
  joints.swivelR={...joints.swivelR,x:joints.swivelR.x+8};
  const faults=auditJointAttachments(joints);
  assert.equal(faults[0].jointId,'swivelR');
  assert.equal(faults[0].parentId,'lumbar');
  assert.equal(faults[0].distance,8);
});

test('neck and head targets beyond reach leave the navel and closed collars attached', async()=>{
  const { solveJointIK }=await import('./kinematics');
  let state=createPosePreset('tpose');
  for(const id of ['neck','head','neck','head'] as const) {
    const before=computeArmature(state);
    state=solveJointIK(state,id,before[id].x+400,before[id].y-800,{x:0,y:0},{constrainLimits:true});
    const joints=computeArmature(state);
    assert.deepEqual(auditJointAttachments(joints),[]);
    assert.ok(Math.hypot(joints.neck.x-joints.thorax.x,joints.neck.y-joints.thorax.y)<1e-6);
    for(const side of ['R','L'] as const) {
      const inner=joints[`brace${side}`],outer=joints[`clavOuter${side}`],socket=joints[`acromion${side}`];
      assert.ok(Math.hypot(inner.endX-outer.x,inner.endY-outer.y)<1e-6);
      assert.ok(Math.hypot(outer.endX-socket.x,outer.endY-socket.y)<1e-6);
    }
  }
});

test('attachment audit catches a painted collar tip missing its computed socket',()=>{
 const joints=computeArmature(createPosePreset('tpose'));
 const matrix=[...joints.clavOuterR.boneMatrix] as [number,number,number,number,number,number];
 matrix[4]+=5;joints.clavOuterR={...joints.clavOuterR,boneMatrix:matrix};
 assert.ok(auditJointAttachments(joints).some(fault=>fault.jointId==='clavOuterR'&&Math.abs(fault.distance-5)<1e-6));
});
