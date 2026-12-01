import { Point2D } from '../types/rig';
import {
  PAPER_HEIGHT,
  PAPER_WIDTH,
  computeSymmetricalCenterPan,
  computeSymmetricalFitZoom,
} from './proportions';

export const INTRO_GREETING_TEXT = 'Greetings, pyrson. Have you no name?';
export const INTRO_GREETING_PART_1 = 'Greetings, pyrson....';
export const INTRO_GREETING_LINE_1_SETTLED = 'Greetings, pyrson.';
export const INTRO_GREETING_PART_2 = 'Have you no name?';
export const INTRO_NO_RESPONSE_TEXT = 'Have no name.';
export const INTRO_Y_LABEL = 'Yes, I have no name';
export const INTRO_N_LABEL = 'No, I have a name';
export const CALIBRATING_HANDS_LABEL = 'CALIBRATING HANDS';
export const CALIBRATING_HANDS_DURATION_MS = 3000;
export const GREETING_1_LINGER_MS = 2000;
export const FACEPLATE_ZOOM_SPAN_PX = 250;
export const FACEPLATE_ZOOM_TRANSITION_MS = 900;
export const INTRO_SPOTLIGHT_REVEAL_PROMPT = 'Grab faceplate to reveal answers.';
export const INTRO_ANSWERS_REVEALED_PROMPT = 'Touch Y or N with fingers or faceplate.';
export const INTRO_DRAG_PROMPT_LINE_1 = 'Touch Y or N with calibrated hands, fingers, or faceplate.';
export const INTRO_DRAG_PROMPT_LINE_2 = 'Hand calibration continues into naming.';
export const INTRO_DRAG_PROMPT = `${INTRO_DRAG_PROMPT_LINE_1} ${INTRO_DRAG_PROMPT_LINE_2}`;
export const INTRO_DRAG_OR_HOVER_PROMPT = INTRO_DRAG_PROMPT;
export const WELCOME_CAMERA_ZOOM = 0.37;
export const WELCOME_TRANSITION_MS = 1000;
export const INTRO_FACEPLATE_THRESHOLD_PX = 36;
export const INTRO_TARGET_OFFSET_PX = 140;
export const INTRO_TARGET_Y_OFFSET_PX = -84;
export const INTRO_TARGET_RADIUS_PX = 48;
export const INTRO_SPOTLIGHT_REVEAL_RADIUS_PX = 96;

export const INTRO_MARGIN_Y = 364; // ~1 head length above top of head (486 - 122)
export const INTRO_MARGIN_WIDTH = 640;
export const INTRO_MARGIN_HEIGHT = 118;

// Frame generous enough for 1.5x typography, Y/N full labels, and exiting top of Vitruvian circle.
export const INTRO_CAMERA_FRAME = {
  minX: PAPER_WIDTH / 2 - 740,
  maxX: PAPER_WIDTH / 2 + 740,
  minY: 96,
  maxY: 910,
} as const;

export const Y_EXCLAMATIONS = [
  'Congratulations!',
  'Zounds!',
  'Huzzah!',
  'Brilliant!',
  'Excellent!',
] as const;

export function getRandomYExclamation(): string {
  const index = Math.floor(Math.random() * Y_EXCLAMATIONS.length);
  return Y_EXCLAMATIONS[index];
}

export type IntroChoice = 'Y' | 'N';
export type IntroInputSource = 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL';

export function getIntroPreferredAffinity(source: IntroInputSource): 'head_senses' | 'touch' {
  return source === 'faceplate' ? 'head_senses' : 'touch';
}

export function canSelectIntroChoice(
  source: IntroInputSource,
  answersRevealed = true
): boolean {
  if (!answersRevealed) {
    return source === 'faceplate';
  }
  return true;
}

export function canEnterNameArc(_source: IntroInputSource): boolean {
  return true;
}

export interface FaceplateChoiceEvaluation {
  choice: IntroChoice | null;
  deltaX: number;
  progressY: number;
  progressN: number;
  placedOnTop: boolean;
}

export function getIntroTargetPoints(restLip: Point2D): {
  targetY: Point2D;
  targetN: Point2D;
  axisY: number;
} {
  const axisY = restLip.y + INTRO_TARGET_Y_OFFSET_PX;
  return {
    axisY,
    targetY: { x: restLip.x - INTRO_TARGET_OFFSET_PX, y: axisY },
    targetN: { x: restLip.x + INTRO_TARGET_OFFSET_PX, y: axisY },
  };
}

export function isPlacedOnTop(
  point: Point2D,
  target: Point2D,
  hitRadius = INTRO_TARGET_RADIUS_PX
): boolean {
  return Math.hypot(point.x - target.x, point.y - target.y) <= hitRadius;
}

export function resolveFaceplateTargetChoice(
  isFaceplateClickedDown: boolean,
  restLip: Point2D,
  points: readonly (Point2D | null | undefined)[],
  hitRadius = INTRO_TARGET_RADIUS_PX
): IntroChoice | null {
  if (!isFaceplateClickedDown) return null;
  const { targetY, targetN } = getIntroTargetPoints(restLip);

  for (const pt of points) {
    if (!pt) continue;
    if (isPlacedOnTop(pt, targetY, hitRadius)) return 'Y';
    if (isPlacedOnTop(pt, targetN, hitRadius)) return 'N';
  }
  return null;
}

/**
 * Checks whether the Sense Spotlight cone/destination circle spots Y or N so both reveal.
 */
export function evaluateSenseSpotlightTargets(
  originPoint: Point2D,
  destinationPoint: Point2D,
  restLip: Point2D,
  shootProgress: number,
  hitRadius = INTRO_SPOTLIGHT_REVEAL_RADIUS_PX
): { hitsY: boolean; hitsN: boolean } {
  if (shootProgress <= 0.04) {
    return { hitsY: false, hitsN: false };
  }
  const { targetY, targetN } = getIntroTargetPoints(restLip);
  const pointToSegmentDist = (pt: Point2D): number => {
    const vx = destinationPoint.x - originPoint.x;
    const vy = destinationPoint.y - originPoint.y;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 1e-4) return Math.hypot(pt.x - originPoint.x, pt.y - originPoint.y);
    const t = Math.max(0, Math.min(1, ((pt.x - originPoint.x) * vx + (pt.y - originPoint.y) * vy) / lenSq));
    const px = originPoint.x + vx * t;
    const py = originPoint.y + vy * t;
    return Math.hypot(pt.x - px, pt.y - py);
  };
  return {
    hitsY:
      isPlacedOnTop(destinationPoint, targetY, hitRadius) ||
      pointToSegmentDist(targetY) <= hitRadius * 0.72,
    hitsN:
      isPlacedOnTop(destinationPoint, targetN, hitRadius) ||
      pointToSegmentDist(targetN) <= hitRadius * 0.72,
  };
}

export const FACEPLATE_SPOTLIGHT_MAX_MULTIPLIER = 2;
export const FACEPLATE_SPOTLIGHT_REACH_MULTIPLIER = 5;
export const FACEPLATE_SPOTLIGHT_TRANSITION_MS = 1000;
export const FACEPLATE_SPOTLIGHT_ABSORPTION_RATIO = 0.56;
export const FACEPLATE_CURSOR_RANGE_MULTIPLIER = 3;
export const CURSOR_STOP_DELAY_MS = 180;

