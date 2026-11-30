// Run with node --import tsx scripts/compare-reach.mjs /path/to/installed/solver
// Reference checkout: gkjohnson/closed-chain-ik-js at 3e01f7b.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PoseEngine } from '../src/engine/PoseEngine.ts';
const { Joint, Link, Goal, DOF, Solver } = await import(pathToFileURL(resolve(process.argv[2], 'src/core/index.js')));
const engine = new PoseEngine();
const rest = engine.getComputedJoints();
const ids = ['footR', 'footL', 'handR'];
const links = {};
const hinges = {};
const crossChest = process.argv.includes('--cross-chest');
const { computeArmature } = await import('../src/utils/kinematics.ts');
const initial = structuredClone(engine.getArmature());
const root = new Joint();
root.setDoF(DOF.X, DOF.Y);
root.setPosition(rest.pelvis.x / 100, rest.pelvis.y / 100, 0);
// Use stage-space rest offsets and planar hinges. Mechanical couplings require a separate adapter.
for (const [id, bone] of Object.entries(rest)) {
  const parent = bone.spec.parentId;
  const joint = parent ? new Joint() : root;
  if (parent) {
    joint.setPosition((bone.x-rest[parent].x)/100, (bone.y-rest[parent].y)/100, 0);
    if (!bone.spec.locked) {
      joint.setDoF(DOF.EZ);
      hinges[id] = joint;
      if (bone.spec.limits) {
        const [min,max] = bone.spec.limits;
        joint.setMinLimit(DOF.EZ,(min-bone.localAngle)*Math.PI/180);
        joint.setMaxLimit(DOF.EZ,(max-bone.localAngle)*Math.PI/180);
      }
    }
    links[parent].addChild(joint);
  }
  links[id] = new Link();
  joint.addChild(links[id]);
}
const goals = ids.map(id => {
  engine.togglePin(id);
  const goal = new Goal();
  goal.setGoalDoF(DOF.X, DOF.Y);
  goal.setPosition(rest[id].x/100,rest[id].y/100,0);
  goal.makeClosure(links[id]);
  return goal;
});
const solver = new Solver(root);
for (const mode of ['current', 'planar reference']) {
  let maxFoot = 0, maxHand = 0;
  const times = [];
  let projectedHand = 0, projectedFoot = 0, maxElbowStep = 0;
  let previousAngle = rest.forearmR.worldAngle - rest.humerusR.worldAngle;
  for (let frame=1; frame<=120; frame++) {
    const phase = frame*Math.PI/60;
    const t = (1 - Math.cos(phase)) / 2;
    const target = crossChest ? {
      x: rest.handR.x + t * (rest.acromionL.x - rest.handR.x),
      y: rest.handR.y + t * (rest.acromionL.y - rest.handR.y),
    } : {x:rest.handR.x+20*Math.sin(phase),y:rest.handR.y+15*(1-Math.cos(phase))};
    const start = performance.now();
    if (mode === 'current') engine.setPinTarget('handR',target);
    else {
      goals[2].setPosition(target.x/100,target.y/100,0);
      solver.solve();
    }
    times.push(performance.now()-start);
    let actual = engine.getComputedJoints();
    if (mode === 'planar reference') {
      const pose = structuredClone(initial);
      pose.isAnchorPinned = false;
      pose.rootX = rest.pelvis.x + 100 * root.getDoFValue(DOF.X);
      pose.rootY = rest.pelvis.y + 100 * root.getDoFValue(DOF.Y);
      for (const [id, hinge] of Object.entries(hinges)) {
        pose.joints[id].localAngle += hinge.getDoFValue(DOF.EZ) * 180 / Math.PI;
      }
      actual = computeArmature(pose, engine.getCanvasOrigin());
      projectedHand = Math.max(projectedHand, Math.hypot(actual.handR.x-target.x, actual.handR.y-target.y));
      for (const id of ['footR','footL']) {
        projectedFoot = Math.max(projectedFoot, Math.hypot(actual[id].x-rest[id].x, actual[id].y-rest[id].y));
      }
    }
    const angle = actual.forearmR.worldAngle - actual.humerusR.worldAngle;
    const delta = (angle - previousAngle) * Math.PI / 180;
    maxElbowStep = Math.max(maxElbowStep, Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) * 180 / Math.PI);
    previousAngle = angle;
    for (const id of ids) {
      const pos = new Float64Array(3);
      links[id].getWorldPosition(pos);
      const point = mode === 'current' ? engine.getJoint(id) : {x:100*pos[0],y:100*pos[1]};
      const want = id === 'handR' ? target : rest[id];
      const error = Math.hypot(point.x-want.x, point.y-want.y);
      if (id === 'handR') maxHand = Math.max(maxHand,error);
      else maxFoot = Math.max(maxFoot,error);
    }
  }
  console.log({mode,maxFoot,maxHand,maxElbowStep,...(mode === 'planar reference' && {projectedFoot,projectedHand}),p95UpdateMs:times.sort((a,b)=>a-b)[113]});
}
