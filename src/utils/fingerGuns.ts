import { ArmatureState, Point2D } from '../types/rig';
import { applyJointAngleConstraint, shortestAngleDelta } from './kinematics';

export const REVOLVER_HAMMER_NOTCHES_DEG = [16, 32, 46, 60] as const;
export const DEFAULT_THUMB_LOCAL_DEG: Record<'R' | 'L', number> = {
  R: -22.5,
  L: 22.5,
};

export const GOLDEN_RATIO_INV = (Math.sqrt(5) - 1) / 2; // ~0.61803398875
export const ONE_FRAME_FLASH_MS = 34; // ~1 frame at 30fps / 1-2 ticks at 60fps
export const GUN_SMOKE_DURATION_MS = 640;

export const GUN_SMOKE_INK_BLOT_PALETTE = [
  '#4A6B57', // muted smoky sage-green ink
  '#6B6478', // grey-purple smoke
  '#5A466D', // dusky plum ink
  '#6E8176', // pale grey-green blot
  '#7D748B', // warm violet-grey smoke
  '#3C5748', // deep moss ink
] as const;

export interface RevolverHammerResult {
  nextThumbLocalAngle: number;
  cockedDeg: number;
  notchIndex: number; // -1 when uncocked, 0..3 for the 4 revolver hammer clicks
  inHammerZone: boolean;
}

export interface HandInertiaState {
  side: 'R' | 'L';
  offsetDeg: number;
  velocityDegPerSec: number;
}

export interface InkBulletsState {
  /** Positive integer >= 1, or Number.POSITIVE_INFINITY for unlimited ink bullets */
  capacity: number;
  /** Remaining bullets in chamber (Infinity when capacity is Infinity) */
  remaining: number;
}

export interface GunSmokeParticle {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  growthRate: number;
  rotationDeg: number;
  spinDegPerSec: number;
  colorHex: string;
  baseOpacity: number;
  blobSeed: number;
  /** Normalized SVG path centered at (0,0) with ~radius 1 */
  inkBlotPathD: string;
}

export interface FingerGunShotEffect {
  id: string;
  side: 'R' | 'L';
  createdAtMs: number;
  muzzle: Point2D;
  aimDir: Point2D;
  dryFire: boolean;
  /** Golden-ratio anchor between fingertip and nearest screen side or corner */
  goldenTarget: Point2D;
  nearestBoundary: Point2D;
  boundaryKind: 'side' | 'corner';
  particles: GunSmokeParticle[];
}

export const DEFAULT_FINGER_GUN_CAPACITY = 1;

export function createInitialInkBulletsState(capacity = DEFAULT_FINGER_GUN_CAPACITY): InkBulletsState {
  const normalized = normalizeInkBulletCapacity(capacity);
  return {
    capacity: normalized,
    remaining: normalized,
  };
}