export function computeFaceplateSpotlightMetrics(
  faceplateRadiusPx: number,
  isCursorStopped: boolean
): {
  scale: number;
  baseRadiusPx: number;
  maxRadiusPx: number;
  currentRadiusPx: number;
} {
  const safeR = Math.max(8, faceplateRadiusPx);
  const baseRadiusPx = safeR * 1.9;
  const maxRadiusPx = baseRadiusPx * FACEPLATE_SPOTLIGHT_MAX_MULTIPLIER;
  const scale = isCursorStopped ? FACEPLATE_SPOTLIGHT_MAX_MULTIPLIER : 1;
  return {
    scale,
    baseRadiusPx,
    maxRadiusPx,
    currentRadiusPx: isCursorStopped ? maxRadiusPx : baseRadiusPx,
  };
}

export function computeCalibratingHandsDots(
  elapsedMs: number,
  totalMs: number = CALIBRATING_HANDS_DURATION_MS
): '.' | '..' | '...' {
  const clamped = Math.max(0, Math.min(totalMs, elapsedMs));
  const totalSteps = 9;
  const stepMs = Math.max(1, totalMs / totalSteps);
  const stepIdx = Math.min(totalSteps - 1, Math.floor(clamped / stepMs));
  const mod = stepIdx % 3;
  return mod === 0 ? '.' : mod === 1 ? '..' : '...';
}

export function computeCalibratingHandsPanCamera(
  vw: number,
  vh: number,
  leftTip: Point2D,
  rightTip: Point2D,
  progress: number
): { zoom: number; pan: Point2D } {
  const safeVw = Math.max(120, vw);
  const safeVh = Math.max(120, vh);
  const minSide = Math.min(safeVw, safeVh);
  const zoom = Math.max(0.75, Math.min(2.2, Number((minSide / 420).toFixed(4))));
  const eased = smoothstep01(progress);
  const focusX = leftTip.x + (rightTip.x - leftTip.x) * eased;
  const focusY = leftTip.y + (rightTip.y - leftTip.y) * eased;
  return {
    zoom,
    pan: {
      x: safeVw / 2 - focusX * zoom,
      y: safeVh * 0.56 - focusY * zoom,
    },
  };
}

export interface VitruvianCircleGateResult {
  isPinned: boolean;
  pinnedPoint: Point2D | null;
  secondaryCursor: Point2D | null;
}

/**
 * Dual-cursor Vitruvian Circle activation gate for Sense Orb & SensePointer:
 * - Inside the Vitruvian circle (before exiting), no pin latches.
 * - Once pointer crosses outside the Vitruvian circle, the primary cursor pins on
 *   the circle exit spot (held until release) while secondaryCursor moves freely.
 */
export function computeVitruvianCircleBoundaryPin(
  circleOrigin: Point2D,
  circleRadius: number,
  pointerWorld: Point2D,
  existingPin: Point2D | null
): VitruvianCircleGateResult {
  if (existingPin) {
    return {
      isPinned: true,
      pinnedPoint: existingPin,
      secondaryCursor: pointerWorld,
    };
  }
  const dx = pointerWorld.x - circleOrigin.x;
  const dy = pointerWorld.y - circleOrigin.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= circleRadius) {
    return {
      isPinned: false,
      pinnedPoint: null,
      secondaryCursor: null,
    };
  }
  const ux = dx / dist;
  const uy = dy / dist;
  return {
    isPinned: true,
    pinnedPoint: {
      x: circleOrigin.x + ux * circleRadius,
      y: circleOrigin.y + uy * circleRadius,
    },
    secondaryCursor: pointerWorld,
  };
}

/**
 * Outer faceplate perimeter point facing the aim target (Sense Orb flash & 2D spotlight origin).
 */
export function computeFaceOuterPoint(
  lipCenter: Point2D,
  aimTarget: Point2D,
  faceplateRadiusPx: number
): Point2D {
  const dx = aimTarget.x - lipCenter.x;
  const dy = aimTarget.y - lipCenter.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-4) {
    return { x: lipCenter.x, y: lipCenter.y - faceplateRadiusPx };
  }
  return {
    x: lipCenter.x + (dx / dist) * faceplateRadiusPx,
    y: lipCenter.y + (dy / dist) * faceplateRadiusPx,
  };
}

export const DWELL_BURN_FPS = 8;
export const DWELL_BURN_FRAME_MS = 1000 / DWELL_BURN_FPS; // 125ms

export interface DwellBurnFrame {
  active: boolean;
  step: number;
  ratio: number;
  mode: 'oversaturate' | 'divide';
  centerColorHex: string;
}

/**
 * 8 FPS interpolated burn at the center of the laser pointer dot while dwelling:
 * alternates at 8 FPS between oversaturating the color and dividing so it shifts
 * cleanly from vivid emerald green to deep purple.
 */
export function computeDwellBurnFrame(
  elapsedMs: number,
  durationMs = 1000
): DwellBurnFrame {
  const safeElapsed = Math.max(0, elapsedMs);
  const safeDuration = Math.max(DWELL_BURN_FRAME_MS, durationMs);
  const step = Math.floor(safeElapsed / DWELL_BURN_FRAME_MS);
  const maxSteps = Math.max(1, Math.floor(safeDuration / DWELL_BURN_FRAME_MS));
  const ratio = clamp01(step / maxSteps);
  const mode: 'oversaturate' | 'divide' = step % 2 === 0 ? 'oversaturate' : 'divide';
  const centerColorHex = lerpHexColor('#22C55E', '#9333EA', ratio);
  return {
    active: true,
    step,
    ratio,
    mode,
    centerColorHex,
  };
}

export function computeFaceplateZoomCamera(
  vw: number,
  vh: number,
  faceplateCenter: Point2D = { x: 681.5, y: 547.25 }
): { zoom: number; pan: Point2D; minViewportSide: number } {
  const safeVw = Math.max(120, vw);
  const safeVh = Math.max(120, vh);
  const minViewportSide = Math.min(safeVw, safeVh);
  const zoom = Math.max(
    0.2,
    Math.min(5, Number((minViewportSide / FACEPLATE_ZOOM_SPAN_PX).toFixed(4)))
  );
  return {
    zoom,
    minViewportSide,
    pan: {
      x: safeVw / 2 - faceplateCenter.x * zoom,
      y: safeVh / 2 - faceplateCenter.y * zoom,
    },
  };
}

export function computeIntroCamera(
  vw: number,
  vh: number,
  _canvasOrigin: Point2D = { x: PAPER_WIDTH / 2, y: PAPER_HEIGHT / 2 }
): { zoom: number; pan: Point2D } {
  const safeWidth = Math.max(120, vw - 24);
  const safeHeight = Math.max(120, vh - 24);
  const frameWidth = INTRO_CAMERA_FRAME.maxX - INTRO_CAMERA_FRAME.minX;
  const frameHeight = INTRO_CAMERA_FRAME.maxY - INTRO_CAMERA_FRAME.minY;
  const zoom = Math.max(
    0.1,
    Math.min(1.5, Number(Math.min(safeWidth / frameWidth, safeHeight / frameHeight).toFixed(4)))
  );
  const frameCenterX = (INTRO_CAMERA_FRAME.minX + INTRO_CAMERA_FRAME.maxX) / 2;
  const frameCenterY = (INTRO_CAMERA_FRAME.minY + INTRO_CAMERA_FRAME.maxY) / 2;
  return {
    zoom,
    pan: {
      x: vw / 2 - frameCenterX * zoom,
      y: vh / 2 - frameCenterY * zoom,
    },
  };
}

