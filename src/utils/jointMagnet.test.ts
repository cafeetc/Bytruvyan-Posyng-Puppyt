import test from 'node:test';
import assert from 'node:assert/strict';
import { settleJointMagnets, type JointMagnetPart } from './jointMagnet';
const parent: JointMagnetPart = { key:'parent', center:{x:0,y:0}, radius:5 };
const child: JointMagnetPart = { key:'child', parentKey:'parent', center:{x:8,y:0}, radius:3,
  parentCenter:{x:0,y:0},parentRadius:5 };
test('edge contact gently acquires and converges on parent center',()=>{
  let offsets=settleJointMagnets([parent,child],{},1/60);
  assert.ok(offsets.child.x<0 && offsets.child.x>-8);
  for(let i=0;i<90;i++)offsets=settleJointMagnets([parent,child],offsets,1/60);
  assert.equal(offsets.child.x,-8);
  assert.equal(offsets.child.y,0);
});
test('separated joints do not attract and existing corrections release gently',()=>{
  const far={...child,center:{x:8.1,y:0}};
  assert.equal(settleJointMagnets([parent,far],{},1/60).child.x,0);
  const result=settleJointMagnets([parent,far],{child:{x:-8,y:0}},1/60);
  assert.ok(result.child.x>-8 && result.child.x<0);
});
test('parent correction carries down the hierarchy, independent of node ordering',()=>{
  const grandchild={...child,key:'grandchild',parentKey:'child',center:{x:20,y:0},parentCenter:{x:20,y:0}};
  let result={};
  for(let i=0;i<90;i++)result=settleJointMagnets([grandchild,child,parent],result,1/60);
  assert.equal((result as Record<string,{x:number}>).grandchild.x,-8);
});
