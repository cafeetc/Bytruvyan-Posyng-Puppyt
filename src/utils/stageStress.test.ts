import assert from 'node:assert/strict';
import test from 'node:test';
import { createPoseEngine, DEFAULT_CANVAS_ORIGIN as origin } from '../engine/PoseEngine';
import {
  applyDigitSeparationCoupling,
  computeArmature,
  getGroundContactPin,
  shortestAngleDelta,
  solveCompensatedLegIK,
  solveFaceplateLookIK,
  solveFingerLaserPointIK,
  solvePressurePlateContact,
} from './kinematics';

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

test('shifting ground moves ankle anchors first with level feet, and hands toe control only after ankle leaves ground', () => {
  const engine = createPoseEngine();
  const { pose, constraints, computedJoints: rest } = engine.getSnapshot();

  // At rest groundY, ankle anchor owns weight absorption even though toe is close by
  const restPinR = getGroundContactPin(rest.footR, rest.toeR, constraints.groundY, 'R');
  assert.equal(restPinR.controlJoint, 'ankle');
  assert.equal(restPinR.jointId, 'footR');
  assert.ok((restPinR.weightAbsorption ?? 0) > 0.9);

  // Shifting ground UP 40px drives ankle anchors first while keeping feet level
  const raised = solvePressurePlateContact(pose.armature, constraints.groundY - 40, origin, {
    startGroundY: constraints.groundY,
  });
  const raisedJoints = computeArmature(raised.armature, origin);
  assert.ok(Math.abs(raisedJoints.footR.y - raised.pressurePlateY) < 1.5);
  assert.ok(Math.abs(raisedJoints.footL.y - raised.pressurePlateY) < 1.5);
  assert.ok(Math.abs(raisedJoints.footR.worldAngle - rest.footR.worldAngle) < 1.5);
  const raisedPinR = getGroundContactPin(raisedJoints.footR, raisedJoints.toeR, raised.pressurePlateY, 'R');
  assert.equal(raisedPinR.controlJoint, 'ankle');

  // Shifting ground DOWN past leg reach leaves ankle ungrounded while toe absorbs weight
  const lowered = solvePressurePlateContact(pose.armature, constraints.groundY + 20, origin, {
    startGroundY: constraints.groundY,
  });
  const loweredJoints = computeArmature(lowered.armature, origin);
  assert.ok(Math.abs(loweredJoints.footR.y - lowered.pressurePlateY) > 12);
  const loweredPinR = getGroundContactPin(loweredJoints.footR, loweredJoints.toeR, lowered.pressurePlateY, 'R');
  assert.equal(loweredPinR.controlJoint, 'toe');
  assert.equal(loweredPinR.jointId, 'toeR');
  assert.equal(loweredPinR.ankleWeightAbsorption, 0);
  assert.ok((loweredPinR.toeWeightAbsorption ?? 0) > 0.5);
});

test('thumb and finger mutually couple past 90 degrees of separation', () => {
  const base = createPoseEngine().getArmature();

  // Thumb driven past 90° pulls finger along
  const thumbDriven = applyDigitSeparationCoupling(base, 'thumbR', 130, { bypassLimits: true });
  const sep1 = Math.abs(shortestAngleDelta(thumbDriven.joints.fingerR.localAngle, thumbDriven.joints.thumbR.localAngle));
  assert.ok(sep1 <= 90.01, `Expected <=90° separation when thumb drives finger, got ${sep1}`);
  assert.ok(Math.abs(thumbDriven.joints.fingerR.localAngle - base.joints.fingerR.localAngle) > 35);

  // Symmetrically, finger driven independently past 90° pulls thumb along
  const fingerDriven = applyDigitSeparationCoupling(base, 'fingerR', 120, { bypassLimits: true });
  const sep2 = Math.abs(shortestAngleDelta(fingerDriven.joints.thumbR.localAngle, fingerDriven.joints.fingerR.localAngle));
  assert.ok(sep2 <= 90.01, `Expected <=90° separation when finger drives thumb, got ${sep2}`);
  assert.ok(Math.abs(fingerDriven.joints.thumbR.localAngle - base.joints.thumbR.localAngle) > 35);
});
