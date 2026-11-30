import { JOINT_SPEC_MAP } from '../data/digitalRig';
import { ArmatureState, ComputedJoint, JointId, Point2D } from '../types/rig';
import {
  computeArmature,
  createPosePreset,
  evaluateTransitionEasing,
  interpolateArmatures,
  shortestAngleDelta,
} from './kinematics';

let cachedTPoseBaseline: ArmatureState | null = null;
function getTPoseBaseline(): ArmatureState {
  if (!cachedTPoseBaseline) {
    cachedTPoseBaseline = createPosePreset('tpose');
  }
  return cachedTPoseBaseline;
}

// The stage presents at 24 FPS. Keep the simulation at an even 2x cadence so
// every projected frame contains exactly two simulation steps.
export const SIM_FPS = 48;
export const PROJECT_FPS = 24;
export const SIM_FRAME_MS = 1000 / SIM_FPS;
export const PROJECT_FRAME_MS = 1000 / PROJECT_FPS;
export const SIM_FRAMES_PER_PROJECTED = SIM_FPS / PROJECT_FPS; // 5

// Delay the distal joints so the hand carries through the elbow's recovery.
const cannonChain = [
  ['swivel', 0, 22], ['humerus', 0.07, 30], ['forearm', 0.15, -23],
  ['hand', 0.23, 17], ['finger', 0.28, 8], ['thumb', 0.28, -6],
] as const;

export function faceCannonFrame(from: ArmatureState, rest: ArmatureState, progress: number,
  shot: { power: number; direction: number }): ArmatureState {
  if (progress <= 0) return from;
  if (progress >= 1) return rest;
  const pose = interpolateArmatures(from, rest, progress, 'smooth');
  const impulse = shot.power ** 2 * (shot.direction || 1);
  for (const side of ['R', 'L'] as const) {
    for (const [bone, lag, degrees] of cannonChain) {
      const id = `${bone}${side}` as JointId;
      const t = Math.max(0, (progress - lag) / (1 - lag));
      const settle = t * t * (3 - 2 * t);
      const wave = Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t) * (1 - t) ** 2 * 3;
      const joint = from.joints[id];
      const kick = joint.mode === 'PIN' || joint.physicsMode === 'rigid' ? 0 : degrees * impulse * wave;
      pose.joints[id] = { ...pose.joints[id], localAngle: joint.localAngle +
        shortestAngleDelta(joint.localAngle, rest.joints[id].localAngle) * settle + (side === 'R' ? kick : -kick) };
    }
  }
  return pose;
}

export const CURSOR_PX_PER_SIM_FRAME = 6.5;
export const HIGH_ENERGY_POSE_THRESHOLD = 0.24;
export const ENERGY_BURST_MIN_MS = 500;
export const ENERGY_BURST_MAX_MS = 680;

export interface PoseEnergyMetrics {
  normalized: number;
  angularEnergy: number;
  strainEnergy: number;
  kineticEnergy: number;
  isHighEnergy: boolean;
  centroid: Point2D;
}

export interface PoseFrame60 {
  simFrameIndex: number;
  armature: ArmatureState;
  energy: number;
  isFinalFrame?: boolean;
}

export interface ProjectedPoseSelection {
  frame: PoseFrame60;
  sourceOffset: number;
  windowSize: number;
  strengthScore: number;
}

export interface EnergyBurstParticle {
  angleRad: number;
  distPx: number;
  radiusPx: number;
  opacity: number;
}

export interface EnergyBurstVisualFrame {
  active: boolean;
  progress: number;
  center: Point2D;
  coreRadiusPx: number;
  coreOpacity: number;
  outerRadiusPx: number;
  outerOpacity: number;
  shockwaveRadiusPx: number;
  shockwaveOpacity: number;
  particles: EnergyBurstParticle[];
}

const ENERGY_JOINT_WEIGHTS: Partial<Record<JointId, number>> = {
  lumbar: 1.35,
  thorax: 1.35,
  neck: 0.9,
  head: 0.9,
  humerusR: 1.5,
  humerusL: 1.5,
  forearmR: 1.25,
  forearmL: 1.25,
  handR: 0.95,
  handL: 0.95,
  femurR: 1.35,
  femurL: 1.35,
  shinR: 1.15,
  shinL: 1.15,
  footR: 0.8,
  footL: 0.8,
  swivelR: 1.1,
  swivelL: 1.1,
  hipR: 1.1,
  hipL: 1.1,
};

