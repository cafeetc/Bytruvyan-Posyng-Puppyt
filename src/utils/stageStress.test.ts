import assert from 'node:assert/strict';
import test from 'node:test';
import { createPoseEngine, DEFAULT_CANVAS_ORIGIN as origin } from '../engine/PoseEngine';
import {
  applyDigitSeparationCoupling,
  applyUngroundedFootOrientation,
  captureLimbBends, solveJointIK, computeArmature,
  getGroundContactPin,
  shortestAngleDelta,
  solveCompensatedLegIK,
  solveFaceplateLookIK,
  solveFingerLaserPointIK,
  solvePressurePlateContact,
} from './kinematics';
import { DEFAULT_STAGE_ZOOM } from './proportions';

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

test('pickup bend survives extension and return on both sides in both limb solvers', () => {
  const { pose } = createPoseEngine().getSnapshot();
  for (const side of ['L','R'] as const) for (const end of ['hand','foot'] as const) {
    const root = end === 'hand' ? `humerus${side}` as const : `femur${side}` as const;
    const mid = end === 'hand' ? `forearm${side}` as const : `shin${side}` as const;
    const id = `${end}${side}` as const;
    for (const angle of [-55,55]) for (const solver of ['analytical','fabrik'] as const) {
      const start = structuredClone(pose.armature);
      start.joints[mid].localAngle = angle;
      const joints = computeArmature(start, origin);
      const bends = captureLimbBends(joints);
      assert.ok(bends[root]);
      const dx = joints[id].x-joints[root].x, dy = joints[id].y-joints[root].y;
      let current = start;
      for (const reach of [1.3, 1.05, 0.95, 0.8]) {
        current = solveJointIK(current, id, joints[root].x+dx*reach, joints[root].y+dy*reach,
          origin, { solver, bends, softDamp: false });
      }
      assert.equal(captureLimbBends(computeArmature(current, origin))[root], bends[root], solver + id);
    }
  }
});