export function computeWelcomeCamera(
  vw: number,
  vh: number,
  canvasOrigin: Point2D = { x: PAPER_WIDTH / 2, y: PAPER_HEIGHT / 2 }
): { zoom: number; pan: Point2D } {
  const zoom = WELCOME_CAMERA_ZOOM;
  // Center the 37% zoomed figure horizontally and place the Vitruvian square cleanly
  // in the lower section so "Welcome, Bytruvyus." sits boldly above it.
  const canvasCenterBiasY = vh * 0.56;
  return {
    zoom,
    pan: {
      x: vw / 2 - canvasOrigin.x * zoom,
      y: canvasCenterBiasY - canvasOrigin.y * zoom,
    },
  };
}

export interface WelcomeTitleLayout {
  topPx: number;
  widthPx: number;
  heightPx: number;
  ceilingScreenY: number;
}

/**
 * Computes the screen-space layout for "Welcome, Bytruvyus." so it always spans
 * full screen width, fills as much height as possible, and stays strictly above
 * the Vitruvian square AND any raised limbs in any pose.
 */
export function computeWelcomeTitleLayout(
  vw: number,
  vh: number,
  camera: { zoom: number; pan: Point2D },
  squareTopWorldY: number,
  minPoseWorldY: number
): WelcomeTitleLayout {
  const ceilingWorldY = Math.min(squareTopWorldY, minPoseWorldY);
  const ceilingScreenY = camera.pan.y + ceilingWorldY * camera.zoom;
  const topPx = 6;
  const availablePx = Math.max(36, ceilingScreenY - topPx - 10);
  const maxBannerHeight = Math.max(44, Math.min(vh * 0.34, availablePx));
  return {
    topPx,
    widthPx: Math.max(120, vw),
    heightPx: Math.round(maxBannerHeight),
    ceilingScreenY,
  };
}

/** Soft-sided conical beam from the faceplate spotlight toward the navel halo. */
export function computeFaceplateLightConePath(
  faceplate: Point2D,
  navel: Point2D,
  progress = 1,
  maxHalfWidth = 150
): string {
  const dx = navel.x - faceplate.x;
  const dy = navel.y - faceplate.y;
  const length = Math.hypot(dx, dy);
  const blend = Math.max(0, Math.min(1, progress));
  if (length < 1 || blend <= 0) return '';
  const halfWidth = maxHalfWidth * blend;
  const nx = (-dy / length) * halfWidth;
  const ny = (dx / length) * halfWidth;
  const shoulderX = faceplate.x + dx * 0.68;
  const shoulderY = faceplate.y + dy * 0.68;
  return [
    `M ${faceplate.x.toFixed(2)} ${faceplate.y.toFixed(2)}`,
    `C ${(shoulderX + nx * 0.14).toFixed(2)} ${(shoulderY + ny * 0.14).toFixed(2)} ${(navel.x + nx).toFixed(2)} ${(navel.y + ny).toFixed(2)} ${(navel.x + nx).toFixed(2)} ${(navel.y + ny).toFixed(2)}`,
    `Q ${navel.x.toFixed(2)} ${navel.y.toFixed(2)} ${(navel.x - nx).toFixed(2)} ${(navel.y - ny).toFixed(2)}`,
    `C ${(navel.x - nx).toFixed(2)} ${(navel.y - ny).toFixed(2)} ${(shoulderX - nx * 0.14).toFixed(2)} ${(shoulderY - ny * 0.14).toFixed(2)} ${faceplate.x.toFixed(2)} ${faceplate.y.toFixed(2)} Z`,
  ].join(' ');
}

export function computeFaceplateLightProgress(
  startFaceplate: Point2D,
  currentFaceplate: Point2D,
  maxSeeingRangePx: number
): number {
  const blendRange = Math.max(1, maxSeeingRangePx * 0.5);
  const distance = Math.hypot(
    currentFaceplate.x - startFaceplate.x,
    currentFaceplate.y - startFaceplate.y
  );
  const t = Math.max(0, Math.min(1, distance / blendRange));
  return t * t * (3 - 2 * t);
}

export function computeFaceplateHaloMorphTransform(
  navel: Point2D,
  faceplate: Point2D,
  progress: number
): string {
  const blend = Math.max(0, Math.min(1, progress));
  const dx = faceplate.x - navel.x;
  const dy = faceplate.y - navel.y;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI - 90;
  const shiftX = dx * 0.08 * blend;
  const shiftY = dy * 0.08 * blend;
  const squeeze = 1 - 0.28 * blend;
  const stretch = 1 + 0.42 * blend;
  return [
    `translate(${(navel.x + shiftX).toFixed(2)} ${(navel.y + shiftY).toFixed(2)})`,
    `rotate(${angle.toFixed(2)})`,
    `scale(${squeeze.toFixed(3)} ${stretch.toFixed(3)})`,
    `translate(${-navel.x.toFixed(2)} ${-navel.y.toFixed(2)})`,
  ].join(' ');
}

export const SPOTLIGHT_ABSORB_DURATION_MS = 420;
export const SPOTLIGHT_SHOOT_DURATION_MS = 380;
export const SPOTLIGHT_RELEASE_DURATION_MS = 300;

export type SpotlightPhase = 'idle' | 'absorbing' | 'emitting';

