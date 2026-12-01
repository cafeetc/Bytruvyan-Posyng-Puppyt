import type { ArmatureState, GroundContactPin, Point2D } from '../types/rig';
import { computeArmature, createPosePreset, getPhysicsMultiplier, interpolateArmatures, shortestAngleDelta, solveWaistBalanceHula } from '../utils/kinematics';
import { distance, JUMP_DURATION_MS, jumpOffset } from './geometry';

const FEET = ['footR', 'toeR', 'footL', 'toeL'] as const;
export interface JumpMotion {
  from: ArmatureState;
  landing: ArmatureState;
  extension: ArmatureState;
  apexPose: ArmatureState;
  elapsed: number;
  height: number;
  apex: boolean;
  groundY: number;
}

/** Williams, The Animator's Survival Kit, “Weight on a jump” and “Timing and spacing”.
 * Compression, extension and contact are authored keys. Our 8-frame timing and
 * interpolation values are project choices. Plates never scale or disconnect.
 */
export function createJumpMotion(from: ArmatureState, origin: Point2D, groundY: number): JumpMotion {
  const j = computeArmature(from, origin);
  const canonical = createPosePreset('tpose', {
    ...from, rootX: origin.x, rootY: origin.y, isAnchorPinned: true, hipToggleSign: 1,
  });
  const rest = computeArmature(canonical, origin);
  const restFootY = Math.max(...FEET.map(id => rest[id].y));
  const groundOffset = groundY - restFootY;
  const landing = Math.abs(groundOffset) < 1e-6 ? canonical : {
    ...canonical, rootX: rest.pelvis.x, rootY: rest.pelvis.y + groundOffset, isAnchorPinned: false,
  };
  const standingHeight = restFootY - rest.pelvis.y;
  const contact = (side: 'R' | 'L'): GroundContactPin => {
    const heel = `foot${side}` as const, toe = `toe${side}` as const;
    const id = Math.abs(j[heel].y - groundY) <= Math.abs(j[toe].y - groundY) ? heel : toe;
    return { x: j[id].x, y: j[id].y, jointId: id, supportWeight: Math.abs(j[id].y - groundY) <= 2 ? 1 : 0, worldAngle: j[id].worldAngle };
  };
  const right = contact('R'), left = contact('L');
  const uprightY = groundY - standingHeight;
  const balance = {
    baseRootRotation: from.rootRotation,
    baseLumbarAngle: from.joints.lumbar.localAngle,
    baseThoraxAngle: from.joints.thorax.localAngle,
    baseNeckAngle: from.joints.neck.localAngle,
    torsoCompensation: 0,
    clampToVitruvian: false,
  };
  const shin = distance(j.shinR, j.footR);
  const load = Math.max(0, Math.min(1, (shin - (groundY - j.pelvis.y)) / (shin * 0.55)));
  const height = Math.max(42, shin * (0.46 + 0.18 * load));
  const groundedPose = (depth: number) => solveWaistBalanceHula(
    from, j.pelvis.x, uprightY + depth, right, left, origin, balance
  );
  const extension = groundedPose(0);
  const apexPose = { ...landing, joints: { ...landing.joints } };
  for (const side of ['R', 'L'] as const) {
    for (const bone of ['femur', 'shin', 'foot'] as const) {
      const id = `${bone}${side}` as const;
      const current = computeArmature(apexPose, origin)[id];
      apexPose.joints[id] = { ...apexPose.joints[id],
        localAngle: apexPose.joints[id].localAngle + shortestAngleDelta(current.worldAngle, 90) };
    }
  }
  return { from: structuredClone(from), landing, extension, apexPose, elapsed: 0, height, apex: false, groundY };
}

export function sampleJump(motion: JumpMotion, elapsed: number, origin: Point2D): ArmatureState {
  const progress = Math.max(0, Math.min(1, elapsed / JUMP_DURATION_MS));
  if (progress === 0) return structuredClone(motion.from);
  if (progress === 1) return structuredClone(motion.landing);
  // Push off early, converge into a vertical silhouette, then open into T-pose.
  const push = 1 - (1 - Math.min(1, progress / 0.22)) ** 3;
  const base = progress <= 0.5 ? interpolateArmatures(
    interpolateArmatures(motion.from, motion.extension, push, 'linear'),
    motion.apexPose, Math.max(0, (progress - 0.16) / 0.34), 'smooth',
  ) : interpolateArmatures(motion.apexPose, motion.landing, (progress - 0.5) * 2, 'smooth');
  const pose = { ...base, joints: { ...base.joints } };
  const tuck = Math.sin(Math.PI * Math.max(0, (progress - 0.12) / 0.88)) ** 2;
  const swing = Math.sin(Math.PI * progress) * Math.cos(Math.PI * progress);
  const accents = {
    lumbar: -3 * swing, thorax: 5 * swing, neck: -3 * swing,
    humerusR: 15 * swing, humerusL: -11 * swing, forearmR: -8 * tuck, forearmL: 6 * tuck,
  } as const;
  for (const id of Object.keys(accents) as (keyof typeof accents)[]) {
    const joint = pose.joints[id];
    if (joint.mode !== 'PIN') pose.joints[id] = {
      ...joint, localAngle: joint.localAngle + accents[id] * getPhysicsMultiplier(joint),
    };
  }
  const joints = computeArmature(pose, origin);
  const lowestFoot = Math.max(...FEET.map(id => joints[id].y));
  // Contact-space translation keeps interpolated hinges above the surface throughout extension.
  return { ...pose, isAnchorPinned: false, rootY: pose.rootY + motion.groundY - lowestFoot + jumpOffset(elapsed, motion.height) };
}