const DISTANCE_JOINT_KEYS: readonly JointId[] = [
  'pelvis',
  'lumbar',
  'thorax',
  'neck',
  'head',
  'humerusR',
  'forearmR',
  'handR',
  'humerusL',
  'forearmL',
  'handL',
  'femurR',
  'shinR',
  'footR',
  'femurL',
  'shinL',
  'footL',
  'swivelR',
  'swivelL',
  'hipR',
  'hipL',
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Measures pose energy in [0..1] from angular deviation vs T-pose, magnetic strain,
 * root/faceplate displacement, and release cursor velocity.
 */
export function computePoseEnergy(
  armature: ArmatureState,
  computedJoints?: Record<JointId, ComputedJoint>,
  releaseSpeedPxPerSec = 0
): PoseEnergyMetrics {
  const baseline = getTPoseBaseline();
  let weightedAngleSq = 0;
  let totalWeight = 0;
  let peakAngleRatio = 0;

  let centroidSumX = 0;
  let centroidSumY = 0;
  let centroidWeightSum = 0;

  for (const id of DISTANCE_JOINT_KEYS) {
    const cur = armature.joints[id];
    const base = baseline.joints[id];
    if (!cur || !base) continue;
    const weight = ENERGY_JOINT_WEIGHTS[id] ?? 0.7;
    const delta = Math.abs(shortestAngleDelta(cur.localAngle, base.localAngle));
    const ratio = clamp01(delta / 95);
    weightedAngleSq += weight * ratio * ratio;
    totalWeight += weight;
    if (ratio > peakAngleRatio) {
      peakAngleRatio = ratio;
    }

    if (computedJoints?.[id] && delta > 3) {
      const w = delta * weight;
      centroidSumX += computedJoints[id].x * w;
      centroidSumY += computedJoints[id].y * w;
      centroidWeightSum += w;
    }
  }

  const swivelRDelta = Math.abs(shortestAngleDelta(armature.armSwivelR ?? 0, 0));
  const swivelLDelta = Math.abs(shortestAngleDelta(armature.armSwivelL ?? 0, 0));
  const rootRotDelta = Math.abs(shortestAngleDelta(armature.rootRotation, 0));
  const faceplateOffset = Math.hypot(
    armature.faceplateOffsetX ?? 0,
    armature.faceplateOffsetY ?? 0
  );
  const neckCollarSep = Math.hypot(
    armature.neckCollarSeparation?.x ?? 0,
    armature.neckCollarSeparation?.y ?? 0
  );
  const shoulderSep = Math.hypot(
    armature.shoulderSwivelSeparation?.x ?? 0,
    armature.shoulderSwivelSeparation?.y ?? 0
  );

  const rmsAngle = totalWeight > 0 ? Math.sqrt(weightedAngleSq / totalWeight) : 0;
  const extraAngleRatio = clamp01(
    Math.max(rootRotDelta / 55, (swivelRDelta + swivelLDelta) / 220, faceplateOffset / 110)
  );
  const angularEnergy = clamp01(rmsAngle * 0.85 + peakAngleRatio * 0.55 + extraAngleRatio * 0.45);

  let maxComputedStrain = 0;
  if (computedJoints) {
    maxComputedStrain = Math.max(
      computedJoints.neck?.neckCollarPressureRatio ?? 0,
      computedJoints.swivelR?.shoulderSwivelPressureRatio ?? 0,
      computedJoints.swivelL?.shoulderSwivelPressureRatio ?? 0,
      computedJoints.pelvis?.loinStretchRatio ?? 0
    );
  }
  const separationStrain = clamp01(Math.max(neckCollarSep / 36, shoulderSep / 36));
  const strainEnergy = clamp01(Math.max(maxComputedStrain, separationStrain));

  const kineticEnergy = clamp01(releaseSpeedPxPerSec / 1600);
  const normalized = clamp01(
    Math.max(
      angularEnergy * 0.78 + strainEnergy * 0.34 + kineticEnergy * 0.22,
      peakAngleRatio * 0.72,
      strainEnergy * 0.92
    )
  );

  let centroid: Point2D = computedJoints?.lumbar
    ? { x: computedJoints.lumbar.x, y: computedJoints.lumbar.y }
    : { x: armature.rootX, y: armature.rootY };

  if (centroidWeightSum > 1e-3) {
    const bodyMid = computedJoints?.thorax ?? computedJoints?.lumbar;
    const rawCx = centroidSumX / centroidWeightSum;
    const rawCy = centroidSumY / centroidWeightSum;
    if (bodyMid) {
      // Blend toward torso/navel so the ball anchors around the dynamic center of energy
      centroid = {
        x: rawCx * 0.55 + bodyMid.x * 0.45,
        y: rawCy * 0.55 + bodyMid.y * 0.45,
      };
    } else {
      centroid = { x: rawCx, y: rawCy };
    }
  }

  return {
    normalized,
    angularEnergy,
    strainEnergy,
    kineticEnergy,
    isHighEnergy: normalized >= HIGH_ENERGY_POSE_THRESHOLD,
    centroid,
  };
}

/**
 * Computes weighted silhouette distance between two armatures (used for 12fps keyframe contrast
 * and apex detection across 60fps simulation buffers).
 */
export function computeArmaturePoseDistance(a: ArmatureState, b: ArmatureState): number {
  let sum = 0;
  for (const id of DISTANCE_JOINT_KEYS) {
    const jA = a.joints[id];
    const jB = b.joints[id];
    if (!jA || !jB) continue;
    const weight = ENERGY_JOINT_WEIGHTS[id] ?? 0.7;
    const spec = JOINT_SPEC_MAP[id];
    const lenFactor = spec ? Math.max(0.4, Math.min(1.8, spec.lengthPx / 100)) : 1;
    sum += Math.abs(shortestAngleDelta(jA.localAngle, jB.localAngle)) * weight * lenFactor;
  }
  sum += Math.abs(shortestAngleDelta(a.rootRotation, b.rootRotation)) * 1.4;
  sum += Math.abs(shortestAngleDelta(a.armSwivelR ?? 0, b.armSwivelR ?? 0)) * 0.65;
  sum += Math.abs(shortestAngleDelta(a.armSwivelL ?? 0, b.armSwivelL ?? 0)) * 0.65;
  sum += Math.hypot(a.rootX - b.rootX, a.rootY - b.rootY) * 0.5;
  sum +=
    Math.hypot(
      (a.faceplateOffsetX ?? 0) - (b.faceplateOffsetX ?? 0),
      (a.faceplateOffsetY ?? 0) - (b.faceplateOffsetY ?? 0)
    ) * 0.7;
  return sum;
}

/**
 * Scores a single 60fps candidate pose inside a 5-frame projection bucket.
 * Favors high silhouette energy, local extremum/turning-point apexes, and contrast
 * against the previously projected 12fps pose.
 */
export function scoreCandidatePoseStrength(
  windowFrames: readonly PoseFrame60[],
  index: number,
  lastProjected: ArmatureState | null
): number {
  const frame = windowFrames[index];
  if (!frame) return -Infinity;
  if (frame.isFinalFrame) {
    return 1000;
  }

  const prev = windowFrames[Math.max(0, index - 1)];
  const next = windowFrames[Math.min(windowFrames.length - 1, index + 1)];

  // 1. Intrinsic pose energy (big extensions, twists, strained poses)
  const energyComponent = frame.energy * 1.4;

  // 2. Local extremum / overshoot crest detection via discrete curvature & energy peak
  let apexComponent = 0;
  if (windowFrames.length >= 3 && index > 0 && index < windowFrames.length - 1) {
    const isEnergyPeak = frame.energy >= prev.energy && frame.energy >= next.energy;
    const dPrev = computeArmaturePoseDistance(frame.armature, prev.armature);
    const dNext = computeArmaturePoseDistance(frame.armature, next.armature);
    const span = computeArmaturePoseDistance(prev.armature, next.armature);
    // Triangle inequality excess measures directional reversal (overshoot turning point)
    const reversalRatio = clamp01((dPrev + dNext - span) / Math.max(12, dPrev + dNext));
    apexComponent = (isEnergyPeak ? 0.55 : 0) + reversalRatio * 0.85;
  } else if (windowFrames.length >= 2) {
    const neighbor = index === 0 ? next : prev;
    if (frame.energy > neighbor.energy) {
      apexComponent = 0.28;
    }
  }

  // 3. Contrast against previously projected pose on screen
  const contrastComponent = lastProjected
    ? clamp01(computeArmaturePoseDistance(frame.armature, lastProjected) / 140) * 0.55
    : 0.25;

  return energyComponent + apexComponent + contrastComponent;
}

/**
 * Projects a single strongest pose out of a 60fps window (typically 5 frames -> 12fps).
 * Explicitly evaluates all frames rather than naively taking every 5th frame.
 */
export function selectStrongestPoseFromWindow(
  windowFrames: readonly PoseFrame60[],
  lastProjected: ArmatureState | null
): ProjectedPoseSelection {
  if (windowFrames.length === 0) {
    throw new Error('Cannot select strongest pose from empty window.');
  }
  let bestOffset = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < windowFrames.length; i++) {
    const score = scoreCandidatePoseStrength(windowFrames, i, lastProjected);
    if (score > bestScore) {
      bestScore = score;
      bestOffset = i;
    }
  }

  return {
    frame: windowFrames[bestOffset],
    sourceOffset: bestOffset,
    windowSize: windowFrames.length,
    strengthScore: bestScore,
  };
}

