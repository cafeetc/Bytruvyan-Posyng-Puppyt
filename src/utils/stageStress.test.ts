import assert from 'node:assert/strict';
import test from 'node:test';
import { createPoseEngine, DEFAULT_CANVAS_ORIGIN as origin } from '../engine/PoseEngine';
import { computeArmature, solveCompensatedLegIK, solveFaceplateLookIK, solveFingerLaserPointIK } from './kinematics';

test('faceplate sweeps retain grounded ankles and toe orientation through full charge', () => {
  const engine = createPoseEngine();
  const { computedJoints: rest, constraints, pose } = engine.getSnapshot();
  let maxDrift = 0;
  for (const radius of [0, 1, 40, 320, 2400]) {
    for (let i = 0; i < 48; i++) {
      const angle = i * (Math.PI / 24);
      const next = solveFaceplateLookIK(pose.armature, rest.lip.x + radius * Math.cos(angle),
        rest.lip.y + radius * Math.sin(angle), origin, undefined, { groundY: constraints.groundY });
      const joints = computeArmature(next, origin);
      for (const id of ['footR', 'toeR', 'footL', 'toeL'] as const) {
        maxDrift = Math.max(maxDrift, Math.hypot(joints[id].x - rest[id].x, joints[id].y - rest[id].y));
      }
    }
  }
  assert.ok(maxDrift < 0.25, `Foot drift ${maxDrift} world pixels`);
});

test('bilateral laser sweeps cross the left horizon continuously and preserve foot contacts', () => {
  const { pose, computedJoints: rest } = createPoseEngine().getSnapshot();
  for (const solver of ['analytical', 'fabrik', 'ccd'] as const) {
    for (const side of ['R', 'L'] as const) {
      const tip = `fingerTip${side}` as const;
      const shoulder = rest[`humerus${side}`];
      for (const constrainLimits of [true, false]) {
        const sweep = [-0.001, 0.001].map(y =>
          solveFingerLaserPointIK(pose.armature, tip, shoulder.x - 900, shoulder.y + y,
            origin, { solver, constrainLimits }));
        for (const id of ['lumbar', 'thorax', 'neck'] as const) {
          assert.ok(Math.abs(sweep[0].joints[id].localAngle - sweep[1].joints[id].localAngle) < 0.01);
        }
        for (const sidePose of sweep) {
          const computed = computeArmature(sidePose, origin);
          for (const id of ['footL', 'footR'] as const) assert.deepEqual(computed[id], rest[id]);
          assert.ok(Object.values(computed).every(j => j.boneMatrix.every(Number.isFinite)));
        }
      }
    }
  }
});

test('dragging either ankle or toe keeps an anchored root and the opposite foot fixed', () => {
  const { pose, computedJoints: rest } = createPoseEngine().getSnapshot();
  for (const id of ['footR', 'toeR', 'footL', 'toeL'] as const) {
    const support = id.endsWith('L') ? 'footR' : 'footL';
    for (let i = 0; i < 32; i++) {
      const next = solveCompensatedLegIK(pose.armature, id,
        rest[id].x + 1200 * Math.cos(i), rest[id].y + 1200 * Math.sin(i), origin);
      assert.equal(next.rootX, pose.armature.rootX);
      assert.equal(next.rootY, pose.armature.rootY);
      const joint = computeArmature(next, origin)[support];
      assert.equal(joint.x, rest[support].x);
      assert.equal(joint.y, rest[support].y);
    }
  }
});