export interface SpotlightPhaseProgress {
  absorbProgress: number;
  shootProgress: number;
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

export function smoothstep01(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

function lerpHexColor(fromHex: string, toHex: string, t: number): string {
  const u = clamp01(t);
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(fromHex);
  const [r2, g2, b2] = parse(toHex);
  const r = Math.round(r1 + (r2 - r1) * u);
  const g = Math.round(g1 + (g2 - g1) * u);
  const b = Math.round(b1 + (b2 - b1) * u);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Advances sequential spotlight phases cleanly:
 * 1) Active: absorbProgress 0 -> 1 first, then once >= 0.92, shootProgress 0 -> 1.
 * 2) Released: shootProgress 1 -> 0 first, then absorbProgress 1 -> 0.
 */
export function stepSpotlightTransition(
  current: SpotlightPhaseProgress,
  isActive: boolean,
  dtMs: number
): SpotlightPhaseProgress {
  const safeDt = Math.max(0, dtMs);
  let absorb = clamp01(current.absorbProgress);
  let shoot = clamp01(current.shootProgress);

  if (isActive) {
    absorb = clamp01(absorb + safeDt / SPOTLIGHT_ABSORB_DURATION_MS);
    if (absorb >= 0.92) {
      shoot = clamp01(shoot + safeDt / SPOTLIGHT_SHOOT_DURATION_MS);
    }
  } else {
    shoot = clamp01(shoot - safeDt / SPOTLIGHT_RELEASE_DURATION_MS);
    if (shoot <= 0.35) {
      absorb = clamp01(absorb - safeDt / SPOTLIGHT_RELEASE_DURATION_MS);
    }
  }

  return { absorbProgress: absorb, shootProgress: shoot };
}

export function getSpotlightPhaseLabel(state: SpotlightPhaseProgress): SpotlightPhase {
  if (state.shootProgress > 0.02) return 'emitting';
  if (state.absorbProgress > 0.02) return 'absorbing';
  return 'idle';
}

export interface HaloAbsorptionState {
  center: Point2D;
  scale: number;
  opacity: number;
  greenTintRatio: number;
  rimOpacity: number;
}

/**
 * Computes the position, contraction scale, and fade as the halo behind the figure
 * absorbs cleanly into the radius of the faceplate.
 */
export function computeHaloAbsorptionState(
  navel: Point2D,
  faceplate: Point2D,
  faceplateRadiusPx: number,
  outerHaloRadiusPx: number,
  absorbProgress: number
): HaloAbsorptionState {
  const eased = smoothstep01(absorbProgress);
  const targetScale = Math.max(0.015, faceplateRadiusPx / Math.max(1, outerHaloRadiusPx));
  // Pull center smoothly from navel into the faceplate center
  const pull = smoothstep01(Math.min(1, eased * 1.08));
  const center: Point2D = {
    x: navel.x + (faceplate.x - navel.x) * pull,
    y: navel.y + (faceplate.y - navel.y) * pull,
  };
  // Contract radius smoothly down to exact faceplate radius
  const shrinkCurve = Math.pow(eased, 0.85);
  const scale = 1 - (1 - targetScale) * shrinkCurve;
  // Stay visible while contracting, then dissolve cleanly right as it enters the faceplate rim
  const dissolve = eased <= 0.78 ? 0 : smoothstep01((eased - 0.78) / 0.22);
  const opacity = Math.max(0, 1 - dissolve);
  const rimOpacity = eased > 0.06 ? Math.sin(eased * Math.PI) * 0.9 : 0;

  return {
    center,
    scale,
    opacity,
    greenTintRatio: eased,
    rimOpacity,
  };
}

export interface FaceplateGreenCharge {
  fillHex: string;
  rimHex: string;
  coreGlowOpacity: number;
  chargeIntensity: number;
}

/**
 * Faceplate default state is always complementary to the figure palette:
 * rich purple in dark mode, rich saturated green in light mode; shifts into saturated luminous emerald Sense Orb charge when absorbing/emitting.
 */
export function computeFaceplateGreenCharge(
  absorbProgress: number,
  shootProgress: number,
  darkMode: boolean
): FaceplateGreenCharge {
  const absorb = smoothstep01(absorbProgress);
  const shoot = smoothstep01(shootProgress);
  const chargeIntensity = clamp01(Math.max(absorb, shoot));
  const baseHex = darkMode ? '#9333EA' : '#16A34A';
  const midGreen = '#16A34A';
  const brightGreen = '#22C55E';
  const peakGreen = '#4ADE80';

  let fillHex = baseHex;
  if (absorb <= 0.55) {
    fillHex = lerpHexColor(baseHex, midGreen, absorb / 0.55);
  } else {
    fillHex = lerpHexColor(midGreen, brightGreen, (absorb - 0.55) / 0.45);
  }
  if (shoot > 0) {
    fillHex = lerpHexColor(fillHex, peakGreen, shoot * 0.72);
  }

  const rimHex = lerpHexColor(baseHex, '#86EFAC', chargeIntensity);
  const coreGlowOpacity = clamp01(absorb * 0.8 + shoot * 0.25);

  return {
    fillHex,
    rimHex,
    coreGlowOpacity,
    chargeIntensity,
  };
}

export interface SpotlightConeResult {
  pathD: string;
  origin: Point2D;
  target: Point2D;
  originRadiusPx: number;
  destinationRadiusPx: number;
  originComplementaryHex: string;
  stageDimOpacity: number;
  reachPx: number;
}

/**
 * Shoots a crisp 2D vector spotlight tangent-to-tangent from an uncut complementary Origin Circle
 * (at the outer face point) to an uncut emerald Destination Circle along the aim vector.
 */
export function computeSpotlightBeamState(
  faceOuterOrigin: Point2D,
  gazeTarget: Point2D | null,
  fallbackTarget: Point2D,
  shootProgress: number,
  faceplateRadiusPx: number,
  maxReachPx: number,
  darkMode: boolean,
  square?: SenseOrbViewportBounds
): SpotlightConeResult {
  const originRadiusPx = Math.max(12, faceplateRadiusPx * 0.62);
  const originComplementaryHex = '#9333EA';
  const shoot = smoothstep01(shootProgress);
  if (shoot <= 0.005) {
    return {
      pathD: '',
      origin: faceOuterOrigin,
      target: faceOuterOrigin,
      originRadiusPx,
      destinationRadiusPx: 0,
      originComplementaryHex,
      stageDimOpacity: 0,
      reachPx: 0,
    };
  }

  const refPt =
    gazeTarget && Math.hypot(gazeTarget.x - faceOuterOrigin.x, gazeTarget.y - faceOuterOrigin.y) > 8
      ? gazeTarget
      : fallbackTarget;
  const dx = refPt.x - faceOuterOrigin.x;
  const dy = refPt.y - faceOuterOrigin.y;
  const len = Math.hypot(dx, dy);
  const ux = len > 1e-4 ? dx / len : 0;
  const uy = len > 1e-4 ? dy / len : 1;

  const insideSquare = square && faceOuterOrigin.x >= square.minX && faceOuterOrigin.x <= square.maxX &&
    faceOuterOrigin.y >= square.minY && faceOuterOrigin.y <= square.maxY;
  const squareReach = insideSquare ? Math.min(
    ux === 0 ? Infinity : ((ux > 0 ? square.maxX : square.minX) - faceOuterOrigin.x) / ux,
    uy === 0 ? Infinity : ((uy > 0 ? square.maxY : square.minY) - faceOuterOrigin.y) / uy
  ) : len;
  const desiredReach = Math.max(originRadiusPx * 2.2, Math.min(maxReachPx, squareReach));
  const reachPx = originRadiusPx * 1.4 + (desiredReach - originRadiusPx * 1.4) * shoot;
  const target: Point2D = {
    x: faceOuterOrigin.x + ux * reachPx,
    y: faceOuterOrigin.y + uy * reachPx,
  };

  const nearHalf = originRadiusPx;
  // Spotlight gets tighter the further from the origin the cursor is dragged
  const safeMaxReach = Math.max(originRadiusPx * 2, maxReachPx);
  const reachRatio = Math.min(1, Math.max(0, (reachPx - originRadiusPx * 1.4) / (safeMaxReach - originRadiusPx * 1.4)));
  const farHalf = insideSquare ? originRadiusPx * 2.6 : Math.max(
    originRadiusPx * 0.45,
    originRadiusPx * 1.85 - reachRatio * (originRadiusPx * 1.35)
  );
  const nx = -uy;
  const ny = ux;

  const p1x = faceOuterOrigin.x + nx * nearHalf;
  const p1y = faceOuterOrigin.y + ny * nearHalf;
  const p2x = target.x + nx * farHalf;
  const p2y = target.y + ny * farHalf;
  const p3x = target.x - nx * farHalf;
  const p3y = target.y - ny * farHalf;
  const p4x = faceOuterOrigin.x - nx * nearHalf;
  const p4y = faceOuterOrigin.y - ny * nearHalf;

  // Clean flat 2D trapezoid tangent join; full uncut circles sit cleanly at both origin & destination
  const pathD = [
    `M ${p1x.toFixed(2)} ${p1y.toFixed(2)}`,
    `L ${p2x.toFixed(2)} ${p2y.toFixed(2)}`,
    `L ${p3x.toFixed(2)} ${p3y.toFixed(2)}`,
    `L ${p4x.toFixed(2)} ${p4y.toFixed(2)} Z`,
  ].join(' ');

  return {
    pathD,
    origin: faceOuterOrigin,
    target,
    originRadiusPx,
    destinationRadiusPx: farHalf,
    originComplementaryHex,
    stageDimOpacity: shoot * (darkMode ? 0.80 : 0.74),
    reachPx,
  };
}

export function evaluateFaceplateChoice(
  lipX: number,
  restLipX: number,
  thresholdPx: number = INTRO_FACEPLATE_THRESHOLD_PX,
  lipY?: number,
  restLipY?: number
): FaceplateChoiceEvaluation {
  const deltaX = lipX - restLipX;
  const safeThreshold = Math.max(1, thresholdPx);
  const progressY = Math.max(0, Math.min(1, -deltaX / safeThreshold));
  const progressN = Math.max(0, Math.min(1, deltaX / safeThreshold));

  const baseLipY = restLipY ?? 547.25;
  const { targetY: targetPtY, targetN: targetPtN } = getIntroTargetPoints({
    x: restLipX,
    y: baseLipY,
  });
  const currentY = lipY ?? targetPtY.y;

  const onTopOfY = Math.hypot(lipX - targetPtY.x, currentY - targetPtY.y) <= INTRO_TARGET_RADIUS_PX;
  const onTopOfN = Math.hypot(lipX - targetPtN.x, currentY - targetPtN.y) <= INTRO_TARGET_RADIUS_PX;

  const choice: IntroChoice | null =
    onTopOfY || deltaX <= -safeThreshold
      ? 'Y'
      : onTopOfN || deltaX >= safeThreshold
      ? 'N'
      : null;

  return {
    choice,
    deltaX,
    progressY: onTopOfY ? 1 : progressY,
    progressN: onTopOfN ? 1 : progressN,
    placedOnTop: onTopOfY || onTopOfN,
  };
}

export function computeFaceplateSeeingRangeMaxPx(
  faceplateCenter: Point2D,
  vitruvianOrigin: Point2D,
  vitruvianRadius: number
): number {
  const dx = faceplateCenter.x - vitruvianOrigin.x;
  const verticalSpan = Math.sqrt(
    Math.max(0, vitruvianRadius * vitruvianRadius - dx * dx)
  );
  const circleTopY = vitruvianOrigin.y - verticalSpan;
  return Math.max(
    24,
    Math.abs(faceplateCenter.y - circleTopY) * FACEPLATE_CURSOR_RANGE_MULTIPLIER
  );
}

export function easeFaceplateSeeingCursor(
  anchorCenter: Point2D,
  rawTargetWorld: Point2D,
  maxRangePx: number
): Point2D {
  // The pointer should settle by the midpoint of the available sight range;
  // Shift-drag bypasses this helper in the canvas interaction layer.
  const safeMax = Math.max(1, maxRangePx * 0.5);
  const dx = rawTargetWorld.x - anchorCenter.x;
  const dy = rawTargetWorld.y - anchorCenter.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-6) {
    return { x: anchorCenter.x, y: anchorCenter.y };
  }
  const easedDist = safeMax * Math.tanh(dist / safeMax);
  const scale = easedDist / dist;
  return {
    x: anchorCenter.x + dx * scale,
    y: anchorCenter.y + dy * scale,
  };
}

