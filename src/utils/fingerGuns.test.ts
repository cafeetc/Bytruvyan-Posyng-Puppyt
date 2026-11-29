import assert from 'node:assert/strict';
import test from 'node:test';
import { createPoseEngine } from '../engine/PoseEngine';
import {
  REVOLVER_HAMMER_NOTCHES_DEG,
  computeNextHammerClickAction,
  computeRevolverHammerAngle,
  getThumbCockedDeg,
  isThumbEligibleForFingerGunHammer,
  stepHandHammerInertia,
} from './fingerGuns';

test('default thumb sits below finger and becomes hammer-eligible when moving beyond finger', () => {
  const base = createPoseEngine().getArmature();
  const cockedR = getThumbCockedDeg('R', base.joints.thumbR.localAngle, base.joints.fingerR.localAngle);
  const cockedL = getThumbCockedDeg('L', base.joints.thumbL.localAngle, base.joints.fingerL.localAngle);

  assert.equal(cockedR, -22.5);
  assert.equal(cockedL, -22.5);
  assert.equal(
    isThumbEligibleForFingerGunHammer('R', base.joints.thumbR.localAngle, base.joints.fingerR.localAngle),
    true
  );
  // Far downward rotation below rest (-65° vs -22.5° default) is not at default state
  assert.equal(isThumbEligibleForFingerGunHammer('R', -65, 0), false);
});

test('moving thumb beyond finger clicks crisply into discrete revolver hammer detents', () => {
  const r0 = computeRevolverHammerAngle({
    side: 'R',
    rawThumbLocalDeg: -10,
    fingerLocalDeg: 0,
  });
  assert.equal(r0.inHammerZone, false);
  assert.equal(r0.notchIndex, -1);

  const rNotch0 = computeRevolverHammerAngle({
    side: 'R',
    rawThumbLocalDeg: 14,
    fingerLocalDeg: 0,
  });
  assert.equal(rNotch0.inHammerZone, true);
  assert.equal(rNotch0.notchIndex, 0);
  assert.ok(Math.abs(rNotch0.nextThumbLocalAngle - REVOLVER_HAMMER_NOTCHES_DEG[0]) < 2);

  const rNotch2 = computeRevolverHammerAngle({
    side: 'R',
    rawThumbLocalDeg: 55,
    fingerLocalDeg: 0,
    previousNotchIndex: 1,
  });
  assert.equal(rNotch2.notchIndex, 2);
  assert.ok(Math.abs(rNotch2.nextThumbLocalAngle - REVOLVER_HAMMER_NOTCHES_DEG[2]) < 2);

  // Symmetrical opposite sign on screen-right (L)
  const lNotch2 = computeRevolverHammerAngle({
    side: 'L',
    rawThumbLocalDeg: -55,
    fingerLocalDeg: 0,
    previousNotchIndex: 1,
  });
  assert.equal(lNotch2.inHammerZone, true);
  assert.equal(lNotch2.notchIndex, 2);
  assert.ok(Math.abs(lNotch2.nextThumbLocalAngle - -REVOLVER_HAMMER_NOTCHES_DEG[2]) < 2);
});

test('clicking thumb in Finger Guns mode clicks hammer back notch-by-notch and fires back to rest from full cock', () => {
  const engine = createPoseEngine();
  let armature = engine.getArmature();

  // First click from rest cocks hammer back past finger
  const step1 = computeNextHammerClickAction({ side: 'R', armature });
  assert.equal(step1.didFireHammer, false);
  assert.ok(step1.nextThumbLocalAngle > 20);
  assert.ok(step1.handImpulseDeg < 0);

  armature = {
    ...armature,
    joints: {
      ...armature.joints,
      thumbR: { ...armature.joints.thumbR, localAngle: REVOLVER_HAMMER_NOTCHES_DEG[3] },
    },
  };
  // Clicking at full cock drops/fires hammer back to rest (-22.5°) with opposite wrist kick
  const fire = computeNextHammerClickAction({ side: 'R', armature });
  assert.equal(fire.didFireHammer, true);
  assert.equal(fire.nextThumbLocalAngle, -22.5);
  assert.ok(fire.handImpulseDeg > 0);
});

test('hand hammer inertia applies light spring impulse and settles cleanly to rest', () => {
  let state: ReturnType<typeof stepHandHammerInertia> = {
    side: 'R',
    offsetDeg: -2.0,
    velocityDegPerSec: -28,
  };
  let steps = 0;
  while (state && steps < 120) {
    state = stepHandHammerInertia(state, 1 / 60);
    steps += 1;
  }
  assert.equal(state, null, 'light hand inertia must settle to null within 2 seconds');
  assert.ok(steps > 4 && steps < 60, `expected crisp light settle (~100-400ms), settled in ${steps} frames`);
});