/**
 * Converts user cursor movement distance + elapsed time into 60fps simulation frame advance.
 */
export function computeCursorPaceSimFrames(
  cursorDeltaPx: number,
  dtMs: number,
  options?: { minMoveThresholdPx?: number }
): { simFrames: number; speedPxPerSec: number } {
  const safeDtSec = Math.max(0.004, dtMs / 1000);
  const speedPxPerSec = cursorDeltaPx / safeDtSec;
  const threshold = options?.minMoveThresholdPx ?? 0.4;
  if (cursorDeltaPx < threshold) {
    return { simFrames: 0, speedPxPerSec: 0 };
  }
  const paceFrames = Math.max(1, Math.min(5, cursorDeltaPx / CURSOR_PX_PER_SIM_FRAME));
  return { simFrames: paceFrames, speedPxPerSec };
}

/**
 * Computes duration (in 60fps frames and ms) for the burst-and-correct sequence.
 */
export function computeBurstSequenceDurationMs(energy: number): number {
  const e = clamp01(energy);
  const rawMs = ENERGY_BURST_MIN_MS + (ENERGY_BURST_MAX_MS - ENERGY_BURST_MIN_MS) * e;
  // Quantize to an exact 60fps / 12fps-aligned frame count (e.g. 30, 35, or 40 sim frames)
  const simFrames = Math.max(
    30,
    Math.round(rawMs / SIM_FRAME_MS / SIM_FRAMES_PER_PROJECTED) * SIM_FRAMES_PER_PROJECTED
  );
  return Math.round(simFrames * SIM_FRAME_MS);
}

function extrapolateOutwardFromRest(
  rest: ArmatureState,
  pose: ArmatureState,
  gain: number
): ArmatureState {
  if (gain <= 1e-4) return pose;
  const nextJoints = { ...pose.joints };
  for (const key of Object.keys(pose.joints) as JointId[]) {
    const jPose = pose.joints[key];
    const jRest = rest.joints[key] ?? jPose;
    const outDelta = shortestAngleDelta(jRest.localAngle, jPose.localAngle);
    nextJoints[key] = {
      ...jPose,
      localAngle: jPose.localAngle + outDelta * gain,
    };
  }
  return {
    ...pose,
    rootRotation:
      pose.rootRotation + shortestAngleDelta(rest.rootRotation, pose.rootRotation) * gain,
    armSwivelR:
      (pose.armSwivelR ?? 0) +
      shortestAngleDelta(rest.armSwivelR ?? 0, pose.armSwivelR ?? 0) * gain,
    armSwivelL:
      (pose.armSwivelL ?? 0) +
      shortestAngleDelta(rest.armSwivelL ?? 0, pose.armSwivelL ?? 0) * gain,
    faceplateOffsetX:
      (pose.faceplateOffsetX ?? 0) +
      ((pose.faceplateOffsetX ?? 0) - (rest.faceplateOffsetX ?? 0)) * gain,
    faceplateOffsetY:
      (pose.faceplateOffsetY ?? 0) +
      ((pose.faceplateOffsetY ?? 0) - (rest.faceplateOffsetY ?? 0)) * gain,
    neckCollarSeparation: {
      x:
        (pose.neckCollarSeparation?.x ?? 0) +
        ((pose.neckCollarSeparation?.x ?? 0) - (rest.neckCollarSeparation?.x ?? 0)) * gain,
      y:
        (pose.neckCollarSeparation?.y ?? 0) +
        ((pose.neckCollarSeparation?.y ?? 0) - (rest.neckCollarSeparation?.y ?? 0)) * gain,
    },
    shoulderSwivelSeparation: {
      x:
        (pose.shoulderSwivelSeparation?.x ?? 0) +
        ((pose.shoulderSwivelSeparation?.x ?? 0) - (rest.shoulderSwivelSeparation?.x ?? 0)) * gain,
      y:
        (pose.shoulderSwivelSeparation?.y ?? 0) +
        ((pose.shoulderSwivelSeparation?.y ?? 0) - (rest.shoulderSwivelSeparation?.y ?? 0)) * gain,
    },
    joints: nextJoints,
  };
}

/**
 * During the burst-and-correct sequence, the rig fires an initial outward energy impulse
 * in frames 0..6 before snapping cleanly back into T-Pose with damped elastic settle.
 */
export function evaluateBurstCorrectionFrame(
  fromArmature: ArmatureState,
  toArmature: ArmatureState,
  progress: number,
  energy: number
): ArmatureState {
  const t = clamp01(progress);
  if (t >= 1) return toArmature;
  if (t <= 0) return fromArmature;

  // Brief outward burst coil/impulse during the initial burst flash (t < 0.14),
  // then crisp elastic snap-back correction over the remaining sequence.
  const recoilGain = 0.08 + clamp01(energy) * 0.14;
  if (t < 0.14) {
    const recoilPhase = Math.sin((t / 0.14) * Math.PI);
    return extrapolateOutwardFromRest(toArmature, fromArmature, recoilGain * recoilPhase);
  }

  const settleT = (t - 0.14) / 0.86;
  const elasticT = evaluateTransitionEasing(settleT, 'elastic');
  return interpolateArmatures(fromArmature, toArmature, elasticT, 'linear');
}