export const DOUBLE_LINE_TOP_WORLD_Y = 370;
export const PLANQUETTE_CHOOSE_HAND_LABEL = 'Choose a hand.';
export const PLANQUETTE_CALIBRATION_KICKER = 'HAND CALIBRATION';
export const PLANQUETTE_TITLE = 'What is your name?';
export const PLANQUETTE_WARNING = 'WARNING RESULTS ARE FINAL';
export const OPTIMIZING_NAME_BANNER = 'OPTIMIZING YOUR NAME';
export const TARGET_OPTIMIZED_NAME = 'Bytruvyus';
export const PLANQUETTE_IDLE_COMMIT_MS = 5000;

export interface NameOptimizationStep {
  text: string;
  activeIndex: number;
  action: 'init' | 'twist' | 'backspace' | 'type' | 'morph' | 'done';
  keyLabel?: string;
  dwellMs: number;
}

const SIM_NEIGHBORS: Record<string, string> = {
  a: 'eouqs', b: 'pvhdn', c: 'sktx', d: 'tbfr', e: 'iyuoa', f: 'vtg',
  g: 'jybh', h: 'nbj', i: 'ylue', j: 'iygh', k: 'ctil', l: 'itj',
  m: 'nuvw', n: 'muhb', o: 'uiqa', p: 'brlo', q: 'oau', r: 'tvny',
  s: 'zcxa', t: 'dryf', u: 'vyio', v: 'ubwf', w: 'vuy', x: 'szc',
  y: 'iuvt', z: 'sx',
};

function nextSimilarChar(fromChar: string, toChar: string): string {
  const start = fromChar.toLowerCase();
  const goal = toChar.toLowerCase();
  if (start === goal) return toChar;
  const direct = SIM_NEIGHBORS[start];
  if (!direct || !SIM_NEIGHBORS[goal]) return toChar;
  if (direct.includes(goal)) return toChar;
  const queue: Array<[string, string | null]> = [[start, null]];
  const seen = new Set<string>([start]);
  while (queue.length > 0) {
    const [cur, firstHop] = queue.shift()!;
    for (const nb of SIM_NEIGHBORS[cur] ?? '') {
      const hop = firstHop ?? nb;
      if (nb === goal) return hop;
      if (!seen.has(nb)) {
        seen.add(nb);
        queue.push([nb, hop]);
      }
    }
  }
  return toChar;
}

function getDecoyNeighbor(targetChar: string): string | null {
  const nbs = SIM_NEIGHBORS[targetChar.toLowerCase()];
  if (!nbs) return null;
  for (const ch of nbs) {
    if (ch !== targetChar.toLowerCase()) return ch;
  }
  return null;
}

export function buildNameOptimizationSteps(
  rawInput: string,
  targetName: string = TARGET_OPTIMIZED_NAME
): NameOptimizationStep[] {
  const source = rawInput.trim().replace(/\s+/g, ' ');
  const target = Array.from(targetName);
  const chars = Array.from(source);
  const steps: NameOptimizationStep[] = [
    { text: source, activeIndex: 0, action: 'init', dwellMs: 420 },
  ];

  // Phase 1: Rubik's-cube adjacent twists to orbit matching letters toward their target slots
  let twists = 0;
  for (let i = 0; i < target.length && twists < 6; i++) {
    if (chars[i]?.toLowerCase() === target[i].toLowerCase()) continue;
    const matchIdx = chars.findIndex((c, idx) => {
      if (idx === i || Math.abs(idx - i) > 4) return false;
      if (idx < target.length && c.toLowerCase() === target[idx].toLowerCase()) return false;
      return c.toLowerCase() === target[i].toLowerCase();
    });
    if (matchIdx === -1) continue;
    const dest = Math.min(i, chars.length - 1);
    if (matchIdx > dest) {
      for (let k = matchIdx; k > dest && twists < 6; k--) {
        const tmp = chars[k - 1];
        chars[k - 1] = chars[k];
        chars[k] = tmp;
        twists += 1;
        steps.push({
          text: chars.join(''),
          activeIndex: k - 1,
          action: 'twist',
          keyLabel: '⇄',
          dwellMs: 320,
        });
      }
    } else if (matchIdx < dest) {
      for (let k = matchIdx; k < dest && twists < 6; k++) {
        const tmp = chars[k + 1];
        chars[k + 1] = chars[k];
        chars[k] = tmp;
        twists += 1;
        steps.push({
          text: chars.join(''),
          activeIndex: k + 1,
          action: 'twist',
          keyLabel: '⇄',
          dwellMs: 320,
        });
      }
    }
  }

  // Phase 2: Live keyboard corrections, similarity hops, and occasional decoy feints
  let feints = 0;
  for (let i = 0; i < target.length; i++) {
    const goal = target[i];
    if (i >= chars.length) {
      const decoy = feints < 2 ? getDecoyNeighbor(goal) : null;
      if (decoy) {
        feints += 1;
        chars.push(decoy);
        steps.push({ text: chars.join(''), activeIndex: i, action: 'type', keyLabel: decoy, dwellMs: 340 });
        chars.pop();
        steps.push({ text: chars.join(''), activeIndex: i, action: 'backspace', keyLabel: '⌫', dwellMs: 260 });
      }
      chars.push(goal);
      steps.push({ text: chars.join(''), activeIndex: i, action: 'type', keyLabel: goal, dwellMs: 350 });
      continue;
    }

    if (chars[i] === goal) continue;

    // 1-2 similarity hops before snapping or keyboard-correcting into goal
    const hop1 = nextSimilarChar(chars[i], goal);
    if (hop1 !== goal && hop1 !== chars[i]) {
      chars[i] = hop1;
      steps.push({ text: chars.join(''), activeIndex: i, action: 'morph', keyLabel: hop1, dwellMs: 330 });
    }

    const doFeint = feints < 2 && chars[i].toLowerCase() !== goal.toLowerCase();
    if (doFeint) {
      const decoy = getDecoyNeighbor(goal);
      if (decoy && decoy !== chars[i].toLowerCase()) {
        feints += 1;
        chars.splice(i, 1);
        steps.push({ text: chars.join(''), activeIndex: i, action: 'backspace', keyLabel: '⌫', dwellMs: 250 });
        chars.splice(i, 0, decoy);
        steps.push({ text: chars.join(''), activeIndex: i, action: 'type', keyLabel: decoy, dwellMs: 360 });
        chars.splice(i, 1);
        steps.push({ text: chars.join(''), activeIndex: i, action: 'backspace', keyLabel: '⌫', dwellMs: 260 });
        chars.splice(i, 0, goal);
        steps.push({ text: chars.join(''), activeIndex: i, action: 'type', keyLabel: goal, dwellMs: 360 });
        continue;
      }
    }

    if (chars[i] !== goal) {
      chars[i] = goal;
      steps.push({ text: chars.join(''), activeIndex: i, action: 'type', keyLabel: goal, dwellMs: 330 });
    }
  }

  // Phase 3: Backspace any leftover trailing characters beyond targetName
  while (chars.length > target.length) {
    chars.pop();
    steps.push({
      text: chars.join(''),
      activeIndex: Math.max(0, chars.length),
      action: 'backspace',
      keyLabel: '⌫',
      dwellMs: 240,
    });
  }

  steps.push({
    text: targetName,
    activeIndex: targetName.length,
    action: 'done',
    keyLabel: '⏎',
    dwellMs: 950,
  });
  return steps;
}