export function normalizeInkBulletCapacity(value: number): number {
  if (!Number.isFinite(value) && value > 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (!Number.isFinite(value) || Number.isNaN(value)) {
    return 1;
  }
  return Math.max(1, Math.round(value));
}

export function setInkBulletCapacity(
  current: InkBulletsState,
  nextCapacity: number
): InkBulletsState {
  const normalized = normalizeInkBulletCapacity(nextCapacity);
  if (!Number.isFinite(normalized)) {
    return {
      capacity: Number.POSITIVE_INFINITY,
      remaining: Number.POSITIVE_INFINITY,
    };
  }
  const nextRemaining = Number.isFinite(current.remaining)
    ? Math.min(normalized, Math.max(0, current.remaining))
    : normalized;
  return {
    capacity: normalized,
    remaining: nextRemaining === 0 && current.capacity !== normalized ? normalized : nextRemaining,
  };
}

export function consumeInkBullet(state: InkBulletsState): {
  nextState: InkBulletsState;
  didConsume: boolean;
} {
  if (!Number.isFinite(state.capacity)) {
    return { nextState: state, didConsume: true };
  }
  if (state.remaining <= 0) {
    return { nextState: state, didConsume: false };
  }
  return {
    nextState: {
      capacity: state.capacity,
      remaining: state.remaining - 1,
    },
    didConsume: true,
  };
}

export function loadSingleInkBullet(state: InkBulletsState): InkBulletsState {
  if (!Number.isFinite(state.capacity)) {
    return state;
  }
  return {
    capacity: state.capacity,
    remaining: Math.min(state.capacity, Math.max(0, state.remaining) + 1),
  };
}

export function reloadInkBullets(state: InkBulletsState): InkBulletsState {
  return {
    capacity: state.capacity,
    remaining: state.capacity,
  };
}

/**
 * Signed angle of the thumb relative to the finger in the "cocked back beyond finger" direction:
 * - Negative when thumb rests below the finger (default is -22.5° relative to finger 0°).
 * - Positive when thumb moves up/back beyond the finger into the revolver hammer zone.
 */
export function getThumbCockedDeg(
  side: 'R' | 'L',
  thumbLocalDeg: number,
  fingerLocalDeg: number
): number {
  const delta = shortestAngleDelta(fingerLocalDeg, thumbLocalDeg);
  return side === 'R' ? delta : -delta;
}

export function isThumbHammerCocked(
  side: 'R' | 'L',
  thumbLocalDeg: number,
  fingerLocalDeg: number
): boolean {
  return getThumbCockedDeg(side, thumbLocalDeg, fingerLocalDeg) >= REVOLVER_HAMMER_NOTCHES_DEG[3] - 0.1;
}

export function thumbLocalFromCockedDeg(
  side: 'R' | 'L',
  fingerLocalDeg: number,
  cockedDeg: number,
  continuousSpin = true
): number {
  const signedDelta = side === 'R' ? cockedDeg : -cockedDeg;
  return applyJointAngleConstraint(fingerLocalDeg + signedDelta, continuousSpin);
}

/**
 * True when thumb is near its canonical default state (below the finger) or already inside
 * the revolver hammer zone, gating Finger Guns activation as requested.
 */
export function isThumbEligibleForFingerGunHammer(
  side: 'R' | 'L',
  thumbLocalDeg: number,
  fingerLocalDeg: number,
  toleranceDeg = 8
): boolean {
  const cocked = getThumbCockedDeg(side, thumbLocalDeg, fingerLocalDeg);
  const isAtDefault = Math.abs(cocked - -22.5) <= toleranceDeg;
  const isAlreadyCockedOrPastDefault = cocked > -22.5 - toleranceDeg;
  return isAtDefault || isAlreadyCockedOrPastDefault;
}

/**
 * Maps a raw thumb local angle in Finger Guns mode through crisp revolver hammer detents
 * once the thumb moves beyond the finger (`cockedDeg > 4`).
 */
export function computeRevolverHammerAngle(options: {
  side: 'R' | 'L';
  rawThumbLocalDeg: number;
  fingerLocalDeg: number;
  previousNotchIndex?: number;
  continuousSpin?: boolean;
}): RevolverHammerResult {
  const {
    side,
    rawThumbLocalDeg,
    fingerLocalDeg,
    previousNotchIndex = -1,
    continuousSpin = true,
  } = options;
  const rawCocked = getThumbCockedDeg(side, rawThumbLocalDeg, fingerLocalDeg);
  const finalNotch = REVOLVER_HAMMER_NOTCHES_DEG.length - 1;
  if (previousNotchIndex === finalNotch || rawCocked >= REVOLVER_HAMMER_NOTCHES_DEG[finalNotch]) {
    const cockedDeg = REVOLVER_HAMMER_NOTCHES_DEG[finalNotch];
    return { nextThumbLocalAngle: thumbLocalFromCockedDeg(side, fingerLocalDeg, cockedDeg, continuousSpin),
      cockedDeg, notchIndex: finalNotch, inHammerZone: true };
  }

  if (rawCocked <= 4) {
    return {
      nextThumbLocalAngle: applyJointAngleConstraint(rawThumbLocalDeg, continuousSpin),
      cockedDeg: rawCocked,
      notchIndex: -1,
      inHammerZone: false,
    };
  }

  const notches = REVOLVER_HAMMER_NOTCHES_DEG;
  let notchIndex = 0;
  for (let i = 0; i < finalNotch; i += 1) {
    const enterThreshold =
      i === 0
        ? 4
        : (notches[i - 1] + notches[i]) / 2 - (previousNotchIndex >= i ? 3.5 : -1.5);
    if (rawCocked >= enterThreshold) {
      notchIndex = i;
    }
  }

  const notchTarget = notches[notchIndex];
  const microFlex = Math.max(-1.4, Math.min(1.4, (rawCocked - notchTarget) * 0.14));
  const snappedCocked = notchTarget + microFlex;

  return {
    nextThumbLocalAngle: thumbLocalFromCockedDeg(
      side,
      fingerLocalDeg,
      snappedCocked,
      continuousSpin
    ),
    cockedDeg: snappedCocked,
    notchIndex,
    inHammerZone: true,
  };
}

/**
 * Single-action revolver click semantics:
 * - Uncocked thumb -> clicks hammer BACK to cocked notch (does NOT shoot yet).
 * - Cocked thumb -> drops hammer forward to rest (`-22.5°`), FIRING 1 shot if hammer is cocked;
 *   user must cock the thumb back again before the next shot.
 */
export function computeNextHammerClickAction(options: {
  side: 'R' | 'L';
  armature: ArmatureState;
  rapidFire?: boolean;
}): {
  nextThumbLocalAngle: number;
  targetNotchIndex: number;
  handImpulseDeg: number;
  didFireHammer: boolean;
} {
  const { side, armature } = options;
  const thumbId = side === 'R' ? 'thumbR' : 'thumbL';
  const fingerId = side === 'R' ? 'fingerR' : 'fingerL';
  const thumbDeg = armature.joints[thumbId]?.localAngle ?? DEFAULT_THUMB_LOCAL_DEG[side];
  const fingerDeg = armature.joints[fingerId]?.localAngle ?? 0;

  // If hammer is cocked past the finger -> clicking fires/drops the hammer back to uncocked rest!
  if (isThumbHammerCocked(side, thumbDeg, fingerDeg)) {
    return {
      nextThumbLocalAngle: thumbLocalFromCockedDeg(
        side,
        fingerDeg,
        options.rapidFire ? REVOLVER_HAMMER_NOTCHES_DEG[3] : -22.5,
        armature.continuousSpin
      ),
      targetNotchIndex: options.rapidFire ? 3 : -1,
      handImpulseDeg: side === 'R' ? 2.8 : -2.8,
      didFireHammer: true,
    };
  }

  // A click takes the hammer directly to the final detent.
  const targetNotch = REVOLVER_HAMMER_NOTCHES_DEG.length - 1;
  return {
    nextThumbLocalAngle: thumbLocalFromCockedDeg(
      side,
      fingerDeg,
      REVOLVER_HAMMER_NOTCHES_DEG[targetNotch],
      armature.continuousSpin
    ),
    targetNotchIndex: targetNotch,
    handImpulseDeg: side === 'R' ? -1.95 : 1.95,
    didFireHammer: false,
  };
}

/**
 * Very light spring-damper inertia step for the hand wrist following a revolver hammer click or shot.
 */
export function stepHandHammerInertia(
  state: HandInertiaState,
  dtSec: number
): HandInertiaState | null {
  const dt = Math.min(0.05, Math.max(0.001, dtSec));
  const stiffness = 240;
  const damping = 22;
  const accel = -stiffness * state.offsetDeg - damping * state.velocityDegPerSec;
  const nextVel = state.velocityDegPerSec + accel * dt;
  const nextOffset = state.offsetDeg + nextVel * dt;

  if (Math.abs(nextOffset) < 0.03 && Math.abs(nextVel) < 0.4) {
    return null;
  }
  return {
    side: state.side,
    offsetDeg: nextOffset,
    velocityDegPerSec: nextVel,
  };
}

/**
 * Computes the golden-ratio point (`0.618034`) between the fingertip (`fingerTipWorld`)
 * and the nearest side of the screen or screen corner in stage/world space.
 */
export function computeGoldenScreenAnchor(options: {
  fingerTipWorld: Point2D;
  aimDir?: Point2D;
  screenWorldBounds: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
}): {
  goldenTarget: Point2D;
  nearestBoundary: Point2D;
  boundaryKind: 'side' | 'corner';
} {
  const { fingerTipWorld, aimDir, screenWorldBounds } = options;
  const { left, right, top, bottom } = screenWorldBounds;
  const fx = fingerTipWorld.x;
  const fy = fingerTipWorld.y;

  // If aimDir is given and non-zero, raycast from fingertip to screen bounds
  if (aimDir && (Math.abs(aimDir.x) > 1e-4 || Math.abs(aimDir.y) > 1e-4)) {
    const len = Math.hypot(aimDir.x, aimDir.y);
    const dx = aimDir.x / len;
    const dy = aimDir.y / len;

    let minT = Number.POSITIVE_INFINITY;
    let hitPoint: Point2D = { x: fx, y: fy };
    let hitKind: 'side' | 'corner' = 'side';

    // Intersect with x = left, x = right
    if (dx < -1e-5) {
      const t = (left - fx) / dx;
      if (t > 0 && t < minT) {
        const y = fy + t * dy;
        if (y >= top - 2 && y <= bottom + 2) {
          minT = t;
          hitPoint = { x: left, y: Math.max(top, Math.min(bottom, y)) };
        }
      }
    } else if (dx > 1e-5) {
      const t = (right - fx) / dx;
      if (t > 0 && t < minT) {
        const y = fy + t * dy;
        if (y >= top - 2 && y <= bottom + 2) {
          minT = t;
          hitPoint = { x: right, y: Math.max(top, Math.min(bottom, y)) };
        }
      }
    }

    // Intersect with y = top, y = bottom
    if (dy < -1e-5) {
      const t = (top - fy) / dy;
      if (t > 0 && t < minT) {
        const x = fx + t * dx;
        if (x >= left - 2 && x <= right + 2) {
          minT = t;
          hitPoint = { x: Math.max(left, Math.min(right, x)), y: top };
        }
      }
    } else if (dy > 1e-5) {
      const t = (bottom - fy) / dy;
      if (t > 0 && t < minT) {
        const x = fx + t * dx;
        if (x >= left - 2 && x <= right + 2) {
          minT = t;
          hitPoint = { x: Math.max(left, Math.min(right, x)), y: bottom };
        }
      }
    }

    if (Number.isFinite(minT)) {
      // Check if near corner
      const isCorner =
        (Math.abs(hitPoint.x - left) < 6 || Math.abs(hitPoint.x - right) < 6) &&
        (Math.abs(hitPoint.y - top) < 6 || Math.abs(hitPoint.y - bottom) < 6);
      return {
        nearestBoundary: hitPoint,
        boundaryKind: isCorner ? 'corner' : 'side',
        goldenTarget: {
          x: fx + (hitPoint.x - fx) * GOLDEN_RATIO_INV,
          y: fy + (hitPoint.y - fy) * GOLDEN_RATIO_INV,
        },
      };
    }
  }

  // Nearest boundary (side or corner)
  const clampX = Math.max(left, Math.min(right, fx));
  const clampY = Math.max(top, Math.min(bottom, fy));

  const corners: Array<{ point: Point2D; kind: 'corner' }> = [
    { point: { x: left, y: top }, kind: 'corner' },
    { point: { x: right, y: top }, kind: 'corner' },
    { point: { x: left, y: bottom }, kind: 'corner' },
    { point: { x: right, y: bottom }, kind: 'corner' },
  ];

  const sides: Array<{ point: Point2D; kind: 'side' }> = [
    { point: { x: left, y: clampY }, kind: 'side' },
    { point: { x: right, y: clampY }, kind: 'side' },
    { point: { x: clampX, y: top }, kind: 'side' },
    { point: { x: clampX, y: bottom }, kind: 'side' },
  ];

  // If inside corner zone (both x and y within 15% of corner or aspect ratio), check corner
  let nearestCorner = corners[0];
  let minCornerDist = Math.hypot(corners[0].point.x - fx, corners[0].point.y - fy);
  for (const c of corners) {
    const d = Math.hypot(c.point.x - fx, c.point.y - fy);
    if (d < minCornerDist) {
      minCornerDist = d;
      nearestCorner = c;
    }
  }

  let nearestSide = sides[0];
  let minSideDist = Math.hypot(sides[0].point.x - fx, sides[0].point.y - fy);
  for (const s of sides) {
    const d = Math.hypot(s.point.x - fx, s.point.y - fy);
    if (d < minSideDist) {
      minSideDist = d;
      nearestSide = s;
    }
  }

  // Corner qualifies when diagonal proximity is within 1.45x of perpendicular side distance
  const isCornerChosen = minCornerDist <= minSideDist * 1.45;
  const best = isCornerChosen ? nearestCorner : nearestSide;

  return {
    nearestBoundary: best.point,
    boundaryKind: best.kind,
    goldenTarget: {
      x: fx + (best.point.x - fx) * GOLDEN_RATIO_INV,
      y: fy + (best.point.y - fy) * GOLDEN_RATIO_INV,
    },
  };
}

function buildInkBlotPathD(seed: number): string {
  const lobes = 7;
  const pts: Point2D[] = [];
  for (let i = 0; i < lobes; i += 1) {
    const angle = (i / lobes) * Math.PI * 2;
    const wobble =
      0.72 +
      0.32 * Math.sin(seed * 3.17 + i * 2.41) +
      0.14 * Math.cos(seed * 1.93 - i * 3.11);
    pts.push({
      x: Math.cos(angle) * wobble,
      y: Math.sin(angle) * wobble,
    });
  }
  const commands: string[] = [];
  for (let i = 0; i < lobes; i += 1) {
    const cur = pts[i];
    const next = pts[(i + 1) % lobes];
    const midX = (cur.x + next.x) * 0.5;
    const midY = (cur.y + next.y) * 0.5;
    if (i === 0) {
      const prev = pts[lobes - 1];
      commands.push(`M ${((prev.x + cur.x) * 0.5).toFixed(3)} ${((prev.y + cur.y) * 0.5).toFixed(3)}`);
    }
    commands.push(`Q ${cur.x.toFixed(3)} ${cur.y.toFixed(3)} ${midX.toFixed(3)} ${midY.toFixed(3)}`);
  }
  commands.push('Z');
  return commands.join(' ');
}

export function createGunSmokeCloud(options: {
  shotId: string;
  muzzle: Point2D;
  aimDir: Point2D;
  seedOffset?: number;
}): GunSmokeParticle[] {
  const { shotId, muzzle, aimDir, seedOffset = 1 } = options;
  const len = Math.hypot(aimDir.x, aimDir.y) || 1;
  const ux = aimDir.x / len;
  const uy = aimDir.y / len;
  const px = -uy;
  const py = ux;

  const count = 10;
  const particles: GunSmokeParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    const s = seedOffset * 1.37 + i * 2.13;
    const forwardSpeed = 42 + ((Math.sin(s * 2.1) + 1) * 0.5) * 86;
    const lateralSpread = Math.sin(s * 3.7) * 44;
    const rise = -18 - ((Math.cos(s * 1.7) + 1) * 0.5) * 26;
    particles.push({
      id: `${shotId}-blot-${i}`,
      x: muzzle.x + ux * (4 + i * 1.4) + px * Math.sin(s) * 4,
      y: muzzle.y + uy * (4 + i * 1.4) + py * Math.sin(s) * 4,
      vx: ux * forwardSpeed + px * lateralSpread,
      vy: uy * forwardSpeed + py * lateralSpread + rise,
      radius: 5.5 + ((Math.sin(s * 4.3) + 1) * 0.5) * 7.5,
      growthRate: 14 + ((Math.cos(s * 2.9) + 1) * 0.5) * 14,
      rotationDeg: ((s * 57) % 360),
      spinDegPerSec: Math.sin(s * 5.1) * 85,
      colorHex: GUN_SMOKE_INK_BLOT_PALETTE[i % GUN_SMOKE_INK_BLOT_PALETTE.length],
      baseOpacity: 0.72 - (i % 3) * 0.1,
      blobSeed: s,
      inkBlotPathD: buildInkBlotPathD(s),
    });
  }
  return particles;
}

export function stepGunSmokeCloud(
  particles: readonly GunSmokeParticle[],
  dtSec: number
): GunSmokeParticle[] {
  const dt = Math.min(0.05, Math.max(0.001, dtSec));
  const drag = Math.exp(-3.6 * dt);
  return particles.map((p) => ({
    ...p,
    x: p.x + p.vx * dt,
    y: p.y + p.vy * dt,
    vx: p.vx * drag,
    vy: (p.vy - 24 * dt) * drag,
    radius: p.radius + p.growthRate * dt,
    rotationDeg: p.rotationDeg + p.spinDegPerSec * dt,
  }));
}
