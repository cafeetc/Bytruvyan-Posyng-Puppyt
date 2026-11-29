import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CANVAS_ORIGIN } from '../engine/PoseEngine.ts';
import { computeArmature, createPosePreset, solveFingerLaserPointIK } from './kinematics.ts';
import {
  FINGER_LASER_INERTIA_FRAMES,
  FINGER_LASER_RELEASE_DURATION_MS,
  FINGER_LASER_RETRACT_FRAMES,
  FINGER_LASER_TOTAL_FRAMES,
  HIGH_ENERGY_POSE_THRESHOLD,
  PROJECT_FPS,
  PoseFrame60,
  SIM_FPS,
  SIM_FRAMES_PER_PROJECTED,
  computeBurstSequenceDurationMs,
  computeCursorPaceSimFrames,
  computeEnergyBurstVisualFrame,
  computeFingerLaserReleaseFrame,
  computePoseEnergy,
  computeMeasuringTapeTicks,
  computeLaserBouncePath,
  computeBouncingFireballFrame,
  computeFigureRecoilFrame,
  FACE_CANNON_TOTAL_FRAMES,
  computeFaceCannonRecoilFrame,
  evaluateBurstCorrectionFrame,
  selectStrongestPoseFromWindow,
} from './frameProjection.ts';

function poseWithAngles(angles: Partial<Record<'humerusR' | 'humerusL' | 'forearmR' | 'forearmL' | 'femurR' | 'lumbar', number>>) {
  const base = {
    ...createPosePreset('tpose'),
    rootX: DEFAULT_CANVAS_ORIGIN.x,
    rootY: DEFAULT_CANVAS_ORIGIN.y,
    isAnchorPinned: true,
  };
  const nextJoints = { ...base.joints };
  for (const [key, val] of Object.entries(angles)) {
    const id = key as keyof typeof angles;
    if (val !== undefined && nextJoints[id]) {
      nextJoints[id] = { ...nextJoints[id], localAngle: val };
    }
  }
  return { ...base, joints: nextJoints };
}

describe('stage frame projection', () => {
  it('projects two simulation steps per 24 fps stage frame', () => {
    assert.equal(PROJECT_FPS, 24);
    assert.equal(SIM_FRAMES_PER_PROJECTED, 2);
    assert.equal(SIM_FPS, PROJECT_FPS * SIM_FRAMES_PER_PROJECTED);
  });

  it('selects the strongest peak pose inside a 5-frame window rather than blindly picking every fifth frame', () => {
    const prevProjected = poseWithAngles({ humerusR: 15 });
    const f0 = poseWithAngles({ humerusR: 35, forearmR: 25 });
    const f1 = poseWithAngles({ humerusR: 72, forearmR: 58, humerusL: -42 });
    const f2Peak = poseWithAngles({ humerusR: 118, forearmR: 92, humerusL: -95, lumbar: 22 }); // dramatic apex at index 2!
    const f3 = poseWithAngles({ humerusR: 60, forearmR: 40 });
    const f4 = poseWithAngles({ humerusR: 28, forearmR: 18 }); // 5th frame is weaker settling in-between

    const frames: PoseFrame60[] = [f0, f1, f2Peak, f3, f4].map((armature, idx) => ({
      simFrameIndex: idx,
      armature,
      energy: computePoseEnergy(armature).normalized,
    }));

    const selected = selectStrongestPoseFromWindow(frames, prevProjected);
    assert.equal(selected.sourceOffset, 2, 'Expected mid-window apex frame (offset 2), not blind 5th frame (offset 4)');
    assert.notEqual(selected.sourceOffset, 4);
  });

  it('scales internal 60fps simulation frame advance with user cursor pace', () => {
    const idle = computeCursorPaceSimFrames(0.1, 16.6);
    const gentle = computeCursorPaceSimFrames(4, 16.6);
    const fast = computeCursorPaceSimFrames(30, 16.6);

    assert.equal(idle.simFrames, 0);
    assert.ok(gentle.simFrames >= 1 && gentle.simFrames < fast.simFrames);
    assert.ok(fast.speedPxPerSec > gentle.speedPxPerSec);
  });
});