export const PLANQUETTE_CHARS = [
  ' ',
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
  ' ',
] as const;

export const PLANQUETTE_ARC_RADIUS = 510;
export const PLANQUETTE_ARC_CENTER_Y = 900;
export const PLANQUETTE_ARC_HALF_SPAN_DEG = 58;
export const PLANQUETTE_ARC_FONT_SIZE = 60;
export const PLANQUETTE_ARC_HIT_BAND_PX = 38;

export interface PlanquetteArcLetter {
  index: number;
  char: string;
  label: string;
  isSpace: boolean;
  angleDeg: number;
  x: number;
  y: number;
}

export interface PlanquetteArcLayout {
  centerX: number;
  centerY: number;
  radius: number;
  halfSpanDeg: number;
  stepDeg: number;
  fontSize: number;
  hitBandPx: number;
  apexY: number;
  letters: PlanquetteArcLetter[];
}

export const PLANQUETTE_CAMERA_FRAME = {
  halfWidth: 660,
  minY: 56,
  maxY: 920,
} as const;

export function computePlanquetteCamera(
  vw: number,
  vh: number,
  originX = PAPER_WIDTH / 2,
  _originY = PAPER_HEIGHT / 2
): { zoom: number; pan: Point2D } {
  const safeWidth = Math.max(160, vw - 32);
  const safeHeight = Math.max(160, vh - 28);
  const frameWidth = PLANQUETTE_CAMERA_FRAME.halfWidth * 2;
  const frameHeight = PLANQUETTE_CAMERA_FRAME.maxY - PLANQUETTE_CAMERA_FRAME.minY;
  const zoom = Math.max(
    0.42,
    Math.min(1.45, Number(Math.min(safeWidth / frameWidth, safeHeight / frameHeight).toFixed(4)))
  );
  const frameCenterY = (PLANQUETTE_CAMERA_FRAME.minY + PLANQUETTE_CAMERA_FRAME.maxY) / 2;
  return {
    zoom,
    pan: {
      x: vw / 2 - originX * zoom,
      y: vh / 2 - frameCenterY * zoom,
    },
  };
}

export function computePlanquetteArc(
  originX = 681.5,
  originY = PLANQUETTE_ARC_CENTER_Y,
  radius = PLANQUETTE_ARC_RADIUS,
  halfSpanDeg = PLANQUETTE_ARC_HALF_SPAN_DEG
): PlanquetteArcLayout {
  const count = PLANQUETTE_CHARS.length;
  const stepDeg = (halfSpanDeg * 2) / Math.max(1, count - 1);
  const letters: PlanquetteArcLetter[] = PLANQUETTE_CHARS.map((char, index) => {
    const angleDeg = -halfSpanDeg + index * stepDeg;
    const rad = (angleDeg * Math.PI) / 180;
    const isSpace = char === ' ';
    return {
      index,
      char,
      label: isSpace ? '␣' : char,
      isSpace,
      angleDeg,
      x: originX + radius * Math.sin(rad),
      y: originY - radius * Math.cos(rad),
    };
  });

  return {
    centerX: originX,
    centerY: originY,
    radius,
    halfSpanDeg,
    stepDeg,
    fontSize: PLANQUETTE_ARC_FONT_SIZE,
    hitBandPx: PLANQUETTE_ARC_HIT_BAND_PX,
    apexY: originY - radius,
    letters,
  };
}

export function computeHandCalibrationTargets(
  originX = 681.5,
  originY = PAPER_HEIGHT / 2
): {
  rightHandTarget: Point2D;
  leftHandTarget: Point2D;
} {
  const arc = computePlanquetteArc(originX, originY);
  const letterA = arc.letters.find((l) => l.char === 'A') ?? arc.letters[1];
  const letterZ = arc.letters.find((l) => l.char === 'Z') ?? arc.letters[arc.letters.length - 2];
  return {
    rightHandTarget: { x: letterA.x, y: letterA.y },
    leftHandTarget: { x: letterZ.x, y: letterZ.y },
  };
}

export function hitTestPlanquetteArc(
  worldX: number,
  worldY: number,
  layout: PlanquetteArcLayout
): PlanquetteArcLetter | null {
  const dx = worldX - layout.centerX;
  const dy = layout.centerY - worldY;
  const radialDist = Math.hypot(dx, dy);
  if (Math.abs(radialDist - layout.radius) > layout.hitBandPx) {
    return null;
  }

  const angleDeg = (Math.atan2(dx, dy) * 180) / Math.PI;
  const maxAngle = layout.halfSpanDeg + layout.stepDeg * 0.65;
  if (Math.abs(angleDeg) > maxAngle) {
    return null;
  }

  const rawIdx = Math.round((angleDeg + layout.halfSpanDeg) / layout.stepDeg);
  const idx = Math.max(0, Math.min(layout.letters.length - 1, rawIdx));
  return layout.letters[idx] ?? null;
}

