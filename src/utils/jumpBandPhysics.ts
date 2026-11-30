import { ArmatureState, Point2D } from '../types/rig';
import { interpolateArmatures } from './kinematics';

export interface LoinJumpBandSimulationState {
  active: boolean;
  phase: 'launch' | 'aerial' | 'impact' | 'recoil' | 'snap_t' | 'settled';
  rootX: number;
  rootY: number;
  vx: number;
  vy: number;
  groundY: number;
  restRootX: number;
  restRootY: number;
  pullDepth: number;
  restitution: number;
  kneeFlex: number;
  kneeFlexVelocity: number;
  airTimeSec: number;
  elapsedSec: number;
  settleProgress: number;
  randomSeed: number;
  jumpHeightPeak: number;
}

export interface LoinJumpBandStepResult {
  state: LoinJumpBandSimulationState;
  armature: ArmatureState;
  done: boolean;
}

/** Minimum downward pull distance (in stage px) to engage the jump band */
export const MIN_LOIN_JUMP_PULL_PX = 45;

/** Gravity in px / s^2 calibrated to an average human height in the studio */
export const JUMP_GRAVITY_PX_PER_SEC2 = 1450;

/** Knee spring constant for landing shock absorption */
export const KNEE_SPRING_K = 180;
/** Knee damping coefficient */
export const KNEE_DAMPING_C = 22;

/**
 * Checks whether dragging the pelvis down is deep enough to activate the elastic jump band.
 */
export function isLoinJumpBandPullEligible(
  pelvisY: number,
  restPelvisY: number,
  ankleY: number
): boolean {
  const pullDown = pelvisY - restPelvisY;
  if (pullDown < MIN_LOIN_JUMP_PULL_PX) return false;
  const totalSpanToAnkle = Math.max(80, ankleY - restPelvisY);
  return pullDown / totalSpanToAnkle >= 0.32;
}

/**
 * Computes the elastic bone stretch ratio (0 at rest, 1.0 when fully pulled to ankle level).
 */
export function computeLoinElasticStretch(
  pelvisY: number,
  restPelvisY: number,
  ankleY: number
): number {
  const pullDown = pelvisY - restPelvisY;
  if (pullDown <= 0) return 0;
  const span = Math.max(60, ankleY - restPelvisY);
  const ratio = pullDown / span;
  // Elastic spring resistance increases non-linearly
  return Math.max(0, Math.min(1.4, Math.pow(ratio, 0.95)));
}

/**
 * Initializes a real physics simulation state when releasing the stretched loin band.
 * Real physics with organic physical variance (not a canned loop).
 */
export function createJumpBandPhysicsState(options: {
  pullDownY: number;
  pullOffsetX?: number;
  restRootX: number;
  restRootY: number;
  ankleY: number;
  releaseVelocityY?: number;
  seed?: number;
}): LoinJumpBandSimulationState {
  const {
    pullDownY,
    pullOffsetX = 0,
    restRootX,
    restRootY,
    ankleY,
    releaseVelocityY = 0,
    seed = Math.random(),
  } = options;

  const effectivePull = Math.max(MIN_LOIN_JUMP_PULL_PX, Math.min(260, pullDownY));
  const span = Math.max(80, ankleY - restRootY);
  const pullRatio = Math.min(1.2, effectivePull / span);

  // Average person jump height is ~0.45m - 0.65m (~80-140px stage scale),
  // scaling with how deep the rubber band was stretched.
  // We add natural organic jitter so every single jump is uniquely physics-driven.
  const jitterFactor = 1 + (Math.sin(seed * 777.7) * 0.08); // +/- 8%
  const targetApexRise = (55 + pullRatio * 90) * jitterFactor;

  // v^2 = 2 * g * h
  const baseLaunchVy = -Math.sqrt(2 * JUMP_GRAVITY_PX_PER_SEC2 * targetApexRise);
  // Add release flick velocity contribution
  const flickBoost = Math.max(-120, Math.min(60, releaseVelocityY * 0.25));
  const vy = baseLaunchVy + flickBoost;

  // Slight horizontal sway depending on pull angle + organic variance
  const lateralTilt = Math.max(-35, Math.min(35, pullOffsetX));
  const vx = (lateralTilt * -0.7) + (Math.cos(seed * 999.9) * 14);

  // Restitution on ground impact: human knees absorb most energy, leaving a small recoil hop
  const restitution = 0.24 + Math.abs(Math.sin(seed * 333.3)) * 0.09; // 0.24 - 0.33

  return {
    active: true,
    phase: 'launch',
    rootX: restRootX,
    rootY: restRootY,
    vx,
    vy,
    groundY: restRootY, // equilibrium resting root Y
    restRootX,
    restRootY,
    pullDepth: effectivePull,
    restitution,
    kneeFlex: 0,
    kneeFlexVelocity: 0,
    airTimeSec: 0,
    elapsedSec: 0,
    settleProgress: 0,
    randomSeed: seed,
    jumpHeightPeak: 0,
  };
}

/**
 * Step numerical physics by dt seconds.
 * Simulates:
 * 1. Upward launch snap from rubber band tension
 * 2. Ballistic aerial trajectory (vy += g * dt, rootY += vy * dt)
 * 3. Apex hang & leg extension
 * 4. Ground landing impact & knee compression spring
 * 5. Recoil rebound
 * 6. Snap back to canonical T-pose
 */
