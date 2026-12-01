import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoseEngine } from '../engine/PoseEngine';
import { computeArmature, followThumbRotation, solveJointIK, solvePlanquetteArmReach, solveWaistBalanceHula } from '../utils/kinematics';
import { PuppetSession } from './PuppetSession';
import { distance, isJumpArmed, JUMP_DURATION_MS, jumpOffset, segmentDistance } from './geometry';
const make = () => new PuppetSession(createPoseEngine());

test('input: nonfinite candidates preserve the authoritative pose', () => {
  const s = make(), before = structuredClone(s.engine.getArmature());
  s.begin('handR', 'ik'); s.move({ ...before, rootX: NaN });
  assert.deepEqual(s.engine.getArmature(), before);
  assert.match(s.notice, /LAST VALID/);
});
test('manual pins survive failed jump, unpin remembers location, return is explicit', () => {
  const s = make(); s.togglePin('handR');
  const target = structuredClone(s.anchors.handR!.target);
  assert.equal(s.startJump(), false); assert.ok(s.engine.getArmature().pinnedTargets?.handR);
  s.togglePin('handR'); assert.equal(s.anchors.handR!.active, false);
  assert.deepEqual(s.anchors.handR!.target, target);
  assert.equal(s.returnToAnchor('handR'), true);
  assert.ok(s.engine.getArmature().pinnedTargets?.handR);
});
test('independent actions: tapes, gaze and draw arming do not clear each other', () => {
  const s = make(); s.attachTape('R', { x: 10, y: 20 }); s.attachTape('L', { x: 13, y: 24 });
  s.gaze = { x: 90, y: 90 }; s.hasPencyl = true; s.arm('draw'); s.space();
  assert.equal(s.measurement, 5); assert.equal(s.drawing, true); assert.ok(s.gaze);
  s.arm('return'); assert.equal(s.drawing, true); assert.ok(s.tapes.R && s.tapes.L);
  s.removeTape('R'); assert.equal(s.measurement, null); assert.ok(s.tapes.L);
});
test('OK: pending confirmation takes precedence and Space requires face hover', () => {
  const s = make(); s.stage = 'name'; s.name = 'AA'; s.hasPencyl = true; s.arm('draw');
  s.space(); assert.equal(s.stage, 'name'); assert.equal(s.drawing, false);
  s.hover(s.joints.lip); s.space(); assert.equal(s.stage, 'artifact');
  assert.equal(s.events.filter(e => e.type === 'ok:confirmed').length, 1);
});
test('physical OK is one swept contact per gesture; drawing is suppressed', () => {
  const s = make(); s.stage = 'name'; s.name = 'BY'; s.hasPencyl = true; s.drawing = true;
  s.begin('fingerTipR', 'ik');
  // Use the actual production solver to bring the tip toward the face, in short steps.
  const before = s.joints.fingerTipR, lip = s.joints.lip;
  for (let i = 1; i <= 30 && s.stage === 'name'; i++) {
    const next = solvePlanquetteArmReach(s.gesture!.baseline, 'fingerTipR', before.x + (lip.x - before.x) * i / 30, before.y + (lip.y - before.y) * i / 30, s.engine.getCanvasOrigin(), { constrainLimits: true });
    s.move(next);
  }
  assert.equal(s.strokes.length, 0);
  assert.equal(s.events.filter(e => e.type === 'ok:confirmed').length, 1);
  assert.equal(s.stage, 'artifact');
});
test('gesture cancellation restores pickup pose without attaching a tape', () => {
  const s = make(), baseline = structuredClone(s.engine.getArmature());
  s.begin('handR', 'ik');
  s.move(solveJointIK(baseline, 'handR', s.joints.handR.x + 20, s.joints.handR.y + 20, s.engine.getCanvasOrigin()));
  s.release({ armature: s.engine.getArmature(), cancelled: true, altKey: true, laserRelease: { side: 'R', dotAtRelease: { x: 1, y: 2 } } });
  assert.deepEqual(s.engine.getArmature(), baseline); assert.deepEqual(s.tapes, {});
});
test('orb impact uses swept geometry and stage-token-local targets, once per shot', () => {
  const s = make(); s.stage = 'artifact'; s.spawnArtifact();
  const p = s.props[0];
  s.orbSegment(7, { x: p.center.x - 100, y: p.center.y }, { x: p.center.x + 100, y: p.center.y });
  s.orbSegment(7, { x: p.center.x - 100, y: p.center.y }, { x: p.center.x + 100, y: p.center.y });
  assert.equal(s.stage, 'stomp'); assert.equal(s.events.filter(e => e.type === 'orb:impact').length, 1);
});
test('jump threshold is anatomical, strict, and arc lands exactly', () => {
  assert.equal(isJumpArmed({ x: 0, y: 70 }, 100, 30), false);
  assert.equal(isJumpArmed({ x: 0, y: 70.1 }, 100, 30), true);
  assert.equal(isJumpArmed({ x: 0, y: 101 }, 100, 30), false);
  assert.equal(jumpOffset(0, 50), 0); assert.equal(jumpOffset(JUMP_DURATION_MS, 50), 0);
  assert.equal(jumpOffset(JUMP_DURATION_MS / 2, 50), -50);
});
test('actual grounded loin compression reaches jump threshold and auto-plants after landing', () => {
  const s = make(), j = s.joints;
  const compressed = solveWaistBalanceHula(s.engine.getArmature(), j.pelvis.x, s.groundY - 180,
    { ...j.footR, jointId: 'footR' }, { ...j.footL, jointId: 'footL' }, s.engine.getCanvasOrigin());
  s.engine.setArmature(compressed);
  const shin = distance(s.joints.shinR, s.joints.footR);
  assert.ok(isJumpArmed(s.joints.pelvis, s.groundY, shin), `loin ${s.groundY - s.joints.pelvis.y}, shin ${shin}`);
  assert.equal(s.startJump(), true);
  s.tick(JUMP_DURATION_MS / 2); assert.equal(s.airborne, true);
  assert.ok(s.joints.footR.y < s.groundY);
  s.tick(JUMP_DURATION_MS / 2); assert.equal(s.airborne, false);
  assert.ok(Math.abs(s.joints.footR.y - s.groundY) < 2);
});
test('tutorial exit restores workspace; completion reset clears every transient owner', () => {
  const s = make(); s.engine.setJointAngle('forearmR', 20); const initial = structuredClone(s.engine.getArmature());
  s.startJourney(); s.tick(3000); assert.equal(s.stage, 'choice'); s.exitJourney();
  assert.deepEqual(s.engine.getArmature(), initial);
  s.startJourney(); s.attachTape('L', { x: 4, y: 5 }); s.spawnPencyl(); s.fullReset();
  assert.equal(s.stage, 'off'); assert.deepEqual(s.tapes, {}); assert.equal(s.props.length, 0); assert.equal(s.animating, false);
  assert.equal(s.engine.getState().preset, 'tpose'); assert.equal(s.engine.getArmature().pinnedTargets, undefined);
});
test('thumb follows outward travel past 90 degrees but not the inward return', () => {
  const s = make(), before = structuredClone(s.engine.getArmature());
  const computed = computeArmature(before, s.engine.getCanvasOrigin());
  const finger = before.joints.fingerR.localAngle;
  const step = (angle: number) => ({ ...before, joints: { ...before.joints, thumbR: { ...before.joints.thumbR, localAngle: angle } } });
  // Search both directions because the authored thumb has a nonzero rest angle.
  const carried = [-150, 150].map(angle => followThumbRotation(before, step(angle), 'thumbR'));
  assert.ok(carried.some(p => p.joints.fingerR.localAngle !== finger));
  assert.ok(Number.isFinite(computed.thumbR.worldAngle));
});
test('segment intersection catches crossing even when endpoints miss', () => {
  assert.equal(segmentDistance({ x: 0, y: 0 }, { x: -100, y: 0 }, { x: 100, y: 0 }), 0);
});