/**
 * Computes visual geometry for the expanding/correcting green energy ball burst.
 */
export function computeEnergyBurstVisualFrame(
  progress: number,
  energy: number,
  center: Point2D
): EnergyBurstVisualFrame {
  const t = clamp01(progress);
  const e = clamp01(energy);
  if (t <= 0 || t >= 1) {
    return {
      active: false,
      progress: t,
      center,
      coreRadiusPx: 0,
      coreOpacity: 0,
      outerRadiusPx: 0,
      outerOpacity: 0,
      shockwaveRadiusPx: 0,
      shockwaveOpacity: 0,
      particles: [],
    };
  }

  const maxBallRadius = 115 + e * 185;

  // Fast outward explosion (0 -> 0.34), sustained pulse while pose corrects (0.34 -> 0.56),
  // clean dissipation into figure center as pose locks back to T-Pose (0.56 -> 1.0)
  let radiusScale: number;
  let coreOpacity: number;
  let outerOpacity: number;

  if (t < 0.34) {
    const u = t / 0.34;
    radiusScale = 1 - Math.pow(1 - u, 3);
    coreOpacity = 0.96;
    outerOpacity = 0.88 * Math.min(1, u * 1.6);
  } else if (t < 0.58) {
    const u = (t - 0.34) / 0.24;
    radiusScale = 1 + Math.sin(u * Math.PI) * 0.12 - u * 0.15;
    coreOpacity = 0.96 - u * 0.26;
    outerOpacity = 0.88 - u * 0.22;
  } else {
    const u = (t - 0.58) / 0.42;
    const smoothU = u * u * (3 - 2 * u);
    radiusScale = Math.max(0.08, 0.85 * (1 - smoothU * 0.86));
    coreOpacity = 0.7 * (1 - smoothU);
    outerOpacity = 0.66 * (1 - smoothU);
  }

  const outerRadiusPx = maxBallRadius * radiusScale;
  const coreRadiusPx = outerRadiusPx * (0.46 + 0.18 * (1 - t));
  const shockU = clamp01(t / 0.78);
  const shockEase = 1 - Math.pow(1 - shockU, 2.4);
  const shockwaveRadiusPx = maxBallRadius * (0.35 + shockEase * 1.15);
  const shockwaveOpacity = Math.max(0, (1 - shockU) * (0.85 + e * 0.15));

  const particleCount = 12;
  const particles: EnergyBurstParticle[] = [];
  for (let i = 0; i < particleCount; i++) {
    const angleRad = (i / particleCount) * Math.PI * 2 + (i % 2 === 0 ? 0.12 : -0.09);
    const speedFactor = 0.82 + ((i * 37) % 10) * 0.04;
    const distPx = outerRadiusPx * (0.68 + shockEase * 0.58 * speedFactor);
    const particleOpacity = Math.max(0, (1 - t) * (i % 2 === 0 ? 0.92 : 0.72));
    particles.push({
      angleRad,
      distPx,
      radiusPx: (4.2 + e * 4.5) * (1 - t * 0.65),
      opacity: particleOpacity,
    });
  }

  return {
    active: true,
    progress: t,
    center,
    coreRadiusPx,
    coreOpacity,
    outerRadiusPx,
    outerOpacity,
    shockwaveRadiusPx,
    shockwaveOpacity,
    particles,
  };
}

export const FINGER_LASER_RETRACT_FRAMES = 3;
export const FINGER_LASER_INERTIA_FRAMES = 2;
export const FINGER_LASER_TOTAL_FRAMES =
  FINGER_LASER_RETRACT_FRAMES + FINGER_LASER_INERTIA_FRAMES;
export const FINGER_LASER_RELEASE_DURATION_MS = Math.round(
  FINGER_LASER_TOTAL_FRAMES * PROJECT_FRAME_MS
);

export interface FingerLaserReleaseFrame {
  armature: ArmatureState;
  beamActive: boolean;
  beamStart: Point2D;
  beamEnd: Point2D;
  beamFraction: number;
  dotOpacity: number;
  phase: 'retracting' | 'inertia' | 'settled';
  frameNumber: number;
  ripplePathD?: string;
  rippleAmp?: number;
}

export function computeTapeRipplePath(
  start: Point2D,
  end: Point2D,
  rippleAmp: number,
  waveCount = 3.5
): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1 || rippleAmp < 0.2) {
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} L ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  }
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  const steps = 24;
  const points: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    // Window envelope dampens ripple to exactly 0 at both endpoints
    const envelope = Math.sin(s * Math.PI);
    const wave = Math.sin(s * Math.PI * 2 * waveCount) * rippleAmp * envelope;
    const px = start.x + ux * len * s + nx * wave;
    const py = start.y + uy * len * s + ny * wave;
    points.push({ x: px, y: py });
  }

  let pathD = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length; i++) {
    pathD += ` L ${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}`;
  }
  return pathD;
}

function extrapolatePastRestPose(
  fromArmature: ArmatureState,
  toArmature: ArmatureState,
  overshootGain: number
): ArmatureState {
  if (Math.abs(overshootGain) <= 1e-5) return toArmature;
  const nextJoints = { ...toArmature.joints };
  for (const key of Object.keys(toArmature.joints) as JointId[]) {
    const jFrom = fromArmature.joints[key];
    const jTo = toArmature.joints[key];
    if (!jFrom || !jTo) continue;
    const travelDelta = shortestAngleDelta(jFrom.localAngle, jTo.localAngle);
    nextJoints[key] = {
      ...jTo,
      localAngle: jTo.localAngle + travelDelta * overshootGain,
    };
  }
  return {
    ...toArmature,
    rootRotation:
      toArmature.rootRotation +
      shortestAngleDelta(fromArmature.rootRotation, toArmature.rootRotation) * overshootGain,
    joints: nextJoints,
  };
}

/**
 * Evaluates a finger laser pointer release:
 * - Frames 1..3: measuring-tape retraction with dynamic wave ripple into fingertip
 * - Frames 4..5: 2 frames of inertia overshoot & damped settle back into T-Pose
 */
