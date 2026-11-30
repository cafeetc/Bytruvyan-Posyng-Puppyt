import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isLoinJumpBandPullEligible,
  computeLoinElasticStretch,
  createJumpBandPhysicsState,
  stepJumpBandPhysics,
} from './jumpBandPhysics';
import { createPoseEngine } from '../engine/PoseEngine';

test('isLoinJumpBandPullEligible detects sufficient downward pull toward ankles', () => {
  const restPelvisY = 996;
  const ankleY = 1400;

  // Tiny pull (e.g. 20px) is not eligible
  assert.equal(isLoinJumpBandPullEligible(restPelvisY + 20, restPelvisY, ankleY), false);

  // Moderate/deep pull toward ankle (e.g. 150px down out of 404px span = ~37%)
  assert.equal(isLoinJumpBandPullEligible(restPelvisY + 150, restPelvisY, ankleY), true);

  // Deep pull at ankle level
  assert.equal(isLoinJumpBandPullEligible(ankleY, restPelvisY, ankleY), true);
});

test('computeLoinElasticStretch scales smoothly from 0 at rest to >1 near ankles', () => {
  const restPelvisY = 996;
  const ankleY = 1400;

  assert.equal(computeLoinElasticStretch(restPelvisY, restPelvisY, ankleY), 0);
  const midStretch = computeLoinElasticStretch(restPelvisY + 200, restPelvisY, ankleY);
  assert.ok(midStretch > 0.4 && midStretch < 0.8, `mid stretch ${midStretch} should be ~0.5`);
  const fullStretch = computeLoinElasticStretch(ankleY, restPelvisY, ankleY);
  assert.ok(fullStretch >= 0.95, `full stretch ${fullStretch} should be close to or >= 1.0`);
});

test('createJumpBandPhysicsState initializes ballistic trajectory with organic variance', () => {
  const s1 = createJumpBandPhysicsState({
    pullDownY: 160,
    restRootX: 824,
    restRootY: 996,
    ankleY: 1400,
    seed: 0.1234,
  });

  const s2 = createJumpBandPhysicsState({
    pullDownY: 160,
    restRootX: 824,
    restRootY: 996,
    ankleY: 1400,
    seed: 0.8765,
  });

  assert.ok(s1.active);
  assert.equal(s1.phase, 'launch');
  assert.ok(s1.vy < -300, `Launch vy ${s1.vy} should be strong upward velocity`);
  assert.ok(s2.vy < -300, `Launch vy ${s2.vy} should be strong upward velocity`);
  // Different seeds produce different organic physics (not a canned identical loop)
  assert.notEqual(s1.vy, s2.vy);
  assert.notEqual(s1.vx, s2.vx);
  assert.notEqual(s1.restitution, s2.restitution);
});

test('stepJumpBandPhysics runs ballistic flight, ground impact recoil, and settles to T-pose', () => {
  let state = createJumpBandPhysicsState({
    pullDownY: 140,
    restRootX: 824,
    restRootY: 996,
    ankleY: 1400,
    seed: 0.42,
  });

  const baseArmature = createPoseEngine().getArmature();
  let reachedApex = false;
  let reachedImpactOrRecoil = false;
  let totalSteps = 0;

  const dt = 1 / 60; // 60 FPS
  let currentArmature = baseArmature;

  while (!state.settleProgress && totalSteps < 300) {
    totalSteps++;
    const res = stepJumpBandPhysics(state, dt, currentArmature, baseArmature);
    state = res.state;
    currentArmature = res.armature;

    if (state.phase === 'aerial' && state.vy > 0) {
      reachedApex = true;
    }
    if (state.phase === 'impact' || state.phase === 'recoil') {
      reachedImpactOrRecoil = true;
      break;
    }
  }

  assert.ok(reachedApex, 'Jump should reach an apex in the air');
  assert.ok(reachedImpactOrRecoil, 'Jump should hit ground impact / recoil phase');

  // Fast forward until settled
  while (state.active && totalSteps < 800) {
    totalSteps++;
    const res = stepJumpBandPhysics(state, dt, currentArmature, baseArmature);
    state = res.state;
    currentArmature = res.armature;
  }

  assert.equal(state.phase, 'settled');
  assert.equal(state.active, false);
});