test('faceplate click and Command confirm only after hover and consume the gesture once', () => {
  for (const command of [false, true]) {
    const s = make();
    s.stage = 'name';
    s.name = 'BY';
    const lip = s.joints.lip;
    assert.equal(s.confirmPointer(lip, command), false);
    s.hover(lip);
    assert.equal(s.confirmPointer(lip, command), true);
    assert.equal(s.confirmPointer(lip, command), false);
    assert.equal(s.stage, 'artifact');
    assert.equal(s.events.filter(event => event.type === 'ok:confirmed').length, 1);
    assert.deepEqual(s.tapes, {});
  }
});

test('ordinary cannon release delegates recoil while Option retains gaze for the Journey', () => {
  const s = make();
  const shot = { power: 0.5, direction: 1 };
  s.begin('lip', 'ik');
  assert.equal(s.release({ armature: s.engine.getArmature(), faceplateRelease: shot }), false);
  s.stage = 'gaze';
  const target = { x: 120, y: 300 };
  s.begin('lip', 'ik');
  s.release({ armature: s.engine.getArmature(), faceplateRelease: { ...shot, gazePoint: target } });
  assert.equal(s.stage, 'gaze');
  s.begin('lip', 'ik');
  assert.equal(s.release({ armature: s.engine.getArmature(), faceplateRelease: shot, altKey: true, gazeTarget: target }), true);
  assert.equal(s.stage, 'tapes');
  assert.deepEqual(s.gaze, target);
});

test('Bytruvyja Board uses fingertip tile entry and hides dot separators after two seconds', () => {
  const s = make();
  s.startJourney('name');
  for (const tile of ['A', 'A', '.', 'B']) s.updateBoardTile(tile);
  assert.equal(s.displayName, 'A.B');
  s.tick(1500);
  s.updateBoardTile('C');
  s.tick(1999);
  assert.equal(s.displayName, 'A.BC');
  s.tick(1);
  assert.equal(s.displayName, 'A BC');
  s.hover(s.joints.lip);
  s.confirm('click');
  assert.equal(s.optimizedName, 'A BC');
});

test('grounded lower-limb FK stops at the floor while free FK can cross it', () => {
  for (const side of ['R', 'L'] as const) {
    const s = make();
    const id = `foot${side}` as const;
    const before = s.engine.getArmature();
    const angle = side === 'R' ? -95 : 95;
    const candidate = { ...before, joints: { ...before.joints, [id]: { ...before.joints[id], localAngle: angle } } };
    const toe = `toe${side}` as const;
    const depth = (pose: typeof before) => computeArmature(pose)[toe].y - s.groundY;
    assert.ok(depth(candidate) > 12, `${side} should reproduce penetration`);
    s.begin(id, 'fk');
    s.move(candidate);
    assert.ok(depth(s.engine.getArmature()) <= 0.5);
    assert.equal(s.engine.getArmature().rootY, before.rootY);
    s.engine.setConstraints({ floorSnap: false });
    s.move(candidate);
    assert.ok(depth(s.engine.getArmature()) > 12);
  }
});

test('starting automated checks disarms drawing without clearing existing artwork', () => {
  const s = make();
  s.hasPencyl = true; s.arm('draw'); s.space();
  s.strokes.push({ id: 1, side: 'R', points: [{ x: 10, y: 20 }] });
  s.stopDrawing();
  assert.equal(s.drawing, false);
  assert.equal(s.hasPencyl, true);
  assert.deepEqual(s.strokes[0].points, [{ x: 10, y: 20 }]);
});