export function stepJumpBandPhysics(
  state: LoinJumpBandSimulationState,
  dtSec: number,
  currentArmature: ArmatureState,
  tPoseArmature: ArmatureState
): LoinJumpBandStepResult {
  if (!state.active || state.phase === 'settled') {
    return {
      state: { ...state, active: false, phase: 'settled', settleProgress: 1 },
      armature: tPoseArmature,
      done: true,
    };
  }

  // Clamp delta time to avoid large integration instability
  const dt = Math.max(0.001, Math.min(0.04, dtSec));
  const s = { ...state };
  s.elapsedSec += dt;

  let nextArmature: ArmatureState = { ...currentArmature };

  if (s.phase === 'launch' || s.phase === 'aerial') {
    s.airTimeSec += dt;
    // Ballistic integration
    s.vy += JUMP_GRAVITY_PX_PER_SEC2 * dt;
    s.rootY += s.vy * dt;
    s.rootX += s.vx * dt * 0.98; // slight air drag

    const currentRise = s.groundY - s.rootY;
    if (currentRise > s.jumpHeightPeak) {
      s.jumpHeightPeak = currentRise;
    }

    if (s.rootY < s.groundY) {
      s.phase = 'aerial';
    }

    // Aerial body pose: toes point down slightly, arms flare outward naturally
    const riseRatio = Math.max(0, currentRise / Math.max(1, s.jumpHeightPeak || 60));
    const toeExtension = Math.min(28, riseRatio * 24);
    const armFloat = Math.sin(Math.min(Math.PI, s.airTimeSec * 4)) * 6;

    // Check for ground landing impact
    if (s.rootY >= s.groundY && s.vy > 0) {
      s.rootY = s.groundY;
      s.phase = 'impact';
      // Impact compresses knees based on landing velocity
      const impactSpeed = s.vy;
      s.kneeFlex = Math.min(50, impactSpeed * 0.08);
      s.kneeFlexVelocity = impactSpeed * 0.22;
      // Rebound upward velocity with restitution
      s.vy = -impactSpeed * s.restitution;
      s.vx *= 0.4;
    } else {
      nextArmature = {
        ...tPoseArmature,
        rootX: s.rootX,
        rootY: s.rootY,
        joints: {
          ...tPoseArmature.joints,
          pelvis: {
            ...tPoseArmature.joints.pelvis,
          },
          humerusR: {
            ...tPoseArmature.joints.humerusR,
            localAngle: tPoseArmature.joints.humerusR.localAngle - armFloat,
          },
          humerusL: {
            ...tPoseArmature.joints.humerusL,
            localAngle: tPoseArmature.joints.humerusL.localAngle + armFloat,
          },
          footR: {
            ...tPoseArmature.joints.footR,
            localAngle: tPoseArmature.joints.footR.localAngle + toeExtension,
          },
          footL: {
            ...tPoseArmature.joints.footL,
            localAngle: tPoseArmature.joints.footL.localAngle - toeExtension,
          },
        },
      };
      return { state: s, armature: nextArmature, done: false };
    }
  }

  if (s.phase === 'impact' || s.phase === 'recoil') {
    // Knee spring-mass-damper physics
    const springForce = -KNEE_SPRING_K * s.kneeFlex;
    const dampingForce = -KNEE_DAMPING_C * s.kneeFlexVelocity;
    const kneeAccel = springForce + dampingForce;
    s.kneeFlexVelocity += kneeAccel * dt;
    s.kneeFlex += s.kneeFlexVelocity * dt;

    // If there is residual rebound velocity, allow a small secondary hop
    if (Math.abs(s.vy) > 30) {
      s.vy += JUMP_GRAVITY_PX_PER_SEC2 * dt;
      s.rootY += s.vy * dt;
      if (s.rootY >= s.groundY) {
        s.rootY = s.groundY;
        s.vy = 0;
      }
    } else {
      s.rootY = s.groundY + Math.max(0, s.kneeFlex * 0.4);
    }

    // Slowly pull rootX back to restRootX
    s.rootX += (s.restRootX - s.rootX) * (dt * 6);

    const legSquatDeg = Math.max(0, s.kneeFlex * 0.85);

    if (Math.abs(s.kneeFlex) < 1.2 && Math.abs(s.kneeFlexVelocity) < 4 && s.rootY >= s.groundY - 1) {
      s.phase = 'snap_t';
      s.settleProgress = 0;
    }

    nextArmature = {
      ...tPoseArmature,
      rootX: s.rootX,
      rootY: s.rootY,
      joints: {
        ...tPoseArmature.joints,
        femurR: {
          ...tPoseArmature.joints.femurR,
          localAngle: tPoseArmature.joints.femurR.localAngle + legSquatDeg * 0.5,
        },
        femurL: {
          ...tPoseArmature.joints.femurL,
          localAngle: tPoseArmature.joints.femurL.localAngle - legSquatDeg * 0.5,
        },
        shinR: {
          ...tPoseArmature.joints.shinR,
          localAngle: tPoseArmature.joints.shinR.localAngle - legSquatDeg,
        },
        shinL: {
          ...tPoseArmature.joints.shinL,
          localAngle: tPoseArmature.joints.shinL.localAngle + legSquatDeg,
        },
      },
    };
    return { state: s, armature: nextArmature, done: false };
  }

  if (s.phase === 'snap_t') {
    s.settleProgress = Math.min(1, s.settleProgress + dt * 4.5);
    const blendArmature = interpolateArmatures(
      currentArmature,
      tPoseArmature,
      s.settleProgress,
      'linear'
    );
    if (s.settleProgress >= 1) {
      s.phase = 'settled';
      s.active = false;
      return { state: s, armature: tPoseArmature, done: true };
    }
    return { state: s, armature: blendArmature, done: false };
  }

  return { state: s, armature: tPoseArmature, done: true };
}
