import assert from 'node:assert/strict';
import test from 'node:test';
import { createPoseEngine } from '../engine/PoseEngine';
import {
  DEFAULT_FINGER_GUN_CAPACITY,
  GOLDEN_RATIO_INV,
  REVOLVER_HAMMER_NOTCHES_DEG,
  computeGoldenScreenAnchor,
  computeNextHammerClickAction,
  computeRevolverHammerAngle,
  createGunSmokeCloud,
  createInitialInkBulletsState,
  consumeInkBullet,
  getThumbCockedDeg,
  isThumbEligibleForFingerGunHammer,
  loadSingleInkBullet,
  setInkBulletCapacity,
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

test('clicking thumb in Finger Guns mode cocks to the final detent and fires back to rest from full cock', () => {
  const engine = createPoseEngine();
  let armature = engine.getArmature();

  // First click from rest cocks hammer back past finger
  const step1 = computeNextHammerClickAction({ side: 'R', armature });
  assert.equal(step1.didFireHammer, false);
  assert.equal(step1.nextThumbLocalAngle, 60);
  assert.equal(computeNextHammerClickAction({ side: 'L', armature }).nextThumbLocalAngle, -60);
  assert.ok(step1.handImpulseDeg < 0);

  armature = {
    ...armature,
    joints: {
      ...armature.joints,
      thumbR: { ...armature.joints.thumbR, localAngle: step1.nextThumbLocalAngle },
    },
  };
  // Clicking at full cock drops/fires hammer back to rest (-22.5°) with opposite wrist kick
  const fire = computeNextHammerClickAction({ side: 'R', armature });
  assert.equal(fire.didFireHammer, true);
  assert.equal(fire.nextThumbLocalAngle, -22.5);
  const rapid = computeNextHammerClickAction({ side: 'R', armature, rapidFire: true });
  assert.equal(rapid.didFireHammer, true);
  assert.equal(rapid.nextThumbLocalAngle, 60);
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

test('ink bullets system supports 1 to Infinity and consumes properly', () => {
  const defaultGun = createInitialInkBulletsState();
  assert.equal(DEFAULT_FINGER_GUN_CAPACITY, 1);
  assert.equal(defaultGun.capacity, 1);
  assert.equal(defaultGun.remaining, 1);

  const afterDefaultShot = consumeInkBullet(defaultGun);
  assert.equal(afterDefaultShot.didConsume, true);
  assert.equal(afterDefaultShot.nextState.remaining, 0);

  const reloadedOne = loadSingleInkBullet(afterDefaultShot.nextState);
  assert.equal(reloadedOne.remaining, 1);
  assert.equal(loadSingleInkBullet(reloadedOne).remaining, 1);

  const initial = createInitialInkBulletsState(6);
  assert.equal(initial.capacity, 6);
  assert.equal(initial.remaining, 6);

  const step1 = consumeInkBullet(initial);
  assert.equal(step1.didConsume, true);
  assert.equal(step1.nextState.remaining, 5);

  const inf = setInkBulletCapacity(step1.nextState, Number.POSITIVE_INFINITY);
  assert.equal(inf.capacity, Number.POSITIVE_INFINITY);
  const stepInf = consumeInkBullet(inf);
  assert.equal(stepInf.didConsume, true);
  assert.equal(stepInf.nextState.remaining, Number.POSITIVE_INFINITY);

  const single = setInkBulletCapacity(inf, 1);
  assert.equal(single.capacity, 1);
  assert.equal(single.remaining, 1);
  const firedSingle = consumeInkBullet(single);
  assert.equal(firedSingle.nextState.remaining, 0);
  const dryFire = consumeInkBullet(firedSingle.nextState);
  assert.equal(dryFire.didConsume, false);
});

test('golden screen anchor places bullet flash at golden distance between fingertip and nearest screen side or corner', () => {
  const bounds = { left: 0, right: 1440, top: 0, bottom: 900 };
  const fingerTip = { x: 200, y: 450 }; // Nearest side is left (x=0)
  const anchor = computeGoldenScreenAnchor({ fingerTipWorld: fingerTip, screenWorldBounds: bounds });
  assert.equal(anchor.nearestBoundary.x, 0);
  assert.equal(anchor.nearestBoundary.y, 450);
  // Golden ratio: x = 200 + (0 - 200) * 0.61803398875 = ~76.39
  assert.ok(Math.abs(anchor.goldenTarget.x - (200 - 200 * GOLDEN_RATIO_INV)) < 0.01);
  assert.equal(anchor.goldenTarget.y, 450);

  // Near corner:
  const nearCorner = { x: 30, y: 30 };
  const cornerAnchor = computeGoldenScreenAnchor({ fingerTipWorld: nearCorner, screenWorldBounds: bounds });
  assert.equal(cornerAnchor.boundaryKind, 'corner');
  assert.equal(cornerAnchor.nearestBoundary.x, 0);
  assert.equal(cornerAnchor.nearestBoundary.y, 0);
});

test('gun smoke cloud produces ink blots with green and grey-purplish tones', () => {
  const cloud = createGunSmokeCloud({
    shotId: 'test-1',
    muzzle: { x: 100, y: 200 },
    aimDir: { x: 1, y: 0 },
  });
  assert.ok(cloud.length >= 8);
  assert.ok(cloud.some((p) => p.colorHex.toLowerCase().includes('4a6b57') || p.colorHex.toLowerCase().includes('6e8176') || p.colorHex.toLowerCase().includes('3c5748')));
  assert.ok(cloud.some((p) => p.colorHex.toLowerCase().includes('6b6478') || p.colorHex.toLowerCase().includes('5a466d') || p.colorHex.toLowerCase().includes('7d748b')));
  assert.ok(cloud[0].inkBlotPathD.startsWith('M'));
});


test('the final hammer detent stays latched if drag pressure backs off', () => {
  const latched = computeRevolverHammerAngle({ side: 'R', fingerLocalDeg: 0, rawThumbLocalDeg: 65 });
  const released = computeRevolverHammerAngle({
    side: 'R', fingerLocalDeg: 0, rawThumbLocalDeg: 30, previousNotchIndex: latched.notchIndex,
  });
  assert.equal(latched.cockedDeg, 60);
  assert.equal(released.nextThumbLocalAngle, latched.nextThumbLocalAngle);
});
