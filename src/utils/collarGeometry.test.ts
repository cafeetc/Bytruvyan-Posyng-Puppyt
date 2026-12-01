import test from 'node:test';
import assert from 'node:assert/strict';
import { COLLAR_INNER_SVG as inner, COLLAR_OUTER_SVG as outer, intersectCollarLinks } from './collarGeometry';
test('reference collar redistributes lengths without changing total reach',()=>{
 assert.ok(Math.abs(inner+outer-2*Math.hypot(49.5,2.5)*1.12)<1e-10);
 assert.ok(Math.abs(inner-outer-(Math.hypot(99,267)-272))<1e-10);
});
test('both collar lengths stay rigid through inner and outer tangency',()=>{
 for(const d of [inner-outer,inner-outer+.0001,50,inner+outer-.0001,inner+outer]) {
  const a={x:3,y:7},b={x:3+d,y:7};
  for(const fold of [-1,1] as const){const p=intersectCollarLinks(a,b,inner,outer,fold,{x:3,y:-80});assert.ok(p);
   assert.ok(Math.abs(Math.hypot(p.x-a.x,p.y-a.y)-inner)<1e-6);
   assert.ok(Math.abs(Math.hypot(p.x-b.x,p.y-b.y)-outer)<1e-6);
  }
 }
 assert.equal(intersectCollarLinks({x:0,y:0},{x:1000,y:0},inner,outer,1,{x:0,y:-1}),null);
});
test('the two folded branches converge at the reference crossover',()=>{
 const a={x:0,y:0},b={x:0,y:-(inner-outer)};
 const p=intersectCollarLinks(a,b,inner,outer,1,{x:0,y:-100})!;
 const q=intersectCollarLinks(a,b,inner,outer,-1,{x:0,y:-100})!;
 assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<1e-5);
});

test('base rig renders both collar links to their sockets through swivel crossover',async()=>{
 const {computeArmature,createPosePreset,applyAffine}=await import('./kinematics');
 for(const rotation of [-65,0,65])for(const angle of [-16,-10,0,10,30,48]){
  const state=createPosePreset('tpose');state.rootRotation=rotation;
  state.joints.swivelR.localAngle=angle;state.joints.swivelL.localAngle=-angle;
  const j=computeArmature(state);
  for(const side of ['R','L'] as const)for(const [id,length] of [[`brace${side}`,inner],[`clavOuter${side}`,outer]] as const){
   const bone=j[id],tip=applyAffine(bone.boneMatrix,...bone.spec.restTip!);
   assert.ok(Math.hypot(tip.x-bone.endX,tip.y-bone.endY)<1e-6,`${id} painted endpoint misses socket at ${rotation}/${angle}`);
   assert.ok(Math.abs(Math.hypot(bone.endX-bone.x,bone.endY-bone.y)-length*.85)<1e-6);
  }
 }
});

test('collar geometry is invariant under device-independent scale, rotation and translation',()=>{
 const a={x:0,y:0},b={x:55,y:-25},hint={x:0,y:-200};
 const original=intersectCollarLinks(a,b,inner,outer,1,hint)!;
 for(const scale of [.25,.85,1,2,4])for(const angle of [-2,0,1.3]){
  const c=Math.cos(angle),s=Math.sin(angle);
  const map=(p:{x:number;y:number})=>({x:500+scale*(c*p.x-s*p.y),y:300+scale*(s*p.x+c*p.y)});
  const solved=intersectCollarLinks(map(a),map(b),inner*scale,outer*scale,1,map(hint))!;
  const expected=map(original);
  assert.ok(Math.hypot(solved.x-expected.x,solved.y-expected.y)<1e-6);
 }
});