export function projectFaceplateToPlanquetteArc(
  headWorld: Point2D,
  lipWorld: Point2D,
  pointerWorld: Point2D,
  layout: PlanquetteArcLayout
): Point2D {
  const ptrDx = pointerWorld.x - headWorld.x;
  const ptrDy = pointerWorld.y - headWorld.y;
  const ptrLen = Math.hypot(ptrDx, ptrDy);

  // If pointer is already on the outer arc band, track it directly
  const ptrRadius = Math.hypot(pointerWorld.x - layout.centerX, layout.centerY - pointerWorld.y);
  if (
    Math.abs(ptrRadius - layout.radius) <= layout.hitBandPx &&
    pointerWorld.y <= layout.centerY
  ) {
    return pointerWorld;
  }

  // Raycast upward/outward faceplate sightline onto the Ouija arc circle
  const aimingAtArc = ptrLen > 12 && pointerWorld.y <= headWorld.y + 40;
  if (!aimingAtArc) {
    return lipWorld;
  }

  const ux = ptrDx / ptrLen;
  const uy = ptrDy / ptrLen;
  const ox = headWorld.x - layout.centerX;
  const oy = headWorld.y - layout.centerY;
  const b = ox * ux + oy * uy;
  const c = ox * ox + oy * oy - layout.radius * layout.radius;
  const disc = b * b - c;
  if (disc < 0) {
    return lipWorld;
  }

  const t = -b + Math.sqrt(disc);
  if (t <= 0) {
    return lipWorld;
  }

  const hitX = headWorld.x + t * ux;
  const hitY = headWorld.y + t * uy;
  const angleDeg = (Math.atan2(hitX - layout.centerX, layout.centerY - hitY) * 180) / Math.PI;
  const clampedAngle = Math.max(
    -layout.halfSpanDeg - layout.stepDeg * 0.4,
    Math.min(layout.halfSpanDeg + layout.stepDeg * 0.4, angleDeg)
  );
  const rad = (clampedAngle * Math.PI) / 180;
  return {
    x: layout.centerX + layout.radius * Math.sin(rad),
    y: layout.centerY - layout.radius * Math.cos(rad),
  };
}

export const SENSE_ORB_FLIGHT_FRAMES = 10;
export const SENSE_ORB_SHATTER_FRAMES = 4;
const ORB_FRAMES = SENSE_ORB_FLIGHT_FRAMES + SENSE_ORB_SHATTER_FRAMES;
export const SENSE_ORB_DURATION_MS = ORB_FRAMES * (1000 / 24);
export const SPOTLIGHT_FIREBALL_DURATION_MS = SENSE_ORB_DURATION_MS;

export interface SenseOrbEmber {
  x: number;
  y: number;
  radiusPx: number;
  opacity: number;
}

export type SpotlightFireballEmber = SenseOrbEmber;

export interface SenseOrbVisualFrame {
  active: boolean;
  progress: number;
  origin: Point2D;
  target: Point2D;
  head: Point2D;
  tail: Point2D;
  angleDeg: number;
  coreRadiusPx: number;
  haloRadiusPx: number;
  opacity: number;
  impactRingRadiusPx: number;
  impactRingOpacity: number;
  embers: SenseOrbEmber[];
}

export type SpotlightFireballVisualFrame = SenseOrbVisualFrame;

export interface SenseOrbViewportBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export type SpotlightFireballViewportBounds = SenseOrbViewportBounds;

export function computeOffscreenRayDistance(
  origin: Point2D,
  ux: number,
  uy: number,
  bounds?: SenseOrbViewportBounds,
  marginPx = 260
): number {
  if (!bounds) {
    return 2000;
  }
  const minX = bounds.minX - marginPx;
  const maxX = bounds.maxX + marginPx;
  const minY = bounds.minY - marginPx;
  const maxY = bounds.maxY + marginPx;
  const tx =
    ux > 1e-6
      ? (maxX - origin.x) / ux
      : ux < -1e-6
      ? (minX - origin.x) / ux
      : Number.POSITIVE_INFINITY;
  const ty =
    uy > 1e-6
      ? (maxY - origin.y) / uy
      : uy < -1e-6
      ? (minY - origin.y) / uy
      : Number.POSITIVE_INFINITY;
  const rayExit = Math.min(tx, ty);
  const diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  if (!Number.isFinite(rayExit) || rayExit <= 0) {
    return Math.max(1800, diag + marginPx * 2);
  }
  return Math.max(rayExit + marginPx, diag * 0.65 + marginPx);
}

/**
 * Launches the richer, more saturated emerald Sense Orb projectile from the outer face point
 * completely off screen along the aim vector.
 */
export function computeSenseOrbFrame(
  origin: Point2D,
  cursorAtRelease: Point2D,
  progress: number,
  chargeIntensity = 1,
  viewportWorldBounds?: SenseOrbViewportBounds,
  retainedRadius?: number
): SenseOrbVisualFrame {
  const p = Math.max(0, Math.min(1, progress));
  const dx = cursorAtRelease.x - origin.x;
  const dy = cursorAtRelease.y - origin.y;
  const rawDist = Math.hypot(dx, dy);
  const ux = rawDist > 1e-4 ? dx / rawDist : 0;
  const uy = rawDist > 1e-4 ? dy / rawDist : 1;
  const bounds = viewportWorldBounds;
  // A parallel ray never intersects that pair of walls. For a clipped origin
  // pointing away from the viewport, terminate immediately at the near edge.
  const exitDistance = (coordinate: number, direction: number, low: number, high: number) =>
    direction === 0 ? Infinity : ((direction > 0 ? high : low) - coordinate) / direction;
  const launchDist = bounds ? Math.max(0, Math.min(
    exitDistance(origin.x, ux, bounds.minX, bounds.maxX),
    exitDistance(origin.y, uy, bounds.minY, bounds.maxY)
  )) : 2000;
  const target: Point2D = {
    x: origin.x + ux * launchDist,
    y: origin.y + uy * launchDist,
  };
  const angleDeg = (Math.atan2(uy, ux) * 180) / Math.PI;

  const power = Math.max(0.2, Math.min(1, chargeIntensity));
  // Drag distance/charge controls how aggressively the projectile reaches the edge.
  const frameFloat = p * ORB_FRAMES;
  const flight = Math.min(1, frameFloat / SENSE_ORB_FLIGHT_FRAMES);
  const impact = p >= SENSE_ORB_FLIGHT_FRAMES / ORB_FRAMES - 1e-8;
  const fall = Math.max(
    0,
    (frameFloat - SENSE_ORB_FLIGHT_FRAMES + 1) / SENSE_ORB_SHATTER_FRAMES
  );
  const travelEase = 1 - Math.pow(1 - flight, 1.1 + power * 0.7);
  const tailLagP = Math.max(0, p - 0.08) / 0.92;
  const tailEase = 1 - Math.pow(1 - tailLagP, 1.45);
  const head: Point2D = {
    x: origin.x + (target.x - origin.x) * travelEase,
    y: origin.y + (target.y - origin.y) * travelEase,
  };
  const tail: Point2D = {
    x: origin.x + (target.x - origin.x) * tailEase,
    y: origin.y + (target.y - origin.y) * tailEase,
  };

  const chargeBoost = 0.95 + Math.max(0.2, Math.min(1, chargeIntensity)) * 0.4;
  // Keep the impact fragments visible for roughly four projected frames.
  const fadeOut = impact ? Math.max(0, 1 - (fall - 0.25)) : 1;
  const coreRadiusPx = (26 + Math.sin(Math.min(1, p * 1.4) * Math.PI) * 7) * chargeBoost;
  const haloRadiusPx = coreRadiusPx * (2.4 + p * 0.55);
  const impactProgress = p <= 0.45 ? p / 0.45 : 1;
  const impactRingRadiusPx = impactProgress > 0 ? 24 + impactProgress * 98 * chargeBoost : 0;
  const impactRingOpacity = p < 0.45 ? (1 - impactProgress) * 0.9 : 0;

  if (impact && retainedRadius !== undefined) {
    const t = Math.min(1, (frameFloat - SENSE_ORB_FLIGHT_FRAMES) / 3);
    const eased = t * t * (3 - 2 * t);
    const impactRadius = (26 + Math.sin(Math.min(1, SENSE_ORB_FLIGHT_FRAMES / ORB_FRAMES * 1.4) * Math.PI) * 7) * chargeBoost;
    const radius = impactRadius + (retainedRadius - impactRadius) * eased;
    return { active: true, progress: p, origin, target, head: target, tail: target, angleDeg,
      coreRadiusPx: radius, haloRadiusPx: radius * (1 + 1.4 * (1 - eased)), opacity: 1,
      impactRingRadiusPx: 0, impactRingOpacity: 0, embers: [] };
  }

  const embers: SenseOrbEmber[] = [-18, -8, 0, 9, 19].map((spreadDeg, idx) => {
    const emberRad = ((angleDeg + spreadDeg) * Math.PI) / 180;
    const lag = 18 + idx * 14 + p * 56;
    // Scatter back into view along the incoming ray, then accelerate downward.
    const kick = (36 + idx * 8) * chargeBoost;
    const spread = (idx - 2) * 9;
    return {
      x: impact ? target.x + (-ux * kick - uy * spread) * fall : head.x - Math.cos(emberRad) * lag,
      y: impact ? target.y + (-uy * kick + ux * spread) * fall + 32 * fall * fall : head.y - Math.sin(emberRad) * lag,
      radiusPx: Math.max(2.8, (6.5 - idx * 0.65) * (1 - p * 0.3)),
      opacity: fadeOut * (0.94 - idx * 0.1),
    };
  });

  return {
    active: p > 0 && p < 1,
    progress: p,
    origin,
    target,
    head,
    tail,
    angleDeg,
    coreRadiusPx: impact ? 0 : coreRadiusPx,
    haloRadiusPx: impact ? 0 : haloRadiusPx,
    opacity: impact ? 0 : fadeOut,
    impactRingRadiusPx,
    impactRingOpacity,
    embers,
  };
}