export function computeFingerLaserReleaseFrame(
  fromArmature: ArmatureState,
  toArmature: ArmatureState,
  tipOrigin: Point2D,
  dotAtRelease: Point2D,
  progress: number,
  side: 'R' | 'L' = 'R'
): FingerLaserReleaseFrame {
  const p = clamp01(progress);
  const frameProgress = p * FINGER_LASER_TOTAL_FRAMES;
  const frameNumber = Math.min(FINGER_LASER_TOTAL_FRAMES, Math.floor(frameProgress) + 1);

  if (p >= 1) {
    return {
      armature: toArmature,
      beamActive: false,
      beamStart: tipOrigin,
      beamEnd: tipOrigin,
      beamFraction: 0,
      dotOpacity: 0,
      phase: 'settled',
      frameNumber: FINGER_LASER_TOTAL_FRAMES,
    };
  }

  if (frameProgress <= FINGER_LASER_RETRACT_FRAMES) {
    const u = clamp01(frameProgress / FINGER_LASER_RETRACT_FRAMES);
    // Measuring tape accelerates rapidly back into the fingertip over the first 3 frames
    const retractPull = u * u;
    const beamFraction = Math.max(0, 1 - retractPull);
    const beamEnd: Point2D = {
      x: tipOrigin.x + (dotAtRelease.x - tipOrigin.x) * beamFraction,
      y: tipOrigin.y + (dotAtRelease.y - tipOrigin.y) * beamFraction,
    };
    const rippleAmp = Math.sin(u * Math.PI) * 16;
    const ripplePathD = computeTapeRipplePath(tipOrigin, beamEnd, rippleAmp, 3.5);
    return {
      // Keep the hand snapped at the release pose until the tape reaches the
      // fingertip. The body recoil belongs to the following inertia phase.
      armature: fromArmature,
      beamActive: beamFraction > 0.01,
      beamStart: tipOrigin,
      beamEnd,
      beamFraction,
      dotOpacity: Math.max(0, 1 - Math.pow(u, 0.65)),
      phase: 'retracting',
      frameNumber,
      ripplePathD,
      rippleAmp,
    };
  }

  const u2 = clamp01(
    (frameProgress - FINGER_LASER_RETRACT_FRAMES) / FINGER_LASER_INERTIA_FRAMES
  );
  // 2 frames of inertia: frame 4 carries momentum past rest, frame 5 rebounds cleanly to zero
  const inertiaGain = Math.sin(u2 * Math.PI * 1.5) * (1 - u2) * 0.34;
  const settle = extrapolatePastRestPose(fromArmature, toArmature, inertiaGain);
  const joints = { ...settle.joints };
  const sign = side === 'R' ? 1 : -1;
  for (const id of [`forearm${side}`, `humerus${side}`] as const) {
    const joint = joints[id];
    if (joint.mode === 'PIN' || joint.physicsMode === 'rigid') continue;
    const kick = id.startsWith('forearm') ? 22 : -12;
    joints[id] = { ...joint, localAngle: joint.localAngle + kick * sign * inertiaGain };
  }
  return {
    armature: { ...settle, joints },
    beamActive: false,
    beamStart: tipOrigin,
    beamEnd: tipOrigin,
    beamFraction: 0,
    dotOpacity: 0,
    phase: 'inertia',
    frameNumber,
  };
}

export interface LoinRubberBandFrame {
  armature: ArmatureState;
  progress: number;
  phase: 'launching' | 'apex' | 'landing' | 'settled';
  launchHeight: number;
}

export const LOIN_RUBBER_BAND_DURATION_MS = 620;

/**
 * Rubber band effect when pulling all the way down on the loin joint and letting go:
 * launches the figure upward into the air to the apex where extended toes just reach the ground,
 * then spring-settles into canonical grounded T-Pose.
 */
export function computeLoinRubberBandFrame(
  fromArmature: ArmatureState,
  toArmature: ArmatureState,
  pullDownY: number,
  progress: number,
  _groundY?: number
): LoinRubberBandFrame {
  const p = clamp01(progress);
  if (p >= 1) {
    return {
      armature: toArmature,
      progress: 1,
      phase: 'settled',
      launchHeight: 0,
    };
  }

  const effectivePull = Math.max(30, Math.min(220, pullDownY));
  const maxLaunchRise = effectivePull * 1.15;

  let phase: LoinRubberBandFrame['phase'] = 'launching';
  let riseOffset = 0;
  let toePointAngle = 0;

  if (p <= 0.38) {
    phase = 'launching';
    const u = p / 0.38;
    const surge = 1 - Math.pow(1 - u, 2.2);
    riseOffset = maxLaunchRise * surge;
    toePointAngle = 36 * surge;
  } else if (p <= 0.72) {
    phase = 'apex';
    const u = (p - 0.38) / (0.72 - 0.38);
    const fall = Math.sin((1 - u) * Math.PI * 0.5);
    riseOffset = maxLaunchRise * fall;
    toePointAngle = 36 * Math.max(0, 1 - u * 0.7);
  } else {
    phase = 'landing';
    const u = (p - 0.72) / (1 - 0.72);
    riseOffset = -Math.sin(u * Math.PI) * 12 * (1 - u);
    toePointAngle = 0;
  }

  const baseT = Math.min(1, p * 1.5);
  const basePose = interpolateArmatures(fromArmature, toArmature, baseT, 'linear');

  const launchArmature: ArmatureState = {
    ...basePose,
    rootY: toArmature.rootY - riseOffset,
    joints: {
      ...basePose.joints,
      ...(toePointAngle > 1
        ? {
            footR: {
              ...basePose.joints.footR,
              localAngle: basePose.joints.footR.localAngle + toePointAngle,
            },
            footL: {
              ...basePose.joints.footL,
              localAngle: basePose.joints.footL.localAngle - toePointAngle,
            },
            toeR: {
              ...basePose.joints.toeR,
              localAngle: basePose.joints.toeR.localAngle - toePointAngle * 0.5,
            },
            toeL: {
              ...basePose.joints.toeL,
              localAngle: basePose.joints.toeL.localAngle + toePointAngle * 0.5,
            },
          }
        : {}),
    },
  };

  return {
    armature: launchArmature,
    progress: p,
    phase,
    launchHeight: riseOffset,
  };
}

export interface TapeGraduationTick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isMajor: boolean;
}

/**
 * Generates measuring tape graduation ticks along the laser ribbon vector.
 * Major ticks every 32px, minor ticks every 8px.
 */