describe('frameProjection pose energy and burst-and-correct sequence', () => {
  it('detects calm T-pose as low energy and dynamic pose as high energy green pose', () => {
    const rest = poseWithAngles({});
    const restComp = computeArmature(rest, DEFAULT_CANVAS_ORIGIN);
    const restEnergy = computePoseEnergy(rest, restComp, 0);
    assert.equal(restEnergy.isHighEnergy, false);
    assert.ok(restEnergy.normalized < HIGH_ENERGY_POSE_THRESHOLD);

    const dynamic = poseWithAngles({
      humerusR: 105,
      forearmR: -75,
      humerusL: -92,
      forearmL: 65,
      femurR: 48,
      lumbar: 20,
    });
    const dynComp = computeArmature(dynamic, DEFAULT_CANVAS_ORIGIN);
    const dynEnergy = computePoseEnergy(dynamic, dynComp, 900);
    assert.equal(dynEnergy.isHighEnergy, true);
    assert.ok(dynEnergy.normalized >= HIGH_ENERGY_POSE_THRESHOLD);
  });

  it('bursts outward in a green ball and corrects pose back to T-Pose within the same sequence', () => {
    const rest = poseWithAngles({});
    const dynamic = poseWithAngles({
      humerusR: 100,
      forearmR: -80,
      humerusL: -95,
      lumbar: 18,
    });
    const energy = computePoseEnergy(dynamic).normalized;
    const durationMs = computeBurstSequenceDurationMs(energy);
    assert.ok(durationMs >= 500 && durationMs <= 700);

    // At t = 0.07 (initial burst impulse), pose coils/bursts outward and ball expands rapidly
    const recoilPose = evaluateBurstCorrectionFrame(dynamic, rest, 0.07, energy);
    assert.ok(
      Math.abs(recoilPose.joints.humerusR.localAngle) >= Math.abs(dynamic.joints.humerusR.localAngle),
      'Initial burst should recoil outward rather than jumping straight backward'
    );

    const ballEarly = computeEnergyBurstVisualFrame(0.08, energy, { x: 681.5, y: 740 });
    const ballPeak = computeEnergyBurstVisualFrame(0.35, energy, { x: 681.5, y: 740 });
    const ballEnd = computeEnergyBurstVisualFrame(1.0, energy, { x: 681.5, y: 740 });

    assert.equal(ballEarly.active, true);
    assert.ok(ballPeak.outerRadiusPx > ballEarly.outerRadiusPx);
    assert.ok(ballPeak.particles.length >= 10);
    assert.equal(ballEnd.active, false);
    assert.equal(ballEnd.outerOpacity, 0);

    // At t = 1.0, pose is completely corrected to canonical T-Pose
    const finalPose = evaluateBurstCorrectionFrame(dynamic, rest, 1.0, energy);
    assert.equal(finalPose.joints.humerusR.localAngle, rest.joints.humerusR.localAngle);
    assert.equal(finalPose.joints.humerusL.localAngle, rest.joints.humerusL.localAngle);
    assert.equal(finalPose.joints.lumbar.localAngle, rest.joints.lumbar.localAngle);
  });
});