export const FACEPLATE_BOUNCE_FRAMES = 16;
export const FACEPLATE_BOUNCE_DURATION_MS = FACEPLATE_BOUNCE_FRAMES * (1000 / 24);

/**
 * Fires the faceplate itself as a projectile to the viewport boundary along the aim ray,
 * then bounces straight back to the live faceplate socket (`returnTarget`).
 */
export function computeFaceplateBounceFrame(
  origin: Point2D,
  cursorAtRelease: Point2D,
  progress: number,
  chargeIntensity = 1,
  viewportWorldBounds?: SenseOrbViewportBounds,
  returnTarget: Point2D = origin
): SenseOrbVisualFrame {
  const p = Math.max(0, Math.min(1, progress));
  const dx = cursorAtRelease.x - origin.x;
  const dy = cursorAtRelease.y - origin.y;
  const rawDist = Math.hypot(dx, dy);
  const ux = rawDist > 1e-4 ? dx / rawDist : 0;
  const uy = rawDist > 1e-4 ? dy / rawDist : 1;
  const bounds = viewportWorldBounds;
  const exitDistance = (coordinate: number, direction: number, low: number, high: number) =>
    direction === 0 ? Infinity : ((direction > 0 ? high : low) - coordinate) / direction;
  const wallDist = bounds
    ? Math.max(
        0,
        Math.min(
          exitDistance(origin.x, ux, bounds.minX, bounds.maxX),
          exitDistance(origin.y, uy, bounds.minY, bounds.maxY)
        )
      )
    : 1400;
  const power = Math.max(0.25, Math.min(1, chargeIntensity));
  const bounceDist = wallDist > 160 ? Math.max(240, wallDist) : wallDist;
  const bouncePoint: Point2D = {
    x: origin.x + ux * bounceDist,
    y: origin.y + uy * bounceDist,
  };

  const split = 0.46;
  const isReturning = p > split;
  const outT = Math.min(1, p / split);
  const returnT = isReturning ? Math.min(1, (p - split) / (1 - split)) : 0;

  // Fast snap outward into the wall, then elastic rebound straight back to the head socket.
  const outEase = 1 - Math.pow(1 - outT, 2.1);
  const returnEase = 1 - Math.pow(1 - returnT, 2.2);

  const head: Point2D = isReturning
    ? {
        x: bouncePoint.x + (returnTarget.x - bouncePoint.x) * returnEase,
        y: bouncePoint.y + (returnTarget.y - bouncePoint.y) * returnEase,
      }
    : {
        x: origin.x + (bouncePoint.x - origin.x) * outEase,
        y: origin.y + (bouncePoint.y - origin.y) * outEase,
      };

  const tailLag = Math.max(0, p - 0.06);
  const tailReturning = tailLag > split;
  const tailOutEase = 1 - Math.pow(1 - Math.min(1, tailLag / split), 2.1);
  const tailReturnEase = tailReturning
    ? 1 - Math.pow(1 - Math.min(1, (tailLag - split) / (1 - split)), 2.2)
    : 0;
  const tail: Point2D = tailReturning
    ? {
        x: bouncePoint.x + (returnTarget.x - bouncePoint.x) * tailReturnEase,
        y: bouncePoint.y + (returnTarget.y - bouncePoint.y) * tailReturnEase,
      }
    : {
        x: origin.x + (bouncePoint.x - origin.x) * tailOutEase,
        y: origin.y + (bouncePoint.y - origin.y) * tailOutEase,
      };

  const vx = isReturning ? returnTarget.x - bouncePoint.x : ux;
  const vy = isReturning ? returnTarget.y - bouncePoint.y : uy;
  const angleDeg = (Math.atan2(vy, vx) * 180) / Math.PI;
  const chargeBoost = 0.95 + power * 0.3;
  const coreRadiusPx = 25.5 * chargeBoost;
  const haloRadiusPx = coreRadiusPx * 1.9;

  // Brief impact ring right as the faceplate bounces off the boundary.
  const impactDelta = p - split;
  const impactRingOpacity =
    impactDelta >= 0 && impactDelta < 0.24 ? (1 - impactDelta / 0.24) * 0.85 : 0;
  const impactRingRadiusPx =
    impactDelta >= 0 && impactDelta < 0.24 ? 22 + (impactDelta / 0.24) * 76 * chargeBoost : 0;

  return {
    active: p > 0 && p < 1,
    progress: p,
    origin,
    target: bouncePoint,
    head,
    tail,
    angleDeg,
    coreRadiusPx,
    haloRadiusPx,
    opacity: 1,
    impactRingRadiusPx,
    impactRingOpacity,
    embers: [],
  };
}

/** A brief squash at the muzzle, followed by stretch along the shot axis. */
export function computeOrbSmearTransform({ progress, head, angleDeg }: SenseOrbVisualFrame): string | undefined {
  if (progress >= 0.96) return undefined;
  const bounceSquash = Math.exp(-Math.pow((progress - 0.46) / 0.06, 2));
  const launchSquash = Math.max(0, 1 - progress / 0.08);
  const flightStretch =
    Math.sin(Math.PI * Math.min(1, Math.max(0, progress / 0.44))) ** 2 * 0.45 +
    Math.sin(Math.PI * Math.min(1, Math.max(0, (progress - 0.5) / 0.46))) ** 2 * 0.38;
  const along = Math.max(0.58, 1 - 0.36 * Math.max(launchSquash, bounceSquash) + flightStretch);
  const across = 1 / Math.sqrt(along);
  return `translate(${head.x} ${head.y}) rotate(${angleDeg}) scale(${along} ${across}) rotate(${-angleDeg}) translate(${-head.x} ${-head.y})`;
}

export const computeSpotlightFireballFrame = computeSenseOrbFrame;