export function computeMeasuringTapeTicks(
  start: Point2D,
  end: Point2D,
  majorStepPx = 32,
  minorStepPx = 8,
  halfWidthPx = 3.5
): TapeGraduationTick[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 12) return [];

  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;

  const ticks: TapeGraduationTick[] = [];
  const startOffset = 8;
  const endOffset = dist - 8;

  for (let d = startOffset; d <= endOffset; d += minorStepPx) {
    const isMajor =
      Math.round(d) % majorStepPx < minorStepPx * 0.5 ||
      Math.round(d - startOffset) % majorStepPx === 0;
    const tickLen = isMajor ? halfWidthPx : halfWidthPx * 0.55;
    const px = start.x + ux * d;
    const py = start.y + uy * d;
    ticks.push({
      x1: px - nx * tickLen,
      y1: py - ny * tickLen,
      x2: px + nx * tickLen,
      y2: py + ny * tickLen,
      isMajor,
    });
  }
  return ticks;
}

export interface LaserBouncePathResult {
  segments: Point2D[];
  totalDistance: number;
  segmentDistances: number[];
  cumulativeDistances: number[];
  bounceCount: number;
  returnPoint: Point2D;
}

/**
 * Calculates a multi-bounce specular reflection ray path (2 to 7 bounces)
 * within stage bounds, followed by a final return vector aimed at targetReturnPoint (faceplate).
 */
export function computeLaserBouncePath(
  start: Point2D,
  aim: Point2D,
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  targetReturnPoint: Point2D,
  requestedBounceCount?: number
): LaserBouncePathResult {
  const bounceCount =
    requestedBounceCount !== undefined
      ? Math.max(2, Math.min(7, Math.round(requestedBounceCount)))
      : 2 + Math.floor(Math.random() * 6); // 2..7

  const points: Point2D[] = [start];
  let curX = start.x;
  let curY = start.y;
  let dx = aim.x - start.x;
  let dy = aim.y - start.y;
  let len = Math.hypot(dx, dy);
  if (len < 1e-4) {
    dx = 1;
    dy = 0;
    len = 1;
  }
  let vx = dx / len;
  let vy = dy / len;

  for (let i = 0; i < bounceCount; i++) {
    let minT = Number.POSITIVE_INFINITY;
    let hitNormal: 'x' | 'y' = 'x';

    if (vx > 1e-5) {
      const t = (bounds.maxX - curX) / vx;
      if (t > 1e-3 && t < minT) {
        minT = t;
        hitNormal = 'x';
      }
    } else if (vx < -1e-5) {
      const t = (bounds.minX - curX) / vx;
      if (t > 1e-3 && t < minT) {
        minT = t;
        hitNormal = 'x';
      }
    }

    if (vy > 1e-5) {
      const t = (bounds.maxY - curY) / vy;
      if (t > 1e-3 && t < minT) {
        minT = t;
        hitNormal = 'y';
      }
    } else if (vy < -1e-5) {
      const t = (bounds.minY - curY) / vy;
      if (t > 1e-3 && t < minT) {
        minT = t;
        hitNormal = 'y';
      }
    }

    if (!Number.isFinite(minT) || minT <= 0) {
      minT = 200;
    }

    curX += vx * minT;
    curY += vy * minT;
    curX = Math.max(bounds.minX, Math.min(bounds.maxX, curX));
    curY = Math.max(bounds.minY, Math.min(bounds.maxY, curY));

    points.push({ x: curX, y: curY });

    if (hitNormal === 'x') {
      vx = -vx;
    } else {
      vy = -vy;
    }
  }

  // Final return bounce straight back to the faceplate
  points.push({ x: targetReturnPoint.x, y: targetReturnPoint.y });

  const segmentDistances: number[] = [];
  const cumulativeDistances: number[] = [0];
  let totalDistance = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const d = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segmentDistances.push(d);
    totalDistance += d;
    cumulativeDistances.push(totalDistance);
  }

  return {
    segments: points,
    totalDistance,
    segmentDistances,
    cumulativeDistances,
    bounceCount,
    returnPoint: targetReturnPoint,
  };
}

export interface BouncingFireballFrame {
  active: boolean;
  progress: number;
  currentPoint: Point2D;
  tailPoint: Point2D;
  segmentIndex: number;
  isReturning: boolean;
  isImpact: boolean;
  coreRadiusPx: number;
  haloRadiusPx: number;
  opacity: number;
  hitBounces: Point2D[];
  recentBounce: Point2D | null;
  recentBounceProgress: number;
  pathPolyline: string;
}

export function computeBouncingFireballFrame(
  pathResult: LaserBouncePathResult,
  progress: number
): BouncingFireballFrame {
  const p = Math.max(0, Math.min(1, progress));
  const { segments, totalDistance, cumulativeDistances, bounceCount } = pathResult;
  if (segments.length < 2 || totalDistance <= 0) {
    const pt = segments[0] ?? { x: 824, y: 540 };
    return {
      active: false,
      progress: 1,
      currentPoint: pt,
      tailPoint: pt,
      segmentIndex: 0,
      isReturning: false,
      isImpact: true,
      coreRadiusPx: 24,
      haloRadiusPx: 56,
      opacity: 0,
      hitBounces: [],
      recentBounce: null,
      recentBounceProgress: 1,
      pathPolyline: '',
    };
  }

  const travelDist = p * totalDistance;
  const tailDist = Math.max(0, travelDist - 120 * (1 - p * 0.4));

  const sampleAtDist = (d: number): { pt: Point2D; segIdx: number } => {
    if (d <= 0) return { pt: segments[0], segIdx: 0 };
    if (d >= totalDistance) return { pt: segments[segments.length - 1], segIdx: segments.length - 2 };
    for (let i = 0; i < cumulativeDistances.length - 1; i++) {
      if (d <= cumulativeDistances[i + 1]) {
        const segLen = cumulativeDistances[i + 1] - cumulativeDistances[i];
        const segP = segLen > 1e-4 ? (d - cumulativeDistances[i]) / segLen : 0;
        return {
          pt: {
            x: segments[i].x + (segments[i + 1].x - segments[i].x) * segP,
            y: segments[i].y + (segments[i + 1].y - segments[i].y) * segP,
          },
          segIdx: i,
        };
      }
    }
    return { pt: segments[segments.length - 1], segIdx: segments.length - 2 };
  };

  const head = sampleAtDist(travelDist);
  const tail = sampleAtDist(tailDist);

  const hitBounces: Point2D[] = [];
  let recentBounce: Point2D | null = null;
  let recentBounceProgress = 1;

  for (let i = 1; i <= bounceCount; i++) {
    const bounceDist = cumulativeDistances[i];
    if (travelDist >= bounceDist) {
      hitBounces.push(segments[i]);
      const distPastBounce = travelDist - bounceDist;
      if (distPastBounce < 240) {
        recentBounce = segments[i];
        recentBounceProgress = distPastBounce / 240;
      }
    }
  }

  const isReturning = head.segIdx >= bounceCount;
  const isImpact = p >= 0.98;

  const coreRadiusPx = 22 + Math.sin(p * Math.PI) * 10;
  const haloRadiusPx = coreRadiusPx * 2.5;
  const opacity = p >= 1 ? 0 : 1;

  const pathPolyline = segments.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');

  return {
    active: p < 1,
    progress: p,
    currentPoint: head.pt,
    tailPoint: tail.pt,
    segmentIndex: head.segIdx,
    isReturning,
    isImpact,
    coreRadiusPx,
    haloRadiusPx,
    opacity,
    hitBounces,
    recentBounce,
    recentBounceProgress,
    pathPolyline,
  };
}