describe('finger laser pointer IK and 3-frame retraction + 2-frame inertia release', () => {
  it('aims finger cleanly along the laser dot ray with solveFingerLaserPointIK', () => {
    const rest = poseWithAngles({});
    const targetDot = { x: 1050, y: 420 };
    const aimed = solveFingerLaserPointIK(
      rest,
      'fingerTipR',
      targetDot.x,
      targetDot.y,
      DEFAULT_CANVAS_ORIGIN
    );
    const comp = computeArmature(aimed, DEFAULT_CANVAS_ORIGIN);
    const tip = comp.fingerTipR;
    const fingerBase = comp.fingerR;
    const fx = tip.x - fingerBase.x;
    const fy = tip.y - fingerBase.y;
    const tx = targetDot.x - fingerBase.x;
    const ty = targetDot.y - fingerBase.y;
    const fLen = Math.hypot(fx, fy);
    const tLen = Math.hypot(tx, ty);
    const cosine = (fx * tx + fy * ty) / (fLen * tLen);
    assert.ok(cosine > 0.995, `Expected finger to point cleanly at laser dot, cosine=${cosine}`);
  });

  it('retracts laser beam like a measuring tape for 3 frames then applies 2 frames of inertia', () => {
    assert.equal(FINGER_LASER_RETRACT_FRAMES, 3);
    assert.equal(FINGER_LASER_INERTIA_FRAMES, 2);
    assert.equal(FINGER_LASER_TOTAL_FRAMES, 5);
    assert.equal(FINGER_LASER_RELEASE_DURATION_MS, Math.round(5 * 1000 / PROJECT_FPS));

    const rest = poseWithAngles({});
    const dotAtRelease = { x: 1120, y: 380 };
    const aimed = solveFingerLaserPointIK(
      rest,
      'fingerTipR',
      dotAtRelease.x,
      dotAtRelease.y,
      DEFAULT_CANVAS_ORIGIN
    );
    const tipOrigin = computeArmature(aimed, DEFAULT_CANVAS_ORIGIN).fingerTipR;

    const f1 = computeFingerLaserReleaseFrame(aimed, rest, tipOrigin, dotAtRelease, 0.5 / 5);
    const f2 = computeFingerLaserReleaseFrame(aimed, rest, tipOrigin, dotAtRelease, 1.5 / 5);
    const f3 = computeFingerLaserReleaseFrame(aimed, rest, tipOrigin, dotAtRelease, 2.5 / 5);
    const f4 = computeFingerLaserReleaseFrame(aimed, rest, tipOrigin, dotAtRelease, 3.5 / 5);
    const f5 = computeFingerLaserReleaseFrame(aimed, rest, tipOrigin, dotAtRelease, 4.5 / 5);
    const settled = computeFingerLaserReleaseFrame(aimed, rest, tipOrigin, dotAtRelease, 1);

    for (const frame of [f1, f2, f3]) assert.deepEqual(frame.armature, aimed);
    assert.equal(f1.phase, 'retracting');
    assert.equal(f2.phase, 'retracting');
    assert.equal(f3.phase, 'retracting');
    assert.equal(f1.beamActive, true);
    assert.equal(f2.beamActive, true);
    assert.equal(f3.beamActive, true);
    assert.ok(f1.beamFraction > f2.beamFraction && f2.beamFraction > f3.beamFraction);

    assert.equal(f4.phase, 'inertia');
    assert.equal(f5.phase, 'inertia');
    assert.equal(f4.beamActive, false);
    assert.equal(f5.beamActive, false);
    // Inertia frame 4 carries momentum past rest before frame 5 & settled stop at rest
    assert.notEqual(f4.armature.joints.humerusR.localAngle, rest.joints.humerusR.localAngle);
    assert.equal(settled.phase, 'settled');
    assert.equal(settled.armature.joints.humerusR.localAngle, rest.joints.humerusR.localAngle);
  });

  it('generates measuring tape ticks and specular bounce path with 6-frame recoil', () => {
    const ticks = computeMeasuringTapeTicks({ x: 500, y: 500 }, { x: 700, y: 500 }, 32, 8, 3.5);
    assert.ok(ticks.length > 0);
    assert.ok(ticks.some((t) => t.isMajor));

    const path = computeLaserBouncePath(
      { x: 824, y: 540 },
      { x: 200, y: 200 },
      { minX: 100, maxX: 1548, minY: 100, maxY: 1960 },
      { x: 824, y: 540 },
      4
    );
    assert.equal(path.bounceCount, 4);
    assert.ok(path.segments.length >= 6);

    const fireball = computeBouncingFireballFrame(path, 0.5);
    assert.equal(fireball.active, true);
    assert.ok(fireball.coreRadiusPx > 0);

    const base = poseWithAngles({});
    const recoil = computeFigureRecoilFrame(base, 2);
    assert.equal(recoil.frameNumber, 2);
    assert.equal(recoil.isFinal, false);
    assert.ok(recoil.recoilIntensity > 0.5);

    const recoilFinal = computeFigureRecoilFrame(base, 6);
    assert.equal(recoilFinal.frameNumber, 6);
    assert.equal(recoilFinal.isFinal, true);
    assert.equal(recoilFinal.recoilIntensity, 0);
  });

  it('recoils face orb cannon in opposite angle, bounces off ground, and returns in 4-6 frames', () => {
    assert.ok(FACE_CANNON_TOTAL_FRAMES >= 4 && FACE_CANNON_TOTAL_FRAMES <= 6);
    const base = poseWithAngles({ humerusR: 25, forearmR: -18 });
    const rest = poseWithAngles({});
    const restComputed = computeArmature(rest, DEFAULT_CANVAS_ORIGIN);
    const groundY = Math.max(
      restComputed.footR.y,
      restComputed.footL.y,
      restComputed.toeR.endY,
      restComputed.toeL.endY
    );

    const rightFrames = [1, 2, 3, 4, 5].map((f) =>
      computeFaceCannonRecoilFrame(
        base,
        rest,
        { x: 1, y: 0 },
        0.9,
        groundY,
        f,
        DEFAULT_CANVAS_ORIGIN
      )
    );
    // Shooting right recoils body leftward (opposite rootX & negative tilt)
    assert.ok(rightFrames[0].armature.rootX < rest.rootX - 10);
    assert.ok(rightFrames[0].armature.rootRotation < 0);
    assert.equal(rightFrames[1].bouncedOnGround, true);
    // Ground bounce lifts on frame 3 relative to peak compression on frame 2
    assert.ok(rightFrames[2].armature.rootY < rightFrames[1].armature.rootY);

    for (const frame of rightFrames) {
      const c = computeArmature(frame.armature, DEFAULT_CANVAS_ORIGIN);
      const lowestFoot = Math.max(c.footR.y, c.footL.y, c.toeR.endY, c.toeL.endY);
      assert.ok(lowestFoot <= groundY + 0.5, `Foot clipped below ground on frame ${frame.frameNumber}`);
    }

    assert.equal(rightFrames[4].isFinal, true);
    assert.deepEqual(rightFrames[4].armature, rest);

    // Shooting left recoils body rightward (positive rootX & positive tilt) and preserves prior pose when snapback is off
    const leftKick = computeFaceCannonRecoilFrame(
      base,
      base,
      { x: -1, y: 0 },
      0.9,
      groundY,
      1,
      DEFAULT_CANVAS_ORIGIN
    );
    assert.ok(leftKick.armature.rootX > base.rootX + 10);
    assert.ok(leftKick.armature.rootRotation > 0);
    const holdFinal = computeFaceCannonRecoilFrame(
      base,
      base,
      { x: -1, y: 0 },
      0.9,
      groundY,
      FACE_CANNON_TOTAL_FRAMES,
      DEFAULT_CANVAS_ORIGIN
    );
    assert.deepEqual(holdFinal.armature, base);
  });
});

