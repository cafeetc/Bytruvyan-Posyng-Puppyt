import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoseEngine } from '../engine/PoseEngine';
import { computeArmature, solveWaistBalanceHula } from '../utils/kinematics';
import { PuppetSession } from './PuppetSession';
import { createJumpMotion, sampleJump } from './jump';
import { JUMP_DURATION_MS, JUMP_FRAME_MS, distance } from './geometry';

function compress(s: PuppetSession, clearance = 180) {
  const j = s.joints;
  return solveWaistBalanceHula(s.engine.getArmature(), j.pelvis.x, s.groundY - clearance,
    { ...j.footR, jointId: 'footR' }, { ...j.footL, jointId: 'footL' }, s.engine.getCanvasOrigin());
}

test('jump release: a real loin gesture launches, extends, lands and replants both feet', () => {
  const s = new PuppetSession(createPoseEngine());
  const initial = s.joints;
  s.begin('pelvis', 'ik'); s.move(compress(s));
  assert.equal(s.jumpState.phase, 'armed');
  const crouch = structuredClone(s.engine.getArmature());
  s.release({ armature: crouch });
  assert.equal(s.airborne, true);
  const poses = [];
  for (let frame = 1; frame <= 8; frame++) {
    s.tick(JUMP_FRAME_MS);
    poses.push(s.engine.getArmature());
    const j = s.joints;
    for (const id of ['footR', 'footL', 'toeR', 'toeL'] as const) {
      assert.ok(j[id].y <= s.groundY + .25, `frame ${frame} ${id} penetrated floor`);
      if (frame < 8) assert.ok(j[id].y < s.groundY, `frame ${frame} ${id} failed to lift`);
    }
    assert.ok(Object.values(j).every(joint => joint.boneMatrix.every(Number.isFinite)));
    assert.ok(Math.abs(distance(j.shinR, j.footR) - distance(initial.shinR, initial.footR)) < .01);
  }
  assert.ok(Math.abs(poses[1].joints.shinR.localAngle) < Math.abs(crouch.joints.shinR.localAngle) / 2, 'legs never extended at takeoff');
  assert.ok(s.joints.pelvis.y < computeArmature(crouch, s.engine.getCanvasOrigin()).pelvis.y - 100, 'landed back in the deep crouch');
  assert.equal(s.airborne, false);
  assert.equal(s.anchors.footR?.active, true); assert.equal(s.anchors.footL?.active, true);
  assert.equal(s.events.filter(e => e.type === 'jump:apex').length, 1);
  assert.equal(s.events.filter(e => e.type === 'jump:landed').length, 1);
});

test('jump does not launch on a stationary loin click or cancelled compression', () => {
  const s = new PuppetSession(createPoseEngine()); s.engine.setArmature(compress(s));
  s.begin('pelvis', 'ik'); s.release({ armature: s.engine.getArmature() });
  assert.equal(s.airborne, false);
  const baseline = structuredClone(s.engine.getArmature());
  s.begin('pelvis', 'ik'); s.move(compress(s, 150));
  s.release({ armature: s.engine.getArmature(), cancelled: true });
  assert.equal(s.airborne, false); assert.deepEqual(s.engine.getArmature(), baseline);
});

test('jump blocked by pins or tapes leaves them intact and explains why', () => {
  for (const kind of ['pin', 'tape']) {
    const s = new PuppetSession(createPoseEngine()); s.engine.setArmature(compress(s));
    if (kind === 'pin') s.togglePin('handR'); else s.attachTape('R', { x: 400, y: 500 });
    assert.equal(s.startJump(), false); assert.match(s.notice, /RELEASE PINS AND LASER TAPES/);
    assert.ok(kind === 'pin' ? s.engine.getArmature().pinnedTargets?.handR : s.tapes.R);
  }
});

test('jump sampler is deterministic and exact at takeoff/landing with arbitrary tick sizes', () => {
  const s = new PuppetSession(createPoseEngine()); const crouch = compress(s);
  const motion = createJumpMotion(crouch, s.engine.getCanvasOrigin(), s.groundY);
  assert.deepEqual(sampleJump(motion, 0, s.engine.getCanvasOrigin()), crouch);
  assert.deepEqual(sampleJump(motion, JUMP_DURATION_MS, s.engine.getCanvasOrigin()), motion.landing);
  assert.deepEqual(sampleJump(motion, 135, s.engine.getCanvasOrigin()), sampleJump(motion, 135, s.engine.getCanvasOrigin()));
  s.engine.setArmature(crouch); s.startJump(); s.tick(JUMP_DURATION_MS + 20);
  assert.equal(s.airborne, false); assert.equal(s.events.filter(e => e.type === 'jump:landed').length, 1);
});

test('jump legs point vertically at the apex and land in the authored T-pose', () => {
  const s = new PuppetSession(createPoseEngine());
  const origin = s.engine.getCanvasOrigin();
  const rest = structuredClone(s.engine.getArmature());
  s.engine.setArmature(compress(s));
  const motion = createJumpMotion(s.engine.getArmature(), origin, s.groundY);
  const apex = computeArmature(sampleJump(motion, 4 * JUMP_FRAME_MS, origin), origin);
  for (const side of ['R', 'L'] as const) {
    for (const bone of ['femur', 'shin', 'foot'] as const) {
      const angle = apex[`${bone}${side}`].worldAngle;
      assert.ok(Math.abs((((angle - 90) % 360 + 540) % 360) - 180) < 0.25, `${bone}${side}: ${angle}`);
    }
  }
  assert.ok(s.startJump());
  s.tick(JUMP_DURATION_MS);
  assert.equal(s.airborne, false);
  assert.deepEqual(s.engine.getArmature().joints, rest.joints);
  for (const id of ['footR', 'footL'] as const) assert.ok(Math.abs(s.joints[id].y - s.groundY) < 0.25);
});