test('free pelvis yields to a captured stance on either side with anatomical limits', () => {
  const { pose, computedJoints: rest, constraints } = createPoseEngine().getSnapshot();
  for (const side of ['L', 'R'] as const) {
    const id = `foot${side}` as const, other = side === 'L' ? 'R' : 'L';
    const pin = getGroundContactPin(rest[`foot${other}`], rest[`toe${other}`], constraints.groundY, other);
    for (const distance of [15, 140, 450]) {
      const next = solveCompensatedLegIK({ ...pose.armature, isAnchorPinned: false }, id,
        rest[id].x + distance, rest[id].y - distance, origin,
        { groundY: constraints.groundY, stance: pin, constrainLimits: true });
      const joints = computeArmature(next, origin);
      for (const contact of [`foot${other}`, `toe${other}`] as const)
        assert.ok(Math.hypot(joints[contact].x-rest[contact].x, joints[contact].y-rest[contact].y) <= 0.25);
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

test('ground commits publish the contact pose with its height and T-pose preserves the raised ground', () => {
  const engine = createPoseEngine();
  const original = engine.getSnapshot();
  const height = original.constraints.groundY - 40;
  const snapshots: ReturnType<typeof engine.getSnapshot>[] = [];
  const unsubscribe = engine.subscribe(snapshot => snapshots.push(snapshot));
  snapshots.length = 0;

  const raised = engine.setGroundPressurePlate(height);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].constraints.pressurePlateY, height);
  assert.ok(Math.abs(snapshots[0].computedJoints.footR.y - height) < 1.5);

  const repeat = solvePressurePlateContact(raised.pose.armature, height, origin, { startGroundY: height });
  assert.equal(repeat.armature, raised.pose.armature);

  engine.resetToTPose();
  assert.equal(engine.getConstraints().pressurePlateY, height);
  assert.ok(Math.abs(engine.getSnapshot().computedJoints.footR.y - height) < 1.5);
  engine.commitPressurePlate(original.pose.armature, original.constraints.pressurePlateY);
  assert.equal(engine.getSnapshot().constraints.pressurePlateY, undefined);
  assert.equal(engine.getArmature(), original.pose.armature);
  unsubscribe();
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

test('a small finger drag does not snap an already overextended thumb', () => {
  const base = createPoseEngine().getArmature();
  const posed = { ...base, joints: { ...base.joints, thumbR: { ...base.joints.thumbR, localAngle: -173 } } };
  const next = applyDigitSeparationCoupling(posed, 'fingerR', 1, { bypassLimits: true });
  assert.equal(next.joints.fingerR.localAngle, 1);
  assert.ok(Math.abs(shortestAngleDelta(-173, next.joints.thumbR.localAngle)) <= 2);
});

test('default stage zoom is 35% and ungrounded feet point toward origin or hang gravitationally when shift held or snapback disabled', () => {
  assert.equal(DEFAULT_STAGE_ZOOM, 0.35);

  const { pose, constraints, computedJoints: rest } = createPoseEngine().getSnapshot();

  // Grounded rest feet stay flat on groundY in both modes
  const restDefault = applyUngroundedFootOrientation(pose.armature, origin, {
    snapbackEnabled: true,
    shiftHeld: false,
    groundY: constraints.groundY,
  });
  const restGravity = applyUngroundedFootOrientation(pose.armature, origin, {
    snapbackEnabled: false,
    shiftHeld: true,
    groundY: constraints.groundY,
  });
  assert.equal(restDefault, pose.armature);
  assert.equal(restGravity, pose.armature);

  // Lift right leg above ground
  const lifted = solveCompensatedLegIK(pose.armature, 'footR', rest.footR.x - 60, rest.footR.y - 260, origin, {
    groundY: constraints.groundY,
  });

  // Default (snapback enabled, Shift not held): lifted right foot points toward origin; grounded left foot stays flat
  const towardOrigin = applyUngroundedFootOrientation(lifted, origin, {
    snapbackEnabled: true,
    shiftHeld: false,
    groundY: constraints.groundY,
  });
  const originComp = computeArmature(towardOrigin, origin);
  const expectedOriginDeg =
    (Math.atan2(origin.y - originComp.footR.y, origin.x - originComp.footR.x) * 180) / Math.PI;
  assert.ok(
    Math.abs(shortestAngleDelta(originComp.footR.worldAngle, expectedOriginDeg)) < 0.25,
    `Expected footR to point toward origin (${expectedOriginDeg.toFixed(1)}°), got ${originComp.footR.worldAngle.toFixed(1)}°`
  );
  assert.equal(towardOrigin.joints.footL.localAngle, lifted.joints.footL.localAngle);

  // Shift held: ignores origin and hangs gravitationally (+90° down)
  const shiftGravity = applyUngroundedFootOrientation(lifted, origin, {
    snapbackEnabled: true,
    shiftHeld: true,
    groundY: constraints.groundY,
  });
  const shiftComp = computeArmature(shiftGravity, origin);
  assert.ok(
    Math.abs(shortestAngleDelta(shiftComp.footR.worldAngle, 90)) < 0.25,
    `Expected Shift gravity hang (+90°), got ${shiftComp.footR.worldAngle.toFixed(1)}°`
  );

  // Snapback disabled (without Shift): ignores origin and hangs gravitationally (+90° down)
  const noSnapGravity = applyUngroundedFootOrientation(lifted, origin, {
    snapbackEnabled: false,
    shiftHeld: false,
    groundY: constraints.groundY,
  });
  const noSnapComp = computeArmature(noSnapGravity, origin);
  assert.ok(
    Math.abs(shortestAngleDelta(noSnapComp.footR.worldAngle, 90)) < 0.25,
    `Expected snapback-off gravity hang (+90°), got ${noSnapComp.footR.worldAngle.toFixed(1)}°`
  );
});