export const RECOIL_TOTAL_FRAMES = 6;
export const RECOIL_FRAME_DURATION_MS = Math.round(2 * PROJECT_FRAME_MS);

export interface FigureRecoilFrame {
  frameNumber: 1 | 2 | 3 | 4 | 5 | 6;
  armature: ArmatureState;
  recoilIntensity: number;
  isFinal: boolean;
}

/**
 * 6-frame recoil kinematics upon fireball impact returning to the faceplate.
 * Frames 1-3 absorb the blast into deep backward head/neck/spine recoil.
 * Frames 4-5 counter-flex and spring-dampen forward.
 * Frame 6 settles cleanly back into the rest pose.
 */
export function computeFigureRecoilFrame(
  baseArmature: ArmatureState,
  frameNumber: number
): FigureRecoilFrame {
  const f = Math.max(1, Math.min(6, Math.round(frameNumber))) as 1 | 2 | 3 | 4 | 5 | 6;

  const deltas: Record<
    1 | 2 | 3 | 4 | 5 | 6,
    {
      head: number;
      neck: number;
      thorax: number;
      lumbar: number;
      humerusR: number;
      humerusL: number;
      forearmR: number;
      forearmL: number;
      handR: number;
      handL: number;
      femurR: number;
      femurL: number;
      shinR: number;
      shinL: number;
      rootY: number;
      faceplateY: number;
      intensity: number;
    }
  > = {
    1: {
      head: -14,
      neck: -9,
      thorax: -6,
      lumbar: -3,
      humerusR: 8,
      humerusL: -8,
      forearmR: 16,
      forearmL: -16,
      handR: 10,
      handL: -10,
      femurR: 3,
      femurL: -3,
      shinR: 4,
      shinL: -4,
      rootY: -4,
      faceplateY: -6,
      intensity: 0.65,
    },
    2: {
      head: -24,
      neck: -16,
      thorax: -12,
      lumbar: -6,
      humerusR: 15,
      humerusL: -15,
      forearmR: 28,
      forearmL: -28,
      handR: 16,
      handL: -16,
      femurR: 6,
      femurL: -6,
      shinR: 8,
      shinL: -8,
      rootY: 6,
      faceplateY: -10,
      intensity: 1.0,
    },
    3: {
      head: -17,
      neck: -11,
      thorax: -8,
      lumbar: -4,
      humerusR: 10,
      humerusL: -10,
      forearmR: 18,
      forearmL: -18,
      handR: 10,
      handL: -10,
      femurR: 4,
      femurL: -4,
      shinR: 5,
      shinL: -5,
      rootY: 4,
      faceplateY: -7,
      intensity: 0.72,
    },
    4: {
      head: 6,
      neck: 4,
      thorax: 6,
      lumbar: 3,
      humerusR: -4,
      humerusL: 4,
      forearmR: -6,
      forearmL: 6,
      handR: -4,
      handL: 4,
      femurR: -2,
      femurL: 2,
      shinR: -3,
      shinL: 3,
      rootY: -2,
      faceplateY: 3,
      intensity: 0.35,
    },
    5: {
      head: -2,
      neck: -1,
      thorax: -2,
      lumbar: -1,
      humerusR: 1,
      humerusL: -1,
      forearmR: 2,
      forearmL: -2,
      handR: 1,
      handL: -1,
      femurR: 0,
      femurL: 0,
      shinR: 0,
      shinL: 0,
      rootY: 0,
      faceplateY: -1,
      intensity: 0.12,
    },
    6: {
      head: 0,
      neck: 0,
      thorax: 0,
      lumbar: 0,
      humerusR: 0,
      humerusL: 0,
      forearmR: 0,
      forearmL: 0,
      handR: 0,
      handL: 0,
      femurR: 0,
      femurL: 0,
      shinR: 0,
      shinL: 0,
      rootY: 0,
      faceplateY: 0,
      intensity: 0,
    },
  };

  const d = deltas[f];
  const nextJoints = { ...baseArmature.joints };
  const applyDelta = (id: JointId, deg: number) => {
    if (nextJoints[id]) {
      nextJoints[id] = {
        ...nextJoints[id],
        localAngle: nextJoints[id].localAngle + deg,
      };
    }
  };

  applyDelta('head', d.head);
  applyDelta('neck', d.neck);
  applyDelta('thorax', d.thorax);
  applyDelta('lumbar', d.lumbar);
  applyDelta('humerusR', d.humerusR);
  applyDelta('humerusL', d.humerusL);
  applyDelta('forearmR', d.forearmR);
  applyDelta('forearmL', d.forearmL);
  applyDelta('handR', d.handR);
  applyDelta('handL', d.handL);
  applyDelta('femurR', d.femurR);
  applyDelta('femurL', d.femurL);
  applyDelta('shinR', d.shinR);
  applyDelta('shinL', d.shinL);

  const recoilArmature: ArmatureState = {
    ...baseArmature,
    rootY: baseArmature.rootY + d.rootY,
    faceplateOffsetY: (baseArmature.faceplateOffsetY ?? 0) + d.faceplateY,
    joints: nextJoints,
  };

  return {
    frameNumber: f,
    armature: recoilArmature,
    recoilIntensity: d.intensity,
    isFinal: f === 6,
  };
}

export const FACE_CANNON_TOTAL_FRAMES = 5;
export const FACE_CANNON_FRAME_DURATION_MS = Math.round(2 * PROJECT_FRAME_MS);

export interface FaceCannonRecoilFrame {
  frameNumber: 1 | 2 | 3 | 4 | 5;
  armature: ArmatureState;
  recoilIntensity: number;
  bouncedOnGround: boolean;
  isFinal: boolean;
}

/**
 * 5-frame cannon recoil for faceplate orb release (within 4-6 frames):
 * - Frame 1: Immediate cannon kick in the opposite vector of the orb shot.
 * - Frame 2: Peak opposite recoil + ground compression/impact at `groundY`.
 * - Frame 3: Ground bounce rebound back upward & toward `targetArmature`.
 * - Frame 4: Rapid dampened return settle near `targetArmature`.
 * - Frame 5: Exact clean return to `targetArmature` (T-pose if snapback is ON, or prior pose if OFF).
 */
export function computeFaceCannonRecoilFrame(
  fromArmature: ArmatureState,
  targetArmature: ArmatureState,
  aimVector: Point2D,
  power: number,
  groundY: number,
  frameNumber: number,
  canvasOrigin: Point2D
): FaceCannonRecoilFrame {
  const f = Math.max(1, Math.min(FACE_CANNON_TOTAL_FRAMES, Math.round(frameNumber))) as
    | 1
    | 2
    | 3
    | 4
    | 5;

  if (f === FACE_CANNON_TOTAL_FRAMES) {
    return {
      frameNumber: 5,
      armature: structuredClone(targetArmature),
      recoilIntensity: 0,
      bouncedOnGround: false,
      isFinal: true,
    };
  }

  const aimLen = Math.hypot(aimVector.x, aimVector.y);
  const ax = aimLen > 1e-4 ? aimVector.x / aimLen : 1;
  const ay = aimLen > 1e-4 ? aimVector.y / aimLen : 0;
  const rx = -ax;
  const ry = -ay;
  const horizontalSign = Math.abs(rx) > 0.08 ? rx : -1;
  const mag = Math.max(0.28, Math.min(1, Number.isFinite(power) ? power : 0.7));

  const keyframes: Record<
    1 | 2 | 3 | 4,
    {
      blendToTarget: number;
      recoilScale: number;
      bounceLiftY: number;
      kneeBend: number;
      intensity: number;
    }
  > = {
    1: {
      blendToTarget: 0.1,
      recoilScale: 0.85,
      bounceLiftY: 16,
      kneeBend: 0.48,
      intensity: 0.85,
    },
    2: {
      blendToTarget: 0.28,
      recoilScale: 1.0,
      bounceLiftY: 36,
      kneeBend: 0.92,
      intensity: 1.0,
    },
    3: {
      blendToTarget: 0.62,
      recoilScale: 0.24,
      bounceLiftY: -44,
      kneeBend: 0.0,
      intensity: 0.48,
    },
    4: {
      blendToTarget: 0.88,
      recoilScale: -0.14,
      bounceLiftY: 8,
      kneeBend: 0.22,
      intensity: 0.18,
    },
  };

  const k = keyframes[f];
  const base = interpolateArmatures(fromArmature, targetArmature, k.blendToTarget);
  const baseWorldPelvis = computeArmature(base, canvasOrigin).pelvis;
  const nextJoints = { ...base.joints };
  const addLocal = (id: JointId, deg: number) => {
    const rt = nextJoints[id];
    if (rt && rt.mode !== 'PIN' && rt.physicsMode !== 'rigid') {
      nextJoints[id] = { ...rt, localAngle: rt.localAngle + deg };
    }
  };

  const s = k.recoilScale * mag;
  addLocal('lumbar', horizontalSign * 13 * s);
  addLocal('thorax', horizontalSign * 16 * s);
  addLocal('neck', horizontalSign * 14 * s);
  addLocal('head', horizontalSign * 18 * s);
  addLocal('swivelR', horizontalSign * 14 * s);
  addLocal('swivelL', horizontalSign * 14 * s);
  addLocal('humerusR', (horizontalSign * 22 - 12 * Math.sign(k.recoilScale || 1)) * mag);
  addLocal('humerusL', (horizontalSign * 22 + 12 * Math.sign(k.recoilScale || 1)) * mag);
  addLocal('forearmR', 20 * s);
  addLocal('forearmL', -20 * s);

  const bend = k.kneeBend * mag;
  const rootTilt = horizontalSign * 10 * s;
  addLocal('femurR', 26 * bend);
  addLocal('femurL', -26 * bend);
  addLocal('shinR', -52 * bend);
  addLocal('shinL', 52 * bend);
  // Keep feet roughly level against the floor while flexing knees and pitching pelvis
  addLocal('footR', 26 * bend - rootTilt);
  addLocal('footL', -26 * bend - rootTilt);

  let candidate: ArmatureState = {
    ...base,
    isAnchorPinned: false,
    rootX: baseWorldPelvis.x + rx * 52 * s,
    rootY: baseWorldPelvis.y + (ry * 18 * Math.abs(k.recoilScale) + k.bounceLiftY) * mag,
    rootRotation: base.rootRotation + rootTilt,
    faceplateOffsetX: (base.faceplateOffsetX ?? 0) + rx * 14 * s,
    faceplateOffsetY: (base.faceplateOffsetY ?? 0) + ry * 10 * s,
    joints: nextJoints,
  };

  let computed = computeArmature(candidate, canvasOrigin);
  let lowestFootY = Math.max(
    computed.footR.y,
    computed.footL.y,
    computed.toeR.endY,
    computed.toeL.endY
  );
  let bouncedOnGround = f === 2 || f === 3;

  // Ensure Frame 2 reaches down to strike the ground before Frame 3 rebounds upward.
  if (f === 2 && lowestFootY < groundY) {
    const dropPx = groundY - lowestFootY;
    candidate = { ...candidate, rootY: candidate.rootY + dropPx };
    computed = computeArmature(candidate, canvasOrigin);
    lowestFootY = Math.max(
      computed.footR.y,
      computed.footL.y,
      computed.toeR.endY,
      computed.toeL.endY
    );
  }

  // Clamp at groundY so the whole body bounces off the floor instead of sinking below it.
  if (lowestFootY > groundY) {
    candidate = { ...candidate, rootY: candidate.rootY - (lowestFootY - groundY) };
    bouncedOnGround = true;
  }

  return {
    frameNumber: f,
    armature: candidate,
    recoilIntensity: k.intensity,
    bouncedOnGround,
    isFinal: false,
  };
}
