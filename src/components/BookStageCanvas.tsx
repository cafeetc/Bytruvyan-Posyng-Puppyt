import { TracedJointEffect } from './TracedJointEffect';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { JOINT_SPEC_MAP, REPO_STRAIN_CRIMSON } from '../data/digitalRig';
import {
  GROUND_CONTACT_TOLERANCE_PX,
  getGroundContactPin,
} from '../engine/PoseEngine';
import { GridConfig, PageId } from '../types/canvas';
import {
  ArmatureState,
  ComputedJoint,
  GroundContactPin,
  JointId,
  Point2D,
  RigSystemsConfig,
} from '../types/rig';
import {
  DEFAULT_TOGGLE_TRANSITION_MS,
  FaceplateLookCollarHold,
  HIP_BRIDGE_LINK_STAGE_PX,
  LegDragSourceRole,
  applyCollarSwivelDragInput,
  applyDigitSeparationCoupling,
  applyJointAngleConstraint,
  applyUngroundedFootOrientation,
  clampPelvisRotationAboveHips,
  computeArmature,
  captureLimbBends,
  getPhysicsMultiplier,
  interpolateArmatures,
  normalizeAngleDeg,
  setArmReverseSwivel,
  setJointMode,
  setNeckCollarSeparation,
  setShoulderSwivelSeparation,
  shortestAngleDelta,
  solveChainedPinConstraints,
  solveCollarToggleFromTarget,
  solveCompensatedLegIK,
  solveFaceplateLookIK,
  solveFingerLaserPointIK,
  solveGroundedLoinAdjustment,
  solveHipToggleFromTarget,
  solveJointIK,
  solveSpineCCDIK,
  solveLegDragWithCompensation,
  solvePlanquetteArmReach,
  solvePressurePlateContact,
  solveToggleHinge2Link,
  solveTorsoBalance,
  solveWaistBalanceHula,
  toggleArmReverseSwivel,
  updatePinnedTargetPosition,
} from '../utils/kinematics';
import {
  PROJECT_FPS,
  PROJECT_FRAME_MS,
  SIM_FPS,
  SIM_FRAMES_PER_PROJECTED,
  SIM_FRAME_MS,
  EnergyBurstVisualFrame,
  PoseEnergyMetrics,
  PoseFrame60,
  computeCursorPaceSimFrames,
  computePoseEnergy,
  computeMeasuringTapeTicks,
  selectStrongestPoseFromWindow,
} from '../utils/frameProjection';
import {
  CURSOR_STOP_DELAY_MS,
  DwellBurnFrame,
  FACEPLATE_BOUNCE_DURATION_MS,
  FACEPLATE_SPOTLIGHT_REACH_MULTIPLIER,
  SENSE_ORB_DURATION_MS,
  SenseOrbVisualFrame,
  SpotlightPhaseProgress,
  computeFaceOuterPoint,
  computeFaceplateBounceFrame,
  computeFaceplateSeeingRangeMaxPx,
  computeFaceplateLightProgress,
  computeHaloAbsorptionState,
  computeOrbSmearTransform,
  computeSenseOrbFrame,
  computeSpotlightBeamState,
  computeVitruvianCircleBoundaryPin,
  easeFaceplateSeeingCursor,
  getSpotlightPhaseLabel,
  smoothstep01,
  stepSpotlightTransition,
} from '../utils/introFraming';
import { classifyPoseInteraction, findNearestJointId } from '../utils/interaction';
import {
  MEGAPYXL_PX,
  PAPER_HEIGHT,
  PAPER_WIDTH,
  PYXL_PX,
  REPOSITORY_ASSET_PATHS,
  SUBPYXL_PX,
  computeProportionalCanons,
  computeSymmetricalFitZoom,
  getPageMetadata,
} from '../utils/proportions';
import { DigitalMannequin } from './DigitalMannequin';
import { ScanBorderLayer } from './ScanBorderLayer';
import { blendHexColors, resolveMannequinPalette } from '../utils/colorPalette';
import {
  BOLD_LASER_VISION_STROKE_WIDTH,
  PENCIL_LASER_VISION_STOPS,
  PencilStroke,
  PencilSide,
  STANDARD_PENCIL_STROKE_WIDTH,
  appendPencilPoint,
  buildStrokePathD,
  getPencilPaletteForSide,
  hasLaserLeftHand,
  resolvePencilDisplayStops,
  resolvePlacedStrokeColor,
  shouldRenderPencilLines,
} from '../utils/pencilStrokes';
import {
  DEFAULT_FINGER_GUN_CAPACITY,
  FingerGunShotEffect,
  GOLDEN_RATIO_INV,
  GUN_SMOKE_DURATION_MS,
  GunSmokeParticle,
  HandInertiaState,
  InkBulletsState,
  ONE_FRAME_FLASH_MS,
  REVOLVER_HAMMER_NOTCHES_DEG,
  computeGoldenScreenAnchor,
  computeNextHammerClickAction,
  computeRevolverHammerAngle,
  consumeInkBullet,
  createGunSmokeCloud,
  createInitialInkBulletsState,
  getThumbCockedDeg,
  isThumbEligibleForFingerGunHammer,
  isThumbHammerCocked,
  loadSingleInkBullet,
  stepGunSmokeCloud,
  stepHandHammerInertia,
} from '../utils/fingerGuns';

export interface FingerLaserVisualState {
  active: boolean;
  side: 'R' | 'L';
  beamStart: Point2D;
  beamEnd: Point2D;
  dotOpacity: number;
  ripplePathD?: string;
  rippleAmp?: number;
  phase?: 'retracting' | 'inertia' | 'settled';
}

export interface DualLaserVisualState {
  right: {
    beamStart: Point2D;
    beamEnd: Point2D;
    dotOpacity: number;
  };
  left: {
    beamStart: Point2D;
    beamEnd: Point2D;
    dotOpacity: number;
  };
}

export interface DragEndReleaseInfo {
  armature: ArmatureState;
  releaseSpeedPxPerSec: number;
  energy: PoseEnergyMetrics;
  preservePose?: boolean;
  cancelled?: boolean;
  altKey?: boolean;
  gazeTarget?: Point2D;
  faceplateRelease?: { power: number; direction: number; aimVector: Point2D; gazePoint?: Point2D };
  laserRelease?: {
    side: 'R' | 'L';
    tipOrigin: Point2D;
    dotAtRelease: Point2D;
  };
}

export interface ProjectionTelemetry {
  simFrame: number;
  projectedFrame: number;
  sourceOffset: number;
}

export interface BookStageCanvasProps {
  pageId: PageId;
  grid: GridConfig;
  darkMode: boolean;
  greyscaleMode?: boolean;
  pencilMode?: boolean;
  pencilLinesPinned?: boolean;
  fingerGunsMode?: boolean;
  inkBullets?: InkBulletsState;
  onInkBulletsChange?: React.Dispatch<React.SetStateAction<InkBulletsState>>;
  pencilStrokes?: readonly PencilStroke[];
  onPencilLiftChange?: (lifted: boolean) => void;
  onPencilStrokesChange?: React.Dispatch<React.SetStateAction<PencilStroke[]>>;
  zoom: number;
  pan: { x: number; y: number };
  armature: ArmatureState;
  computedJoints: Record<JointId, ComputedJoint>;
  selectedJointId: JointId;
  onZoomChange: (nextZoom: number) => void;
  onPanChange: (nextPan: { x: number; y: number }) => void;
  onViewportResize: (size: { width: number; height: number }) => void;
  onCursorMove?: (coords: { x: number; y: number } | null) => void;
  onSelectJoint: (id: JointId) => void;
  onUpdateArmature: (next: ArmatureState) => void;
  onAnimateArmature?: (next: ArmatureState, durationMs?: number) => void;
  isPoseTransitioning?: boolean;
  onCancelPoseTransition?: () => void;
  onCommitPoseHistory: () => void;
  rigSystems: RigSystemsConfig;
  snapbackEnabled?: boolean;
  showDorsalSpines?: boolean;
  onStartPressurePlate: () => void;
  onCommitPressurePlate: (armature: ArmatureState, height: number | undefined) => void;
  worldOverlay?: React.ReactNode;
  planquetteReachActive?: boolean;
  forceStageLightsUp?: boolean;
  forceActiveLaserSide?: 'R' | 'L' | 'both' | null;
  dwellBurnState?: DwellBurnFrame | null;
  onFaceplateDragChange?: (isDragging: boolean) => void;
  onFaceplateDragMove?: (drag: {
    pointer: Point2D;
    target: Point2D;
    isPinned?: boolean;
    pinnedBoundaryWorld?: Point2D | null;
    secondaryCursorWorld?: Point2D | null;
    faceOuterPoint?: Point2D;
    spotlightTarget?: Point2D;
    shootProgress?: number;
  }) => void;
  onPlanquetteDragChange?: (info: {
    isDragging: boolean;
    source: 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL' | null;
  }) => void;
  onPlanquetteDragMove?: (info: {
    source: 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL';
    effectorJointId: 'lip' | 'handR' | 'handL' | 'fingerTipR' | 'fingerTipL';
    effectorWorld: Point2D;
    headWorld?: Point2D;
    lipWorld?: Point2D;
    pointerWorld: Point2D;
    pointerScreen: Point2D;
    isPinned?: boolean;
    pinnedBoundaryWorld?: Point2D | null;
    secondaryCursorWorld?: Point2D | null;
    faceOuterPoint?: Point2D;
    spotlightTarget?: Point2D;
    shootProgress?: number;
  }) => void;
  onDragEnd?: (info?: DragEndReleaseInfo) => void;
  onCanvasClick?: () => void;
  onGestureStart?: (jointId: JointId, mode: 'ik' | 'fk') => void;
  onConfirmPointer?: (point: Point2D, command: boolean) => boolean;
  onHoverWorld?: (point: Point2D | null) => void;
  onPinJoint?: (jointId: JointId) => void;
  onOrbSegment?: (shotId: number, from: Point2D, to: Point2D) => void;
  confirmationActive?: boolean;
  faceplateReachActive?: boolean;
  inputBlocked?: boolean;
  inputResetKey?: number;
  energyBurstVisual?: EnergyBurstVisualFrame | null;
  fingerLaserVisual?: FingerLaserVisualState | null;
  recoilFrame?: number;
  dualLaserVisual?: DualLaserVisualState | null;
  suppressHeavyFilter?: boolean;
  transitionTelemetry?: ProjectionTelemetry | null;
  legacyModel?: boolean;
  showCanvasGuides?: boolean;
  onHoverJoint?: (id: JointId | null) => void;
  onColorActivationChange?: (level: number) => void;
  hitRadiusMultiplier?: number;
  isLowPerformance?: boolean;
}

const LIGHT_INK_OPACITY = {
  sub: 0.065,
  pyxl: 0.145,
  mega: 0.28,
  axis: 0.36,
  guide: 0.34,
} as const;

const EIGHT_HEAD_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const MAX_ZOOM = 5.0;

function getFigureBounds(joints: Record<JointId, ComputedJoint>) {
  const bounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };
  for (const joint of Object.values(joints)) {
    bounds.minX = Math.min(bounds.minX, joint.x, joint.endX);
    bounds.minY = Math.min(bounds.minY, joint.y, joint.endY);
    bounds.maxX = Math.max(bounds.maxX, joint.x, joint.endX);
    bounds.maxY = Math.max(bounds.maxY, joint.y, joint.endY);
  }
  return bounds;
}

type ActiveDragState =
  | {
      type: 'pan';
      startClientX: number;
      startClientY: number;
      startPanX: number;
      startPanY: number;
    }
  | {
      type: 'ik';
      jointId: JointId;
      startArmature?: ArmatureState;
      offsetX: number;
      offsetY: number;
    }
  | {
      type: 'faceplate_look';
      startArmature: ArmatureState;
      startFaceplate: Point2D;
      suppressShot?: boolean;
      maxSeeingRangePx: number;
      easedCursorWorld: Point2D;
      targetCursorWorld: Point2D;
      lastScreen: Point2D;
      offsetX: number;
      offsetY: number;
      pinnedBoundaryWorld: Point2D | null;
      secondaryCursorWorld: Point2D | null;
      collarHold?: FaceplateLookCollarHold;
    }
  | {
      type: 'pressure_plate';
      startArmature: ArmatureState;
      startGroundY: number;
      startPlateY: number | undefined;
      offsetY: number;
    }
  | {
      type: 'neck_collar_magnet';
      startPointer: Point2D;
      startSeparation: Point2D;
    }
  | {
      type: 'shoulder_swivel_magnet';
      startPointer: Point2D;
      startSeparation: Point2D;
    }
  | {
      type: 'fk_rotate';
      targetJointId: JointId;
      pivotX: number;
      pivotY: number;
      lastCursorDeg: number | null;
      rawAngle: number;
      startClientX: number;
      startClientY: number;
      didMoveDuringDrag: boolean;
      fingerGunHammerEligible?: boolean;
      fingerGunNotchIndex?: number;
      lastHandDeltaDeg?: number;
    }
  | {
      type: 'leg_fk';
      side: 'R' | 'L';
      sourceRole: LegDragSourceRole;
      startArmature: ArmatureState;
      pivotX: number;
      pivotY: number;
      lastCursorDeg: number | null;
      rawFemurAngle: number;
    }
  | {
      type: 'waist_balance';
      startPelvis: Point2D;
      startRootRotation: number;
      startLumbarAngle: number;
      startThoraxAngle: number;
      startNeckAngle: number;
      footRPin: GroundContactPin;
      footLPin: GroundContactPin;
      offsetX: number;
      offsetY: number;
    }
  | {
      type: 'torso_balance';
      startPelvis: Point2D;
      startRootRotation: number;
      startLumbarAngle: number;
      startThoraxAngle: number;
      startNeckAngle: number;
      footRPin: GroundContactPin;
      footLPin: GroundContactPin;
      offsetX: number;
      offsetY: number;
    }
  | {
      type: 'hip_toggle';
      offsetX: number;
      offsetY: number;
    }
  | {
      type: 'collar_toggle';
      side: 'R' | 'L';
      offsetX: number;
      offsetY: number;
    }
  | {
      type: 'arm_swivel';
      side: 'R' | 'L';
      startClientX: number;
      startClientY: number;
      startSwivelDeg: number;
      hasDragged: boolean;
    }
  | {
      type: 'finger_laser';
      side: 'R' | 'L';
      tipId: 'fingerTipR' | 'fingerTipL';
      startArmature: ArmatureState;
      startCursor: Point2D;
      laserDotWorld: Point2D;
      pinnedBoundaryWorld: Point2D | null;
      secondaryCursorWorld: Point2D | null;
      laserLeftHand?: boolean;
    }
  | {
      type: 'pin_drag';
      jointId: JointId;
      offsetX: number;
      offsetY: number;
    };

export const BookStageCanvas: React.FC<BookStageCanvasProps> = React.memo(({
  pageId,
  grid,
  darkMode,
  greyscaleMode = false,
  pencilMode = false,
  pencilLinesPinned = false,
  fingerGunsMode = false,
  inkBullets,
  onInkBulletsChange,
  pencilStrokes = [],
  onPencilLiftChange,
  onPencilStrokesChange,
  zoom,
  pan,
  armature,
  computedJoints,
  selectedJointId,
  onZoomChange,
  onPanChange,
  onViewportResize,
  onCursorMove,
  onSelectJoint,
  onUpdateArmature,
  onAnimateArmature,
  isPoseTransitioning = false,
  onCancelPoseTransition,
  onCommitPoseHistory,
  rigSystems,
  snapbackEnabled = true,
  showDorsalSpines = false,
  onStartPressurePlate,
  onCommitPressurePlate,
  worldOverlay,
  planquetteReachActive = false,
  forceStageLightsUp = false,
  forceActiveLaserSide = null,
  dwellBurnState = null,
  onFaceplateDragChange,
  onFaceplateDragMove,
  onPlanquetteDragChange,
  onPlanquetteDragMove,
  onDragEnd,
  onCanvasClick,
  onGestureStart,
  onConfirmPointer,
  onHoverWorld,
  onPinJoint,
  onOrbSegment,
  confirmationActive = false,
  faceplateReachActive = false,
  inputBlocked = false,
  inputResetKey = 0,
  energyBurstVisual = null,
  fingerLaserVisual = null,
  recoilFrame = 0,
  dualLaserVisual = null,
  suppressHeavyFilter = false,
  transitionTelemetry = null,
  legacyModel = true,
  showCanvasGuides = true,
  onHoverJoint,
  onColorActivationChange,
  hitRadiusMultiplier = 1,
  isLowPerformance = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [viewportSize, setViewportSize] = useState(() =>
    typeof window !== 'undefined'
      ? {
          width: Math.max(320, Math.round(window.innerWidth)),
          height: Math.max(240, Math.round(window.innerHeight - 84)),
        }
      : { width: 1440, height: 820 }
  );
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  const pencilModeRef = useRef(pencilMode);
  pencilModeRef.current = pencilMode;
  const fingerGunsModeRef = useRef(fingerGunsMode);
  fingerGunsModeRef.current = fingerGunsMode;
  const inkBulletsRef = useRef<InkBulletsState>(
    inkBullets ?? createInitialInkBulletsState(DEFAULT_FINGER_GUN_CAPACITY)
  );
  inkBulletsRef.current = inkBullets ?? inkBulletsRef.current;
  const handInertiaRef = useRef<(HandInertiaState & { appliedOffsetDeg: number }) | null>(null);
  const handInertiaRafRef = useRef<number | null>(null);
  const handInertiaPrevMsRef = useRef<number | null>(null);
  const [gunShotEffects, setGunShotEffects] = useState<FingerGunShotEffect[]>([]);
  const gunShotEffectsRef = useRef<FingerGunShotEffect[]>([]);
  gunShotEffectsRef.current = gunShotEffects;
  const gunSmokeRafRef = useRef<number | null>(null);
  const gunSmokePrevMsRef = useRef<number | null>(null);
  const onPencilStrokesChangeRef = useRef(onPencilStrokesChange);
  onPencilStrokesChangeRef.current = onPencilStrokesChange;
  const activePencilStrokeIdRef = useRef<string | null>(null);
  const pencilLiftedRef = useRef(false);
  const [pencilLifted, setPencilLifted] = useState(false);
  const updatePencilLift = useCallback((shift: boolean) => {
    const lifted = pencilModeRef.current && shift;
    if (lifted === pencilLiftedRef.current) return;
    pencilLiftedRef.current = lifted;
    activePencilStrokeIdRef.current = null;
    setPencilLifted(lifted);
    onPencilLiftChange?.(lifted);
  }, [onPencilLiftChange]);

  useEffect(() => {
    activePencilStrokeIdRef.current = null;
    updatePencilLift(pencilMode && shiftPressedRef.current);
  }, [pencilMode, updatePencilLift]);

  const writePencilPoint = useCallback((side: PencilSide, point: Point2D) => {
    const write = onPencilStrokesChangeRef.current;
    if (!pencilModeRef.current || pencilLiftedRef.current || !write) return;
    const id = activePencilStrokeIdRef.current ?? crypto.randomUUID();
    activePencilStrokeIdRef.current = id;
    write(strokes => appendPencilPoint(strokes, id, side, point));
  }, []);
  const [hoveredStageJointId, setHoveredStageJointId] = useState<JointId | null>(null);
  const dragSessionRef = useRef<{
    startArmature: ArmatureState;
    endArmature: ArmatureState;
    activeView: 'end' | 'start';
    shiftCount: number;
  } | null>(null);
  const [isGroundLineHovered, setIsGroundLineHovered] = useState(false);
  const [activePlusWorld, setActivePlusWorld] = useState<Point2D | null>(null);
  const [isCursorStopped, setIsCursorStopped] = useState(false);

  const armatureRef = useRef(armature);
  armatureRef.current = armature;
  const computedJointsRef = useRef(computedJoints);
  computedJointsRef.current = computedJoints;
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const shiftPressedRef = useRef(false);
  const [shiftPressed, setShiftPressed] = useState(false);
  const snapbackEnabledRef = useRef(snapbackEnabled);
  snapbackEnabledRef.current = snapbackEnabled;
  const spacePressedRef = useRef(false);

  const pendingUpdateRef = useRef<{
    hasCursor?: boolean;
    cursor?: { x: number; y: number } | null;
    pan?: { x: number; y: number };
    zoom?: number;
    armature?: ArmatureState;
  }>({});
  const flushFrameRef = useRef<number | null>(null);
  const pendingPointerMoveRef = useRef<{
    clientX: number;
    clientY: number;
    shiftKey?: boolean;
  } | null>(null);
  const pointerMoveFrameRef = useRef<number | null>(null);
  const faceplateEaseFrameRef = useRef<number | null>(null);
  const faceplateEaseLastMsRef = useRef<number | null>(null);
  const spotlightPhaseFrameRef = useRef<number | null>(null);
  const limbPickup = useRef<{ bends?: ReturnType<typeof captureLimbBends>; stance?: GroundContactPin }>({});
  const touches = useRef(new Map<number, Point2D>());
  const touchCamera = useRef<{ distance: number; zoom: number; anchor: Point2D; left: number; top: number } | null>(null);
  const touchNavigation = useRef(false);
  const activePointer = useRef<number | null>(null);
  const runtimeCallbacks = useRef({ onGestureStart, onHoverWorld, onPinJoint, onOrbSegment, confirmationActive });
  runtimeCallbacks.current = { onGestureStart, onHoverWorld, onPinJoint, onOrbSegment, confirmationActive };
  const shotSequence = useRef(0);
  const heldOrb = useRef<{ origin: Point2D; target: Point2D; power: number } | null>(null);
  const [loadedHoverBrushVisual, setLoadedHoverBrushVisual] = useState<{
    pin: Point2D;
    cursor: Point2D;
  } | null>(null);
  const fireballFrameRef = useRef<number | null>(null);
  const cursorStopTimerRef = useRef<number | null>(null);
  const lastFaceplateGazeRef = useRef<Point2D | null>(null);
  const [fireballVisual, setFireballVisual] = useState<SenseOrbVisualFrame | null>(null);
  const [dragProjectionTelemetry, setDragProjectionTelemetry] = useState<ProjectionTelemetry>({
    simFrame: 0,
    projectedFrame: 0,
    sourceOffset: 0,
  });
  const simPipelineRef = useRef<{
    simFrameCount: number;
    projectedFrameCount: number;
    lastProjectedOffset: number;
    windowFrames: PoseFrame60[];
    lastProjectedArmature: ArmatureState | null;
    lastSimArmature: ArmatureState | null;
    lastMoveTs: number;
    lastPointerWorld: Point2D | null;
    lastSpeedPxPerSec: number;
    idleFlushTimer: number | null;
  }>({
    simFrameCount: 0,
    projectedFrameCount: 0,
    lastProjectedOffset: 0,
    windowFrames: [],
    lastProjectedArmature: null,
    lastSimArmature: null,
    lastMoveTs: 0,
    lastPointerWorld: null,
    lastSpeedPxPerSec: 0,
    idleFlushTimer: null,
  });
  const [spotlightPhaseState, setSpotlightPhaseState] = useState<SpotlightPhaseProgress>({
    absorbProgress: 0,
    shootProgress: 0,
  });
  const spotlightPhaseRef = useRef<SpotlightPhaseProgress>(spotlightPhaseState);
  spotlightPhaseRef.current = spotlightPhaseState;

  const meta = getPageMetadata(pageId);
  const isCover = meta.substrate === 'cover';

  const flushUpdates = useCallback(() => {
    if (flushFrameRef.current !== null) {
      window.cancelAnimationFrame(flushFrameRef.current);
      flushFrameRef.current = null;
    }
    const pending = pendingUpdateRef.current;
    if (
      !pending.hasCursor &&
      pending.pan === undefined &&
      pending.zoom === undefined &&
      pending.armature === undefined
    ) {
      return;
    }
    pendingUpdateRef.current = {};

    if (pending.hasCursor) {
      onCursorMove?.(pending.cursor ?? null);
    }
    if (pending.zoom !== undefined) {
      onZoomChange(pending.zoom);
    }
    if (pending.pan !== undefined) {
      onPanChange(pending.pan);
    }
    if (pending.armature !== undefined) {
      onUpdateArmature(pending.armature);
    }
  }, [onCursorMove, onPanChange, onUpdateArmature, onZoomChange]);

  const enqueueUpdate = useCallback(
    (patch: {
      hasCursor?: boolean;
      cursor?: { x: number; y: number } | null;
      pan?: { x: number; y: number };
      zoom?: number;
      armature?: ArmatureState;
    }) => {
      pendingUpdateRef.current = {
        ...pendingUpdateRef.current,
        ...patch,
      };
      if (flushFrameRef.current !== null) return;
      flushFrameRef.current = window.requestAnimationFrame(() => {
        flushFrameRef.current = null;
        flushUpdates();
      });
    },
    [flushUpdates]
  );

  useEffect(() => {
    const onKeyChange = (e: KeyboardEvent) => {
      shiftPressedRef.current = e.shiftKey;
      setShiftPressed(e.shiftKey);
      updatePencilLift(e.shiftKey);
    };
    const onBlur = () => {
      touches.current.clear();
      touchCamera.current = null;
      touchNavigation.current = false;
      shiftPressedRef.current = false;
      setShiftPressed(false);
      updatePencilLift(false);
    };
    window.addEventListener('keydown', onKeyChange);
    window.addEventListener('keyup', onKeyChange);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyChange);
      window.removeEventListener('keyup', onKeyChange);
      window.removeEventListener('blur', onBlur);
      if (flushFrameRef.current !== null) {
        window.cancelAnimationFrame(flushFrameRef.current);
        flushFrameRef.current = null;
      }
      if (pointerMoveFrameRef.current !== null) {
        window.cancelAnimationFrame(pointerMoveFrameRef.current);
        pointerMoveFrameRef.current = null;
      }
      if (faceplateEaseFrameRef.current !== null) {
        window.cancelAnimationFrame(faceplateEaseFrameRef.current);
        faceplateEaseFrameRef.current = null;
      }
      if (spotlightPhaseFrameRef.current !== null) {
        window.cancelAnimationFrame(spotlightPhaseFrameRef.current);
        spotlightPhaseFrameRef.current = null;
      }
      if (fireballFrameRef.current !== null) {
        window.cancelAnimationFrame(fireballFrameRef.current);
        fireballFrameRef.current = null;
      }
      if (handInertiaRafRef.current !== null) {
        window.cancelAnimationFrame(handInertiaRafRef.current);
        handInertiaRafRef.current = null;
      }
      if (gunSmokeRafRef.current !== null) {
        window.cancelAnimationFrame(gunSmokeRafRef.current);
        gunSmokeRafRef.current = null;
      }
      if (cursorStopTimerRef.current !== null) {
        window.clearTimeout(cursorStopTimerRef.current);
        cursorStopTimerRef.current = null;
      }
      if (simPipelineRef.current.idleFlushTimer !== null) {
        window.clearTimeout(simPipelineRef.current.idleFlushTimer);
        simPipelineRef.current.idleFlushTimer = null;
      }
      pendingPointerMoveRef.current = null;
    };
  }, [updatePencilLift]);

  const cancelHandInertia = useCallback(() => {
    if (handInertiaRafRef.current !== null) {
      window.cancelAnimationFrame(handInertiaRafRef.current);
      handInertiaRafRef.current = null;
    }
    const active = handInertiaRef.current;
    if (active && Math.abs(active.appliedOffsetDeg) > 1e-4) {
      const handId: JointId = active.side === 'R' ? 'handR' : 'handL';
      const curArm = armatureRef.current;
      const handRt = curArm.joints[handId];
      if (handRt) {
        const restored: ArmatureState = {
          ...curArm,
          joints: {
            ...curArm.joints,
            [handId]: {
              ...handRt,
              localAngle: applyJointAngleConstraint(
                handRt.localAngle - active.appliedOffsetDeg,
                curArm.continuousSpin
              ),
            },
          },
        };
        armatureRef.current = restored;
        onUpdateArmature(restored);
      }
    }
    handInertiaRef.current = null;
    handInertiaPrevMsRef.current = null;
  }, [onUpdateArmature]);

  const triggerHandInertiaImpulse = useCallback(
    (side: 'R' | 'L', impulseDeg: number) => {
      if (handInertiaRef.current && handInertiaRef.current.side !== side) {
        cancelHandInertia();
      }
      const existing = handInertiaRef.current;
      handInertiaRef.current = {
        side,
        offsetDeg: (existing?.offsetDeg ?? 0) + impulseDeg,
        velocityDegPerSec: (existing?.velocityDegPerSec ?? 0) + impulseDeg * 18,
        appliedOffsetDeg: existing?.appliedOffsetDeg ?? 0,
      };
      if (handInertiaRafRef.current !== null) return;
      handInertiaPrevMsRef.current = performance.now();

      const step = (now: number) => {
        const current = handInertiaRef.current;
        if (!current) {
          handInertiaRafRef.current = null;
          handInertiaPrevMsRef.current = null;
          return;
        }
        const prevMs = handInertiaPrevMsRef.current ?? now;
        handInertiaPrevMsRef.current = now;
        const dtSec = Math.max(0.004, (now - prevMs) / 1000);
        const next = stepHandHammerInertia(
          {
            side: current.side,
            offsetDeg: current.offsetDeg,
            velocityDegPerSec: current.velocityDegPerSec,
          },
          dtSec
        );
        const handId: JointId = current.side === 'R' ? 'handR' : 'handL';
        const curArm = armatureRef.current;
        const handRt = curArm.joints[handId];

        if (!next) {
          if (handRt && Math.abs(current.appliedOffsetDeg) > 1e-4) {
            const settledArm: ArmatureState = {
              ...curArm,
              joints: {
                ...curArm.joints,
                [handId]: {
                  ...handRt,
                  localAngle: applyJointAngleConstraint(
                    handRt.localAngle - current.appliedOffsetDeg,
                    curArm.continuousSpin
                  ),
                },
              },
            };
            armatureRef.current = settledArm;
            onUpdateArmature(settledArm);
          }
          handInertiaRef.current = null;
          handInertiaRafRef.current = null;
          handInertiaPrevMsRef.current = null;
          return;
        }

        const deltaApply = next.offsetDeg - current.appliedOffsetDeg;
        if (handRt && Math.abs(deltaApply) > 1e-4) {
          const kickedArm: ArmatureState = {
            ...curArm,
            joints: {
              ...curArm.joints,
              [handId]: {
                ...handRt,
                localAngle: applyJointAngleConstraint(
                  handRt.localAngle + deltaApply,
                  curArm.continuousSpin
                ),
              },
            },
          };
          armatureRef.current = kickedArm;
          onUpdateArmature(kickedArm);
        }
        handInertiaRef.current = {
          ...next,
          appliedOffsetDeg: next.offsetDeg,
        };
        handInertiaRafRef.current = window.requestAnimationFrame(step);
      };

      handInertiaRafRef.current = window.requestAnimationFrame(step);
    },
    [cancelHandInertia, onUpdateArmature]
  );

  const isFaceplateSpotlightEngaged =
    dragState?.type === 'faceplate_look';

  useEffect(() => {
    if (spotlightPhaseFrameRef.current !== null) {
      window.cancelAnimationFrame(spotlightPhaseFrameRef.current);
      spotlightPhaseFrameRef.current = null;
    }

    const current = spotlightPhaseRef.current;
    const alreadySettled = isFaceplateSpotlightEngaged
      ? current.absorbProgress >= 1 && current.shootProgress >= 1
      : current.absorbProgress <= 0 && current.shootProgress <= 0;
    if (alreadySettled) return;

    let lastTs = performance.now();
    const tick = (now: number) => {
      const dtMs = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      const next = stepSpotlightTransition(
        spotlightPhaseRef.current,
        isFaceplateSpotlightEngaged,
        dtMs
      );
      spotlightPhaseRef.current = next;
      setSpotlightPhaseState(next);

      const settled = isFaceplateSpotlightEngaged
        ? next.absorbProgress >= 1 && next.shootProgress >= 1
        : next.absorbProgress <= 0 && next.shootProgress <= 0;
      if (!settled) {
        spotlightPhaseFrameRef.current = window.requestAnimationFrame(tick);
      } else {
        spotlightPhaseFrameRef.current = null;
      }
    };

    spotlightPhaseFrameRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (spotlightPhaseFrameRef.current !== null) {
        window.cancelAnimationFrame(spotlightPhaseFrameRef.current);
        spotlightPhaseFrameRef.current = null;
      }
    };
  }, [isFaceplateSpotlightEngaged]);

  const markCursorMoving = useCallback(() => {
    setIsCursorStopped(false);
    if (cursorStopTimerRef.current !== null) {
      window.clearTimeout(cursorStopTimerRef.current);
    }
    cursorStopTimerRef.current = window.setTimeout(() => {
      cursorStopTimerRef.current = null;
      setIsCursorStopped(true);
    }, CURSOR_STOP_DELAY_MS);
  }, []);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextSize = { width: Math.round(rect.width), height: Math.round(rect.height) };
        setViewportSize(nextSize);
        onViewportResize(nextSize);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onViewportResize]);

  const canons = useMemo(() => computeProportionalCanons(), []);
  const originOffset = useMemo(() => ({ x: PAPER_WIDTH / 2, y: PAPER_HEIGHT / 2 }), []);
  const figureBounds = useMemo(() => getFigureBounds(computedJoints), [computedJoints]);

  useEffect(() => {
    if (isPoseTransitioning) return;
    const curDrag = dragRef.current;
    if (
      curDrag &&
      ((curDrag.type === 'fk_rotate' &&
        (curDrag.targetJointId === 'footR' || curDrag.targetJointId === 'footL')) ||
        (curDrag.type === 'ik' &&
          (curDrag.jointId === 'toeR' || curDrag.jointId === 'toeL')))
    ) {
      return;
    }
    const cur = armatureRef.current;
    const bypassLimits = !rigSystems.softLimits;
    const next = applyUngroundedFootOrientation(cur, originOffset, {
      sides: ['R', 'L'],
      snapbackEnabled,
      shiftHeld: shiftPressed,
      groundY: rigSystems.floorSnap
        ? rigSystems.pressurePlateY ?? rigSystems.groundY
        : undefined,
      constrainLimits: bypassLimits ? false : rigSystems.softLimits,
    });
    if (next !== cur) {
      armatureRef.current = next;
      onUpdateArmature(next);
    }
  }, [
    isPoseTransitioning,
    onUpdateArmature,
    originOffset,
    rigSystems.floorSnap,
    rigSystems.groundY,
    rigSystems.pressurePlateY,
    rigSystems.softLimits,
    shiftPressed,
    snapbackEnabled,
  ]);

  const fireFingerGunShot = useCallback(
    (side: 'R' | 'L', shotArmature: ArmatureState) => {
      const { nextState, didConsume } = consumeInkBullet(inkBulletsRef.current);
      inkBulletsRef.current = nextState;
      onInkBulletsChange?.(nextState);

      const comp = computeArmature(shotArmature, originOffset);
      const fingerId: 'fingerR' | 'fingerL' = side === 'R' ? 'fingerR' : 'fingerL';
      const fingerTipId: 'fingerTipR' | 'fingerTipL' =
        side === 'R' ? 'fingerTipR' : 'fingerTipL';
      const fingerPos = comp[fingerId];
      const muzzlePos = comp[fingerTipId];
      const rawDx = muzzlePos.x - fingerPos.x;
      const rawDy = muzzlePos.y - fingerPos.y;
      const rawLen = Math.hypot(rawDx, rawDy);
      const aimDir =
        rawLen > 1e-4
          ? { x: rawDx / rawLen, y: rawDy / rawLen }
          : { x: side === 'R' ? -1 : 1, y: 0 };

      const activeZoom = Math.max(0.15, zoomRef.current);
      const screenWorldBounds = {
        left: -panRef.current.x / activeZoom,
        right: (viewportSize.width - panRef.current.x) / activeZoom,
        top: -panRef.current.y / activeZoom,
        bottom: (viewportSize.height - panRef.current.y) / activeZoom,
      };
      const anchor = computeGoldenScreenAnchor({
        fingerTipWorld: { x: muzzlePos.x, y: muzzlePos.y },
        aimDir,
        screenWorldBounds,
      });

      const nowMs = performance.now();
      const shotId = `shot-${side}-${Math.round(nowMs)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      const particles = didConsume
        ? createGunSmokeCloud({
            shotId,
            muzzle: { x: muzzlePos.x, y: muzzlePos.y },
            aimDir,
            seedOffset: (Math.round(nowMs) % 97) + 1,
          })
        : [];

      triggerHandInertiaImpulse(
        side,
        didConsume ? (side === 'R' ? 3.4 : -3.4) : side === 'R' ? 1.15 : -1.15
      );

      const nextShot: FingerGunShotEffect = {
        id: shotId,
        side,
        createdAtMs: nowMs,
        muzzle: { x: muzzlePos.x, y: muzzlePos.y },
        aimDir,
        dryFire: !didConsume,
        goldenTarget: anchor.goldenTarget,
        nearestBoundary: anchor.nearestBoundary,
        boundaryKind: anchor.boundaryKind,
        particles,
      };
      const updatedShots = [...gunShotEffectsRef.current.slice(-4), nextShot];
      gunShotEffectsRef.current = updatedShots;
      setGunShotEffects(updatedShots);

      if (gunSmokeRafRef.current !== null) return;
      gunSmokePrevMsRef.current = nowMs;

      const stepSmoke = (now: number) => {
        const prevMs = gunSmokePrevMsRef.current ?? now;
        gunSmokePrevMsRef.current = now;
        const dtSec = Math.max(0.004, Math.min(0.05, (now - prevMs) / 1000));
        const activeShots = gunShotEffectsRef.current
          .filter((shot) => now - shot.createdAtMs < GUN_SMOKE_DURATION_MS)
          .map((shot) =>
            shot.particles.length > 0
              ? { ...shot, particles: stepGunSmokeCloud(shot.particles, dtSec) }
              : shot
          );
        gunShotEffectsRef.current = activeShots;
        setGunShotEffects(activeShots);
        if (activeShots.length > 0) {
          gunSmokeRafRef.current = window.requestAnimationFrame(stepSmoke);
        } else {
          gunSmokeRafRef.current = null;
          gunSmokePrevMsRef.current = null;
        }
      };

      gunSmokeRafRef.current = window.requestAnimationFrame(stepSmoke);
    },
    [
      onInkBulletsChange,
      originOffset,
      triggerHandInertiaImpulse,
      viewportSize.height,
      viewportSize.width,
    ]
  );

  const endlessBounds = useMemo(() => {
    const overscan = Math.max(480, 420 / Math.max(0.15, zoom));
    const minX = -pan.x / zoom - overscan;
    const minY = -pan.y / zoom - overscan;
    const width = viewportSize.width / zoom + overscan * 2;
    const height = viewportSize.height / zoom + overscan * 2;
    return {
      minX,
      minY,
      width,
      height,
      maxX: minX + width,
      maxY: minY + height,
    };
  }, [pan.x, pan.y, zoom, viewportSize.width, viewportSize.height]);

  const subpyxlZoomOpacity = zoom < 0.25 ? 0.22 : zoom < 0.5 ? 0.55 : 1.0;

  const clientToRigWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: originOffset.x, y: originOffset.y };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - panRef.current.x) / zoomRef.current,
        y: (sy - panRef.current.y) / zoomRef.current,
      };
    },
    [originOffset.x, originOffset.y]
  );

  const clientToScreenLocal = useCallback((clientX: number, clientY: number): Point2D => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
      const delta = Math.max(-120, Math.min(120, e.deltaY * unit));
      if (!delta) return;
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.008 : 0.0025));
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const bypassResistance = e.metaKey && e.shiftKey;
      const minZoom = bypassResistance
        ? 0.1
        : Math.min(
            0.1,
            computeSymmetricalFitZoom(viewportSize.width, viewportSize.height)
          );
      const centerX = e.ctrlKey ? e.clientX - rect.left : viewportSize.width / 2;
      const centerY = e.ctrlKey ? e.clientY - rect.top : viewportSize.height / 2;
      const worldX = (centerX - curPan.x) / curZoom;
      const worldY = (centerY - curPan.y) / curZoom;
      const desiredZoom = Math.max(minZoom, Math.min(MAX_ZOOM, curZoom * factor));
      let nextZoom = desiredZoom;
      if (!bypassResistance && desiredZoom > curZoom) {
        const fitZoom = Math.max(
          minZoom,
          Math.min(
            (viewportSize.width / 2) /
              Math.max(Math.abs(figureBounds.minX - worldX), Math.abs(figureBounds.maxX - worldX)),
            (viewportSize.height / 2) /
              Math.max(Math.abs(figureBounds.minY - worldY), Math.abs(figureBounds.maxY - worldY))
          )
        );
        if (desiredZoom > fitZoom) {
          nextZoom =
            curZoom < fitZoom
              ? fitZoom + (desiredZoom - fitZoom) * 0.18
              : curZoom + (desiredZoom - curZoom) * 0.18;
        }
      }
      nextZoom = Math.max(minZoom, Math.min(MAX_ZOOM, nextZoom));
      const nextPan = {
        x: centerX - worldX * nextZoom,
        y: centerY - worldY * nextZoom,
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      enqueueUpdate({ zoom: nextZoom, pan: nextPan });
    },
    [enqueueUpdate, figureBounds, viewportSize.height, viewportSize.width]
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, [handleWheel]);

  const safeSetPointerCapture = useCallback((pointerId: number) => {
    activePointer.current = pointerId;
    try {
      svgRef.current?.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic/stale pointer IDs
    }
  }, []);

  const resetSimPipeline = useCallback((initialArmature: ArmatureState) => {
    const pipe = simPipelineRef.current;
    if (pipe.idleFlushTimer !== null) {
      window.clearTimeout(pipe.idleFlushTimer);
      pipe.idleFlushTimer = null;
    }
    pipe.simFrameCount = 0;
    pipe.projectedFrameCount = 0;
    pipe.lastProjectedOffset = 0;
    pipe.windowFrames = [];
    pipe.lastProjectedArmature = initialArmature;
    pipe.lastSimArmature = initialArmature;
    pipe.lastMoveTs = performance.now();
    pipe.lastPointerWorld = null;
    pipe.lastSpeedPxPerSec = 0;
    setDragProjectionTelemetry({ simFrame: 0, projectedFrame: 0, sourceOffset: 0 });
  }, []);

  const flushTrailingSimWindow = useCallback(() => {
    const pipe = simPipelineRef.current;
    if (pipe.idleFlushTimer !== null) {
      window.clearTimeout(pipe.idleFlushTimer);
      pipe.idleFlushTimer = null;
    }
    if (pipe.windowFrames.length === 0) return;
    const windowCopy = pipe.windowFrames.map((f, idx) =>
      idx === pipe.windowFrames.length - 1 ? { ...f, isFinalFrame: true } : f
    );
    pipe.windowFrames = [];
    const selection = selectStrongestPoseFromWindow(windowCopy, pipe.lastProjectedArmature);
    pipe.projectedFrameCount += 1;
    pipe.lastProjectedOffset = selection.sourceOffset;
    pipe.lastProjectedArmature = selection.frame.armature;
    setDragProjectionTelemetry({
      simFrame: pipe.simFrameCount,
      projectedFrame: pipe.projectedFrameCount,
      sourceOffset: pipe.lastProjectedOffset,
    });
    enqueueUpdate({ armature: selection.frame.armature });
  }, [enqueueUpdate]);

  const projectSimulatedPose = useCallback(
    (
      nextArmature: ArmatureState,
      pointerWorld: Point2D | null,
      options?: { bypassProjectionWindow?: boolean; extraFrames?: ArmatureState[] }
    ) => {
      const pipe = simPipelineRef.current;
      const now = performance.now();
      const dtMs = Math.max(4, now - (pipe.lastMoveTs || now - SIM_FRAME_MS));
      const cursorDeltaPx =
        pointerWorld && pipe.lastPointerWorld
          ? Math.hypot(pointerWorld.x - pipe.lastPointerWorld.x, pointerWorld.y - pipe.lastPointerWorld.y)
          : 6.5;
      const pace = computeCursorPaceSimFrames(cursorDeltaPx, dtMs, { minMoveThresholdPx: 0 });
      pipe.lastMoveTs = now;
      if (pointerWorld) {
        pipe.lastPointerWorld = pointerWorld;
      }
      if (pace.speedPxPerSec > 0) {
        pipe.lastSpeedPxPerSec = pipe.lastSpeedPxPerSec * 0.45 + pace.speedPxPerSec * 0.55;
      }

      const prevSim = pipe.lastSimArmature ?? nextArmature;
      const sequence: ArmatureState[] = options?.extraFrames?.length
        ? options.extraFrames
        : [];
      if (sequence.length === 0) {
        const subSteps = Math.max(1, Math.min(5, Math.round(pace.simFrames)));
        for (let s = 1; s <= subSteps; s++) {
          const t = s / subSteps;
          sequence.push(
            s === subSteps ? nextArmature : interpolateArmatures(prevSim, nextArmature, t, 'linear')
          );
        }
      }
      pipe.lastSimArmature = nextArmature;

      if (options?.bypassProjectionWindow) {
        pipe.simFrameCount += sequence.length;
        pipe.projectedFrameCount += 1;
        pipe.lastProjectedArmature = nextArmature;
        setDragProjectionTelemetry({
          simFrame: pipe.simFrameCount,
          projectedFrame: pipe.projectedFrameCount,
          sourceOffset: 0,
        });
        enqueueUpdate({ armature: nextArmature });
        return;
      }

      for (const arm of sequence) {
        const comp = computeArmature(arm, originOffset);
        const energy = computePoseEnergy(arm, comp, pipe.lastSpeedPxPerSec).normalized;
        pipe.windowFrames.push({
          simFrameIndex: pipe.simFrameCount,
          armature: arm,
          energy,
        });
        pipe.simFrameCount += 1;
        if (pipe.windowFrames.length >= SIM_FRAMES_PER_PROJECTED) {
          const bucket = pipe.windowFrames.splice(0, SIM_FRAMES_PER_PROJECTED);
          const selection = selectStrongestPoseFromWindow(bucket, pipe.lastProjectedArmature);
          pipe.projectedFrameCount += 1;
          pipe.lastProjectedOffset = selection.sourceOffset;
          pipe.lastProjectedArmature = selection.frame.armature;
          enqueueUpdate({ armature: selection.frame.armature });
        }
      }

      setDragProjectionTelemetry({
        simFrame: pipe.simFrameCount,
        projectedFrame: pipe.projectedFrameCount,
        sourceOffset: pipe.lastProjectedOffset,
      });

      if (pipe.idleFlushTimer !== null) {
        window.clearTimeout(pipe.idleFlushTimer);
      }
      pipe.idleFlushTimer = window.setTimeout(
        flushTrailingSimWindow,
        Math.round(PROJECT_FRAME_MS)
      );
    },
    [enqueueUpdate, flushTrailingSimWindow, originOffset]
  );

  const setActiveDrag = useCallback(
    (next: ActiveDragState | null) => {
      limbPickup.current = {};
      if (next?.type === 'ik' || next?.type === 'finger_laser') {
        const baseline = armatureRef.current;
        const joints = computeArmature(baseline, originOffset);
        limbPickup.current.bends = captureLimbBends(joints);
        if (next.type === 'ik') {
          next = { ...next, startArmature: baseline };
          if (rigSystems.floorSnap && /^(foot|toe)[RL]$/.test(next.jointId)) {
            const side = next.jointId.endsWith('L') ? 'R' : 'L';
            limbPickup.current.stance = getGroundContactPin(joints[`foot${side}`], joints[`toe${side}`],
              rigSystems.pressurePlateY ?? rigSystems.groundY, side);
          }
        }
      }
      dragRef.current = next;
      setDragState(next);
      if (next && next.type !== 'pan') {
        const jointId: JointId = 'jointId' in next ? next.jointId as JointId
          : next.type === 'fk_rotate' ? next.targetJointId : next.type === 'leg_fk' ? `femur${next.side}`
          : next.type === 'faceplate_look' ? 'lip' : next.type === 'waist_balance' || next.type === 'hip_toggle' ? 'pelvis'
          : next.type === 'torso_balance' ? 'thorax' : next.type === 'finger_laser' ? next.tipId : 'pelvis';
        if (next.type !== 'pressure_plate') runtimeCallbacks.current.onGestureStart?.(jointId, next.type === 'fk_rotate' || next.type === 'leg_fk' ? 'fk' : 'ik');
        onCancelPoseTransition?.();
        resetSimPipeline(armatureRef.current);
        dragSessionRef.current = {
          startArmature: structuredClone(armatureRef.current),
          endArmature: structuredClone(armatureRef.current),
          activeView: 'end',
          shiftCount: 0,
        };
      } else if (!next) {
        if (simPipelineRef.current.idleFlushTimer !== null) {
          window.clearTimeout(simPipelineRef.current.idleFlushTimer);
          simPipelineRef.current.idleFlushTimer = null;
        }
        dragSessionRef.current = null;
      }
    },
    [onCancelPoseTransition, resetSimPipeline, originOffset, rigSystems.floorSnap, rigSystems.groundY, rigSystems.pressurePlateY]
  );

  const beginPanDrag = useCallback(
    (e: React.PointerEvent) => {
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      });
    },
    [safeSetPointerCapture, setActiveDrag]
  );

  const startCumulativeFKRotate = useCallback(
    (e: React.PointerEvent, targetJointId: JointId) => {
      if (targetJointId === 'handR' || targetJointId === 'handL') {
        cancelHandInertia();
      }
      const curArmature = armatureRef.current;
      const runtime = curArmature.joints[targetJointId];
      const spec = JOINT_SPEC_MAP[targetJointId];
      if (!runtime || spec?.locked || runtime.mode === 'PIN' || runtime.physicsMode === 'rigid') {
        return;
      }
      const world = clientToRigWorld(e.clientX, e.clientY);
      const pivot = computedJointsRef.current[targetJointId];
      const dist = Math.hypot(world.x - pivot.x, world.y - pivot.y);
      const lastCursorDeg =
        dist * zoomRef.current >= 6 ? (Math.atan2(world.y - pivot.y, world.x - pivot.x) * 180) / Math.PI : null;
      const rawAngle = targetJointId === 'pelvis' ? curArmature.rootRotation : runtime.localAngle;
      let fingerGunHammerEligible = false;
      let fingerGunNotchIndex = -1;
      if (
        fingerGunsModeRef.current &&
        (targetJointId === 'thumbR' || targetJointId === 'thumbL')
      ) {
        const side: 'R' | 'L' = targetJointId === 'thumbR' ? 'R' : 'L';
        const fingerId: 'fingerR' | 'fingerL' = side === 'R' ? 'fingerR' : 'fingerL';
        const fingerDeg = curArmature.joints[fingerId]?.localAngle ?? 0;
        fingerGunHammerEligible = isThumbEligibleForFingerGunHammer(
          side,
          runtime.localAngle,
          fingerDeg,
          22
        );
        if (fingerGunHammerEligible) {
          fingerGunNotchIndex = computeRevolverHammerAngle({
            side,
            rawThumbLocalDeg: runtime.localAngle,
            fingerLocalDeg: fingerDeg,
            continuousSpin: curArmature.continuousSpin,
          }).notchIndex;
        }
      }
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'fk_rotate',
        targetJointId,
        pivotX: pivot.x,
        pivotY: pivot.y,
        lastCursorDeg,
        rawAngle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        didMoveDuringDrag: false,
        fingerGunHammerEligible,
        fingerGunNotchIndex,
        lastHandDeltaDeg: 0,
      });
    },
    [cancelHandInertia, clientToRigWorld, safeSetPointerCapture, setActiveDrag]
  );

  const startThumbRotation = useCallback(
    (e: React.PointerEvent, targetJointId: 'thumbR' | 'thumbL') => {
      startCumulativeFKRotate(e, targetJointId);
    },
    [startCumulativeFKRotate]
  );

  const startLegDrag = useCallback(
    (
      e: React.PointerEvent,
      targetJointId: 'femurR' | 'femurL',
      sourceRole: LegDragSourceRole
    ) => {
      const curArmature = armatureRef.current;
      const runtime = curArmature.joints[targetJointId];
      if (!runtime || runtime.mode === 'PIN' || runtime.physicsMode === 'rigid') {
        return;
      }
      const world = clientToRigWorld(e.clientX, e.clientY);
      const pivot = computedJointsRef.current[targetJointId];
      const dist = Math.hypot(world.x - pivot.x, world.y - pivot.y);
      const lastCursorDeg =
        dist >= 4 ? (Math.atan2(world.y - pivot.y, world.x - pivot.x) * 180) / Math.PI : null;
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'leg_fk',
        side: targetJointId === 'femurR' ? 'R' : 'L',
        sourceRole,
        startArmature: curArmature,
        pivotX: pivot.x,
        pivotY: pivot.y,
        lastCursorDeg,
        rawFemurAngle: runtime.localAngle,
      });
    },
    [clientToRigWorld, safeSetPointerCapture, setActiveDrag]
  );

  const stepFaceplateEaseFrame = useCallback(() => {
    faceplateEaseFrameRef.current = null;
    const active = dragRef.current;
    if (!active || active.type !== 'faceplate_look' || active.pinnedBoundaryWorld !== null) {
      faceplateEaseLastMsRef.current = null;
      return;
    }
    const now = performance.now();
    const dtMs = Math.min(50, Math.max(4, now - (faceplateEaseLastMsRef.current ?? now - 16.67)));
    faceplateEaseLastMsRef.current = now;
    const dx = active.targetCursorWorld.x - active.easedCursorWorld.x;
    const dy = active.targetCursorWorld.y - active.easedCursorWorld.y;
    const rem = Math.hypot(dx, dy);
    if (rem <= 0.4) {
      faceplateEaseLastMsRef.current = null;
      if (rem > 1e-3) {
        const finalCursor = active.targetCursorWorld;
        dragRef.current = { ...active, easedCursorWorld: finalCursor };
        setActivePlusWorld(finalCursor);
        const target = easeFaceplateSeeingCursor(
          active.startFaceplate,
          { x: finalCursor.x + active.offsetX, y: finalCursor.y + active.offsetY },
          active.maxSeeingRangePx
        );
        onFaceplateDragMove?.({
          pointer: finalCursor,
          target,
          isPinned: false,
          pinnedBoundaryWorld: null,
          secondaryCursorWorld: null,
        });
      }
      return;
    }

    const alpha = 1 - Math.exp(-dtMs / 42);
    const nextRawCursor = {
      x: active.easedCursorWorld.x + dx * alpha,
      y: active.easedCursorWorld.y + dy * alpha,
    };
    const nextCursor = easeFaceplateSeeingCursor(
      active.startFaceplate,
      nextRawCursor,
      active.maxSeeingRangePx
    );
    const boundedDist = Math.hypot(
      nextCursor.x - active.startFaceplate.x,
      nextCursor.y - active.startFaceplate.y
    );
    const halfRange = active.maxSeeingRangePx * 0.5;
    const clampedCursor =
      boundedDist > halfRange && boundedDist > 1e-6
        ? {
            x:
              active.startFaceplate.x +
              ((nextCursor.x - active.startFaceplate.x) * halfRange) / boundedDist,
            y:
              active.startFaceplate.y +
              ((nextCursor.y - active.startFaceplate.y) * halfRange) / boundedDist,
          }
        : nextCursor;

    const target = easeFaceplateSeeingCursor(
      active.startFaceplate,
      { x: clampedCursor.x + active.offsetX, y: clampedCursor.y + active.offsetY },
      active.maxSeeingRangePx
    );
    const nextArmature = solveFaceplateLookIK(
      active.startArmature,
      target.x,
      target.y,
      originOffset,
      active.collarHold,
      {
        groundY: rigSystems.pressurePlateY ?? rigSystems.groundY,
        pullTarget: active.targetCursorWorld ?? { x: clampedCursor.x + active.offsetX, y: clampedCursor.y + active.offsetY },
      }
    );
    dragRef.current = {
      ...active,
      easedCursorWorld: clampedCursor,
      collarHold: {
        braceR: nextArmature.joints.braceR.localAngle,
        braceL: nextArmature.joints.braceL.localAngle,
        clavOuterR: nextArmature.joints.clavOuterR.localAngle,
        clavOuterL: nextArmature.joints.clavOuterL.localAngle,
      },
    };
    armatureRef.current = nextArmature;
    setActivePlusWorld(clampedCursor);
    onFaceplateDragMove?.({
      pointer: clampedCursor,
      target,
      isPinned: false,
      pinnedBoundaryWorld: null,
      secondaryCursorWorld: null,
    });
    if (onPlanquetteDragMove) {
      const nextComp = computeArmature(nextArmature, originOffset);
      onPlanquetteDragMove({
        source: 'faceplate',
        effectorJointId: 'lip',
        effectorWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
        headWorld: { x: nextComp.head.x, y: nextComp.head.y },
        lipWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
        pointerWorld: clampedCursor,
        pointerScreen: active.lastScreen,
        isPinned: false,
        pinnedBoundaryWorld: null,
        secondaryCursorWorld: null,
      });
    }
    enqueueUpdate({ armature: nextArmature });
    faceplateEaseFrameRef.current = window.requestAnimationFrame(stepFaceplateEaseFrame);
  }, [enqueueUpdate, onFaceplateDragMove, onPlanquetteDragMove, originOffset, rigSystems.groundY, rigSystems.pressurePlateY]);

  const beginFaceplateLookDrag = useCallback(
    (e: React.PointerEvent<SVGElement>) => {
      e.stopPropagation();
      shiftPressedRef.current = e.shiftKey;
      activePencilStrokeIdRef.current = null;
      setLoadedHoverBrushVisual(null);
      onSelectJoint('lip');
      const curArmature = armatureRef.current;
      const runtime = curArmature.joints.lip;
      if (!runtime || runtime.mode === 'PIN' || runtime.physicsMode === 'rigid') return;

      const world = clientToRigWorld(e.clientX, e.clientY);
      const screen = clientToScreenLocal(e.clientX, e.clientY);
      const faceplate = computedJointsRef.current.lip;
      const maxSeeingRangePx = computeFaceplateSeeingRangeMaxPx(
        { x: faceplate.x, y: faceplate.y },
        originOffset,
        canons.vitruvianCircleRadius
      );
      const gate = computeVitruvianCircleBoundaryPin(
        originOffset,
        canons.vitruvianCircleRadius,
        world,
        null
      );
      const easedCursor = gate.isPinned
        ? gate.pinnedPoint!
        : e.shiftKey
        ? world
        : easeFaceplateSeeingCursor(
            { x: faceplate.x, y: faceplate.y },
            world,
            maxSeeingRangePx
          );
      const startArmature = setJointMode(curArmature, 'lip', 'IK');
      armatureRef.current = startArmature;
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'faceplate_look',
        startArmature,
        startFaceplate: { x: faceplate.x, y: faceplate.y },
        suppressShot: faceplateReachActive || confirmationActive,
        maxSeeingRangePx,
        easedCursorWorld: easedCursor,
        targetCursorWorld: easedCursor,
        lastScreen: screen,
        offsetX: faceplate.x - world.x,
        offsetY: faceplate.y - world.y,
        pinnedBoundaryWorld: gate.pinnedPoint,
        secondaryCursorWorld: gate.secondaryCursor,
      });
      setActivePlusWorld(gate.isPinned ? gate.secondaryCursor : easedCursor);
      onFaceplateDragChange?.(true);
      onFaceplateDragMove?.({
        pointer: easedCursor,
        target: faceplate,
        isPinned: gate.isPinned,
        pinnedBoundaryWorld: gate.pinnedPoint,
        secondaryCursorWorld: gate.secondaryCursor,
      });
      onPlanquetteDragChange?.({ isDragging: true, source: 'faceplate' });
      const headJoint = computedJointsRef.current.head;
      onPlanquetteDragMove?.({
        source: 'faceplate',
        effectorJointId: 'lip',
        effectorWorld: { x: faceplate.x, y: faceplate.y },
        headWorld: { x: headJoint.x, y: headJoint.y },
        lipWorld: { x: faceplate.x, y: faceplate.y },
        pointerWorld: gate.secondaryCursor ?? easedCursor,
        pointerScreen: screen,
        isPinned: gate.isPinned,
        pinnedBoundaryWorld: gate.pinnedPoint,
        secondaryCursorWorld: gate.secondaryCursor,
      });
      enqueueUpdate({ armature: startArmature });
    },
    [
      canons.vitruvianCircleRadius,
      clientToRigWorld,
      clientToScreenLocal,
      enqueueUpdate,
      onFaceplateDragChange,
      onFaceplateDragMove,
      onPlanquetteDragChange,
      onPlanquetteDragMove,
      onSelectJoint,
      originOffset,
      safeSetPointerCapture,
      setActiveDrag,
    ]
  );

  const beginNeckCollarMagnetDrag = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      e.stopPropagation();
      shiftPressedRef.current = e.shiftKey;
      onSelectJoint('neck');
      const world = clientToRigWorld(e.clientX, e.clientY);
      const separation = armatureRef.current.neckCollarSeparation ?? { x: 0, y: 0 };
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'neck_collar_magnet',
        startPointer: world,
        startSeparation: separation,
      });
    },
    [clientToRigWorld, onSelectJoint, safeSetPointerCapture, setActiveDrag]
  );

  const resetNeckCollarMagnet = useCallback(() => {
    const reset = setNeckCollarSeparation(armatureRef.current, { x: 0, y: 0 });
    armatureRef.current = reset;
    onUpdateArmature(reset);
    onCommitPoseHistory();
  }, [onCommitPoseHistory, onUpdateArmature]);

  const beginShoulderSwivelMagnetDrag = useCallback(
    (e: React.PointerEvent<SVGElement>) => {
      e.stopPropagation();
      shiftPressedRef.current = e.shiftKey;
      onSelectJoint('swivelR');
      const world = clientToRigWorld(e.clientX, e.clientY);
      const separation = armatureRef.current.shoulderSwivelSeparation ?? { x: 0, y: 0 };
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'shoulder_swivel_magnet',
        startPointer: world,
        startSeparation: separation,
      });
    },
    [clientToRigWorld, onSelectJoint, safeSetPointerCapture, setActiveDrag]
  );

  const resetShoulderSwivelMagnet = useCallback(() => {
    const reset = setShoulderSwivelSeparation(armatureRef.current, { x: 0, y: 0 });
    armatureRef.current = reset;
    onUpdateArmature(reset);
    onCommitPoseHistory();
  }, [onCommitPoseHistory, onUpdateArmature]);

  const handlePointerDownStage = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.button !== 1 && e.pointerType !== 'touch') return;
      beginPanDrag(e);
    },
    [beginPanDrag]
  );

  const beginWaistBalanceDrag = useCallback(
    (e: React.PointerEvent) => {
      const curArmature = armatureRef.current;
      const pelvisRt = curArmature.joints.pelvis;
      if (!pelvisRt || pelvisRt.mode === 'PIN' || pelvisRt.physicsMode === 'rigid') return;
      const world = clientToRigWorld(e.clientX, e.clientY);
      const joints = computedJointsRef.current;
      const pelvis = joints.pelvis;
      const groundY = rigSystems.pressurePlateY ?? rigSystems.groundY;
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'waist_balance',
        startPelvis: { x: pelvis.x, y: pelvis.y },
        startRootRotation: curArmature.rootRotation,
        startLumbarAngle: curArmature.joints.lumbar.localAngle,
        startThoraxAngle: curArmature.joints.thorax.localAngle,
        startNeckAngle: curArmature.joints.neck.localAngle,
        footRPin: getGroundContactPin(joints.footR, joints.toeR, groundY, 'R'),
        footLPin: getGroundContactPin(joints.footL, joints.toeL, groundY, 'L'),
        offsetX: pelvis.x - world.x,
        offsetY: pelvis.y - world.y,
      });
    },
    [
      clientToRigWorld,
      rigSystems.groundY,
      rigSystems.pressurePlateY,
      safeSetPointerCapture,
      setActiveDrag,
    ]
  );

  const beginTorsoBalanceDrag = useCallback(
    (e: React.PointerEvent<SVGGElement>, torsoCenter: Point2D) => {
      e.stopPropagation();
      const curArmature = armatureRef.current;
      const lumbarRt = curArmature.joints.lumbar;
      if (!lumbarRt || lumbarRt.mode === 'PIN' || lumbarRt.physicsMode === 'rigid') return;

      onSelectJoint('lumbar');
      if (rigSystems.interactionMode === 'fk' || e.shiftKey) {
        startCumulativeFKRotate(e, 'lumbar');
        return;
      }
      const world = clientToRigWorld(e.clientX, e.clientY);
      const joints = computedJointsRef.current;
      const groundY = rigSystems.pressurePlateY ?? rigSystems.groundY;
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'torso_balance',
        startPelvis: { x: joints.pelvis.x, y: joints.pelvis.y },
        startRootRotation: curArmature.rootRotation,
        startLumbarAngle: curArmature.joints.lumbar.localAngle,
        startThoraxAngle: curArmature.joints.thorax.localAngle,
        startNeckAngle: curArmature.joints.neck.localAngle,
        footRPin: getGroundContactPin(joints.footR, joints.toeR, groundY, 'R'),
        footLPin: getGroundContactPin(joints.footL, joints.toeL, groundY, 'L'),
        offsetX: torsoCenter.x - world.x,
        offsetY: torsoCenter.y - world.y,
      });
    },
    [
      clientToRigWorld,
      onSelectJoint,
      rigSystems.groundY,
      rigSystems.interactionMode,
      rigSystems.pressurePlateY,
      safeSetPointerCapture,
      setActiveDrag,
      startCumulativeFKRotate,
    ]
  );

  const beginPressurePlateDrag = useCallback(
    (e: React.PointerEvent<SVGLineElement>) => {
      if (inputBlocked || e.button !== 0 || activePointer.current !== null) return;
      e.stopPropagation();
      onStartPressurePlate();
      const pressureY = rigSystems.pressurePlateY ?? rigSystems.groundY;
      const world = clientToRigWorld(e.clientX, e.clientY);
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'pressure_plate',
        startArmature: armatureRef.current,
        startGroundY: pressureY,
        startPlateY: rigSystems.pressurePlateY,
        offsetY: pressureY - world.y,
      });
    },
    [clientToRigWorld, inputBlocked, onStartPressurePlate, rigSystems.groundY, rigSystems.pressurePlateY, safeSetPointerCapture, setActiveDrag]
  );

  const handlePointerDownHipToggle = useCallback(
    (e: React.PointerEvent<SVGElement>) => {
      e.stopPropagation();
      if (!e.shiftKey && rigSystems.interactionMode !== 'fk') {
        onSelectJoint('pelvis');
        beginWaistBalanceDrag(e);
        return;
      }
      onSelectJoint('pelvis');
      const curArmature = armatureRef.current;
      if (
        curArmature.joints.hipR.physicsMode === 'rigid' ||
        curArmature.joints.hipL.physicsMode === 'rigid'
      ) {
        return;
      }
      const world = clientToRigWorld(e.clientX, e.clientY);
      const joints = computedJointsRef.current;
      const toggle = solveToggleHinge2Link(
        joints.femurR,
        joints.femurL,
        HIP_BRIDGE_LINK_STAGE_PX * (curArmature.joints.pelvis?.scaleWidth ?? 1),
        curArmature.hipToggleSign ?? 1,
        joints.pelvis
      );
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'hip_toggle',
        offsetX: toggle.pMid.x - world.x,
        offsetY: toggle.pMid.y - world.y,
      });
    },
    [beginWaistBalanceDrag, rigSystems.interactionMode, clientToRigWorld, onSelectJoint, safeSetPointerCapture, setActiveDrag]
  );

  const handlePointerDownArmSwivel = useCallback(
    (e: React.PointerEvent<SVGGElement>, side: 'R' | 'L') => {
      e.stopPropagation();
      const armJointId: JointId = side === 'R' ? 'humerusR' : 'humerusL';
      onSelectJoint(armJointId);
      const curArmature = armatureRef.current;
      if (curArmature.joints[armJointId]?.physicsMode === 'rigid') return;
      safeSetPointerCapture(e.pointerId);
      setActiveDrag({
        type: 'arm_swivel',
        side,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startSwivelDeg:
          side === 'R' ? (curArmature.armSwivelR ?? 0) : (curArmature.armSwivelL ?? 0),
        hasDragged: false,
      });
    },
    [onSelectJoint, safeSetPointerCapture, setActiveDrag]
  );

  const handlePointerDownJoint = useCallback(
    (e: React.PointerEvent<SVGGElement>, jointId: JointId) => {
      const interactionMode =
        rigSystems.interactionMode === 'fk'
          ? 'fk'
          : classifyPoseInteraction(e.shiftKey && !(pencilModeRef.current &&
            (jointId === 'fingerTipR' || jointId === 'fingerTipL')));
      shiftPressedRef.current = e.shiftKey;
      if (jointId === 'lip') {
        beginFaceplateLookDrag(e);
        return;
      }
      e.stopPropagation();
      const isLaserFinger =
        jointId === 'fingerR' ||
        jointId === 'fingerL' ||
        jointId === 'fingerTipR' ||
        jointId === 'fingerTipL';
      onSelectJoint(jointId);
      const curArmature = armatureRef.current;
      const joint = computedJointsRef.current[jointId];
      const spec = JOINT_SPEC_MAP[jointId];
      const world = clientToRigWorld(e.clientX, e.clientY);
      const screen = clientToScreenLocal(e.clientX, e.clientY);

      // Modifier intent is resolved once at drag start. Shift selects FK;
      // ordinary left-drag selects IK, independent of the joint's stored mode.
      if (interactionMode === 'fk') {
        let targetId: JointId = jointId;
        if (spec.isTip || spec.locked) {
          let cur: JointId | null = spec.parentId;
          while (cur && JOINT_SPEC_MAP[cur]?.locked) {
            cur = JOINT_SPEC_MAP[cur].parentId;
          }
          if (cur) targetId = cur;
        }
        const targetRt = curArmature.joints[targetId];
        if (!targetRt || targetRt.mode === 'PIN' || targetRt.physicsMode === 'rigid') return;
        startCumulativeFKRotate(e, targetId);
        return;
      }
      if (curArmature.pinnedTargets?.[jointId]) {
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'pin_drag',
          jointId: jointId as 'thumbR' | 'thumbTipR' | 'thumbL' | 'thumbTipL',
          offsetX: joint.x - world.x,
          offsetY: joint.y - world.y,
        });
        return;
      }

      if (joint.mode === 'ROOT' || jointId === 'pelvis') {
        beginWaistBalanceDrag(e);
        return;
      }

      if (jointId === 'clavOuterR' || jointId === 'clavOuterL') {
        const side: 'R' | 'L' = jointId === 'clavOuterR' ? 'R' : 'L';
        const braceRt = curArmature.joints[side === 'R' ? 'braceR' : 'braceL'];
        if (!braceRt || braceRt.mode === 'PIN' || braceRt.physicsMode === 'rigid') return;
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'collar_toggle',
          side,
          offsetX: joint.x - world.x,
          offsetY: joint.y - world.y,
        });
        return;
      }

      // Grabbing thumb or thumb tip activates painful digit-lock IK (no graceful green '+')
      if (
        jointId === 'thumbTipR' ||
        jointId === 'thumbR' ||
        jointId === 'thumbTipL' ||
        jointId === 'thumbL'
      ) {
        startThumbRotation(e, jointId === 'thumbR' || jointId === 'thumbTipR' ? 'thumbR' : 'thumbL');
        return;
      }

      // Finger or fingertip: inside Vitruvian circle arms SensePointer laser;
      // outside the circle (or direct finger blade grab) rotates the finger via FK.
      if (
        jointId === 'fingerTipR' ||
        jointId === 'fingerR' ||
        jointId === 'fingerTipL' ||
        jointId === 'fingerL'
      ) {
        const isRight = jointId === 'fingerTipR' || jointId === 'fingerR';
        const side: 'R' | 'L' = isRight ? 'R' : 'L';
        const fingerId: 'fingerR' | 'fingerL' = isRight ? 'fingerR' : 'fingerL';
        const tipId: 'fingerTipR' | 'fingerTipL' = isRight ? 'fingerTipR' : 'fingerTipL';
        const handId: JointId = isRight ? 'handR' : 'handL';
        if (curArmature.joints[handId]?.physicsMode === 'rigid') return;
        const gate = computeVitruvianCircleBoundaryPin(
          originOffset,
          canons.vitruvianCircleRadius,
          world,
          null
        );
        const allowPencilTip = pencilModeRef.current && (jointId === 'fingerTipR' || jointId === 'fingerTipL');
        if (jointId === 'fingerR' || jointId === 'fingerL' || (gate.isPinned && !allowPencilTip)) {
          onSelectJoint(fingerId);
          startCumulativeFKRotate(e, fingerId);
          return;
        }
        activePencilStrokeIdRef.current = null;
        const leftHandAtStart = hasLaserLeftHand(joint, world, gate.isPinned);
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'finger_laser',
          side,
          tipId,
          startArmature: curArmature,
          startCursor: world,
          laserDotWorld: world,
          pinnedBoundaryWorld: gate.pinnedPoint,
          secondaryCursorWorld: gate.secondaryCursor,
          laserLeftHand: leftHandAtStart,
        });
        setActivePlusWorld(gate.secondaryCursor ?? null);
        const source = isRight ? 'handR' : 'handL';
        onPlanquetteDragChange?.({ isDragging: true, source });
        onPlanquetteDragMove?.({
          source,
          effectorJointId: tipId,
          effectorWorld: world,
          pointerWorld: gate.secondaryCursor ?? world,
          pointerScreen: screen,
          isPinned: gate.isPinned,
          pinnedBoundaryWorld: gate.pinnedPoint,
          secondaryCursorWorld: gate.secondaryCursor,
        });
        return;
      }

      // Toe tip guides the whole leg + foot via tip IK (identical to fingerTip)
      if (jointId === 'toeR' || jointId === 'toeL') {
        const footId: JointId = jointId === 'toeR' ? 'footR' : 'footL';
        if (curArmature.joints[footId]?.physicsMode === 'rigid') return;
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'ik',
          jointId,
          startArmature: curArmature,
          offsetX: joint.x - world.x,
          offsetY: joint.y - world.y,
        });
        setActivePlusWorld(world);
        return;
      }

      // Foot ankle guides the whole leg (identical to hand wrist)
      if (jointId === 'footR' || jointId === 'footL') {
        if (
          curArmature.joints[jointId]?.mode === 'PIN' ||
          curArmature.joints[jointId]?.physicsMode === 'rigid'
        ) {
          return;
        }
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'ik',
          jointId,
          startArmature: curArmature,
          offsetX: joint.x - world.x,
          offsetY: joint.y - world.y,
        });
        setActivePlusWorld(world);
        return;
      }

      if (jointId === 'femurR' || jointId === 'femurL') {
        startLegDrag(e, jointId, 'hip_pivot');
        return;
      }

      if (joint.mode === 'IK' && joint.spec.ikChain) {
        if (curArmature.joints[jointId].physicsMode === 'rigid') return;
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'ik',
          jointId,
          startArmature: curArmature,
          offsetX: joint.x - world.x,
          offsetY: joint.y - world.y,
        });
        if (jointId === 'handR' || jointId === 'handL') {
          setActivePlusWorld({ x: joint.x, y: joint.y });
          onPlanquetteDragChange?.({ isDragging: true, source: jointId });
          onPlanquetteDragMove?.({
            source: jointId,
            effectorJointId: jointId,
            effectorWorld: { x: joint.x, y: joint.y },
            pointerWorld: world,
            pointerScreen: screen,
          });
        }
        return;
      }

      let targetId: JointId = jointId;
      if (spec.isTip || spec.locked) {
        let cur: JointId | null = spec.parentId;
        while (cur && JOINT_SPEC_MAP[cur]?.locked) {
          cur = JOINT_SPEC_MAP[cur].parentId;
        }
        if (cur) targetId = cur;
      }
      const targetRt = curArmature.joints[targetId];
      if (!targetRt || targetRt.mode === 'PIN' || targetRt.physicsMode === 'rigid') return;
      startCumulativeFKRotate(e, targetId);
    },
    [
      beginFaceplateLookDrag,
      beginWaistBalanceDrag,
      clientToRigWorld,
      clientToScreenLocal,
      onPlanquetteDragChange,
      onPlanquetteDragMove,
      onSelectJoint,
      faceplateReachActive,
      confirmationActive,
      rigSystems.interactionMode,
      safeSetPointerCapture,
      setActiveDrag,
      startCumulativeFKRotate,
      startLegDrag,
    ]
  );

  const handlePointerDownBone = useCallback(
    (e: React.PointerEvent<SVGElement>, jointId: JointId) => {
      shiftPressedRef.current = e.shiftKey;
      if (jointId === 'lip') {
        beginFaceplateLookDrag(e);
        return;
      }
      e.stopPropagation();
      onSelectJoint(jointId);
      const curArmature = armatureRef.current;
      if (rigSystems.interactionMode === 'fk' || e.shiftKey) {
        let targetId: JointId =
          jointId === 'clavOuterR'
            ? 'braceR'
            : jointId === 'clavOuterL'
            ? 'braceL'
            : jointId;
        const boneSpec = JOINT_SPEC_MAP[targetId];
        if (boneSpec?.isTip || boneSpec?.locked) {
          let cur: JointId | null = boneSpec.parentId;
          while (cur && JOINT_SPEC_MAP[cur]?.locked) {
            cur = JOINT_SPEC_MAP[cur].parentId;
          }
          if (cur) targetId = cur;
        }
        const targetRt = curArmature.joints[targetId];
        if (!targetRt || targetRt.mode === 'PIN' || targetRt.physicsMode === 'rigid') return;
        startCumulativeFKRotate(e, targetId);
        return;
      }
      if (jointId === 'pelvis') {
        beginWaistBalanceDrag(e);
        return;
      }
      const world = clientToRigWorld(e.clientX, e.clientY);
      const screen = clientToScreenLocal(e.clientX, e.clientY);

      if (jointId === 'swivelR' || jointId === 'swivelL') {
        const swivelPivot = computedJointsRef.current[jointId];
        if (Math.hypot(world.x - swivelPivot.x, world.y - swivelPivot.y) < 18) {
          beginShoulderSwivelMagnetDrag(e);
          return;
        }
      }

      // Grabbing thumb bone triggers the painful thumb lock system
      if (
        jointId === 'thumbR' ||
        jointId === 'thumbTipR' ||
        jointId === 'thumbL' ||
        jointId === 'thumbTipL'
      ) {
        startThumbRotation(e, jointId === 'thumbR' || jointId === 'thumbTipR' ? 'thumbR' : 'thumbL');
        return;
      }

      // Dragging the palm segment rotates the whole hand (wrist + finger + thumb together).
      // Dragging the wrist green joint dot still runs whole-arm IK.
      if (jointId === 'handR' || jointId === 'handL') {
        startCumulativeFKRotate(e, jointId);
        return;
      }

      // Dragging the finger blade rotates the finger independently (couples thumb past 90°).
      if (jointId === 'fingerR' || jointId === 'fingerL') {
        startCumulativeFKRotate(e, jointId);
        return;
      }

      // Grabbing fingertip activates SensePointer inside the Vitruvian circle, or finger FK outside.
      if (jointId === 'fingerTipR' || jointId === 'fingerTipL') {
        const isRight = jointId === 'fingerTipR';
        const side: 'R' | 'L' = isRight ? 'R' : 'L';
        const fingerId: 'fingerR' | 'fingerL' = isRight ? 'fingerR' : 'fingerL';
        const tipId: 'fingerTipR' | 'fingerTipL' = isRight ? 'fingerTipR' : 'fingerTipL';
        const handId: JointId = isRight ? 'handR' : 'handL';
        if (curArmature.joints[handId]?.physicsMode === 'rigid') return;
        const gate = computeVitruvianCircleBoundaryPin(
          originOffset,
          canons.vitruvianCircleRadius,
          world,
          null
        );
        if (gate.isPinned && !pencilModeRef.current) {
          onSelectJoint(fingerId);
          startCumulativeFKRotate(e, fingerId);
          return;
        }
        activePencilStrokeIdRef.current = null;
        const tipJoint = computedJointsRef.current[tipId];
        const leftHandAtStart = hasLaserLeftHand(tipJoint, world, gate.isPinned);
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'finger_laser',
          side,
          tipId,
          startArmature: curArmature,
          startCursor: world,
          laserDotWorld: world,
          pinnedBoundaryWorld: gate.pinnedPoint,
          secondaryCursorWorld: gate.secondaryCursor,
          laserLeftHand: leftHandAtStart,
        });
        setActivePlusWorld(gate.secondaryCursor ?? null);
        const source = isRight ? 'handR' : 'handL';
        onPlanquetteDragChange?.({ isDragging: true, source });
        onPlanquetteDragMove?.({
          source,
          effectorJointId: tipId,
          effectorWorld: world,
          pointerWorld: gate.secondaryCursor ?? world,
          pointerScreen: screen,
          isPinned: gate.isPinned,
          pinnedBoundaryWorld: gate.pinnedPoint,
          secondaryCursorWorld: gate.secondaryCursor,
        });
        return;
      }

      // Grabbing foot/toe activates whole-leg IK identical to hand/finger
      if (jointId === 'footR' || jointId === 'footL' || jointId === 'toeR' || jointId === 'toeL') {
        const footId: JointId =
          jointId === 'footR' || jointId === 'toeR' ? 'footR' : 'footL';
        if (
          curArmature.joints[footId]?.mode === 'PIN' ||
          curArmature.joints[footId]?.physicsMode === 'rigid'
        ) {
          return;
        }
        const effId: JointId =
          jointId === 'toeR' || jointId === 'toeL' ? jointId : footId;
        const effJoint = computedJointsRef.current[effId];
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'ik',
          jointId: effId,
          startArmature: curArmature,
          offsetX: effJoint.x - world.x,
          offsetY: effJoint.y - world.y,
        });
        setActivePlusWorld(world);
        return;
      }

      if (jointId === 'femurR' || jointId === 'femurL') {
        startLegDrag(e, jointId, 'thigh');
        return;
      }

      const drivenJointId: JointId =
        jointId === 'clavOuterR' ? 'braceR' : jointId === 'clavOuterL' ? 'braceL' : jointId;
      const runtime = curArmature.joints[drivenJointId];
      if (!runtime || runtime.mode === 'PIN' || runtime.physicsMode === 'rigid') return;

      const boneSpec = JOINT_SPEC_MAP[jointId];
      if (curArmature.joints[jointId]?.mode === 'IK' && boneSpec?.ikChain) {
        const joint = computedJointsRef.current[jointId];
        safeSetPointerCapture(e.pointerId);
        setActiveDrag({
          type: 'ik',
          jointId,
          startArmature: curArmature,
          offsetX: joint.x - world.x,
          offsetY: joint.y - world.y,
        });
        return;
      }

      startCumulativeFKRotate(e, drivenJointId);
    },
    [
      beginFaceplateLookDrag,
      beginShoulderSwivelMagnetDrag,
      beginWaistBalanceDrag,
      clientToRigWorld,
      clientToScreenLocal,
      onPlanquetteDragChange,
      onPlanquetteDragMove,
      onSelectJoint,
      faceplateReachActive,
      confirmationActive,
      rigSystems.interactionMode,
      safeSetPointerCapture,
      setActiveDrag,
      startCumulativeFKRotate,
      startLegDrag,
    ]
  );

  const handlePointerMove = useCallback(
    ({
      clientX,
      clientY,
      shiftKey,
    }: {
      clientX: number;
      clientY: number;
      shiftKey?: boolean;
    }) => {
      if (shiftKey !== undefined) {
        if (shiftKey !== shiftPressedRef.current) {
          setShiftPressed(shiftKey);
        }
        shiftPressedRef.current = shiftKey;
      }
      const bypassLimits = !rigSystems.softLimits;
      const world = clientToRigWorld(clientX, clientY);
      const cursorPatch = {
        hasCursor: true,
        cursor: {
          x: world.x - originOffset.x,
          y: world.y - originOffset.y,
        },
      };

      const activeDrag = dragRef.current;
      if (!activeDrag) {
        if (pencilModeRef.current && heldOrb.current && onPencilStrokesChangeRef.current) {
          const gate = computeVitruvianCircleBoundaryPin(
            originOffset,
            canons.vitruvianCircleRadius,
            world,
            null
          );
          heldOrb.current = { ...heldOrb.current, target: world };
          if (gate.isPinned && gate.pinnedPoint && gate.secondaryCursor) {
            if (!shiftKey) writePencilPoint('face', gate.secondaryCursor);
            setLoadedHoverBrushVisual({
              pin: gate.pinnedPoint,
              cursor: gate.secondaryCursor,
            });
          } else {
            activePencilStrokeIdRef.current = null;
            setLoadedHoverBrushVisual((prev) => (prev ? null : prev));
          }
        } else {
          setLoadedHoverBrushVisual((prev) => (prev ? null : prev));
        }
        enqueueUpdate(cursorPatch);
        return;
      }

      if (dragSessionRef.current && dragSessionRef.current.shiftCount > 0) {
        // Active Shift-toggle pose comparison freeze: pointer movement does not alter poses
        enqueueUpdate(cursorPatch);
        return;
      }

      if (activeDrag.type === 'pan') {
        const nextPan = {
          x: activeDrag.startPanX + (clientX - activeDrag.startClientX),
          y: activeDrag.startPanY + (clientY - activeDrag.startClientY),
        };
        panRef.current = nextPan;
        enqueueUpdate({ ...cursorPatch, pan: nextPan });
        return;
      }

      if (activeDrag.type === 'pressure_plate') {
        const solution = solvePressurePlateContact(
          activeDrag.startArmature,
          world.y + activeDrag.offsetY,
          originOffset,
          {
            startGroundY: activeDrag.startGroundY,
            solver: rigSystems.solver,
          }
        );
        onCommitPressurePlate(solution.armature, solution.pressurePlateY === activeDrag.startGroundY
          ? activeDrag.startPlateY : solution.pressurePlateY);
        armatureRef.current = solution.armature;
        if (dragSessionRef.current) {
          dragSessionRef.current.endArmature = solution.armature;
        }
        enqueueUpdate(cursorPatch);
        return;
      }

      const curArmature = armatureRef.current;

      if (activeDrag.type === 'pin_drag') {
        const targetPoint = {
          x: world.x + activeDrag.offsetX,
          y: world.y + activeDrag.offsetY,
        };
        const nextArmature = updatePinnedTargetPosition(
          curArmature,
          activeDrag.jointId,
          targetPoint,
          originOffset,
          {
            solver: rigSystems.solver,
            constrainLimits: rigSystems.softLimits,
          }
        );
        if (dragSessionRef.current) {
          dragSessionRef.current.endArmature = nextArmature;
        }
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'neck_collar_magnet') {
        const nextArmature = setNeckCollarSeparation(
          curArmature,
          {
            x: activeDrag.startSeparation.x + world.x - activeDrag.startPointer.x,
            y: activeDrag.startSeparation.y + world.y - activeDrag.startPointer.y,
          },
          { bypassLimits }
        );
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'shoulder_swivel_magnet') {
        const nextArmature = setShoulderSwivelSeparation(
          curArmature,
          {
            x: activeDrag.startSeparation.x + world.x - activeDrag.startPointer.x,
            y: activeDrag.startSeparation.y + world.y - activeDrag.startPointer.y,
          },
          { bypassLimits }
        );
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'faceplate_look') {
        if (faceplateReachActive) {
          const next = solveSpineCCDIK(activeDrag.startArmature, world.x + activeDrag.offsetX, world.y + activeDrag.offsetY, originOffset);
          armatureRef.current = next;
          enqueueUpdate({ ...cursorPatch, armature: next });
          return;
        }
        const screen = clientToScreenLocal(clientX, clientY);
        const gate = computeVitruvianCircleBoundaryPin(
          originOffset,
          canons.vitruvianCircleRadius,
          world,
          activeDrag.pinnedBoundaryWorld
        );

        if (gate.isPinned && gate.pinnedPoint && gate.secondaryCursor) {
          if (faceplateEaseFrameRef.current !== null) {
            window.cancelAnimationFrame(faceplateEaseFrameRef.current);
            faceplateEaseFrameRef.current = null;
          }
          const pinnedTarget = {
            x: gate.pinnedPoint.x + activeDrag.offsetX,
            y: gate.pinnedPoint.y + activeDrag.offsetY,
          };
          const nextArmature = solveFaceplateLookIK(
            activeDrag.startArmature,
            pinnedTarget.x,
            pinnedTarget.y,
            originOffset,
            activeDrag.collarHold,
            {
              bypassLimits,
              groundY: rigSystems.pressurePlateY ?? rigSystems.groundY,
              pullTarget: gate.secondaryCursor ?? world,
            }
          );
          dragRef.current = {
            ...activeDrag,
            easedCursorWorld: gate.pinnedPoint,
            targetCursorWorld: gate.pinnedPoint,
            lastScreen: screen,
            pinnedBoundaryWorld: gate.pinnedPoint,
            secondaryCursorWorld: gate.secondaryCursor,
            collarHold: {
              braceR: nextArmature.joints.braceR.localAngle,
              braceL: nextArmature.joints.braceL.localAngle,
              clavOuterR: nextArmature.joints.clavOuterR.localAngle,
              clavOuterL: nextArmature.joints.clavOuterL.localAngle,
            },
          };
          armatureRef.current = nextArmature;
          setActivePlusWorld(gate.secondaryCursor);
          if (!shiftKey) writePencilPoint('face', gate.secondaryCursor);
          const nextComp = computeArmature(nextArmature, originOffset);
          const faceplateRadiusPx =
            30 * 0.85 * Math.max(0.5, nextArmature.joints.lip?.scaleWidth ?? 1);
          const faceOuterPoint = computeFaceOuterPoint(
            { x: nextComp.lip.x, y: nextComp.lip.y },
            gate.secondaryCursor,
            faceplateRadiusPx
          );
          onFaceplateDragMove?.({
            pointer: gate.secondaryCursor,
            target: gate.secondaryCursor,
            isPinned: true,
            pinnedBoundaryWorld: gate.pinnedPoint,
            secondaryCursorWorld: gate.secondaryCursor,
            faceOuterPoint,
            spotlightTarget: gate.secondaryCursor,
            shootProgress: spotlightPhaseRef.current.shootProgress,
          });
          onPlanquetteDragMove?.({
            source: 'faceplate',
            effectorJointId: 'lip',
            effectorWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
            headWorld: { x: nextComp.head.x, y: nextComp.head.y },
            lipWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
            pointerWorld: gate.secondaryCursor,
            pointerScreen: screen,
            isPinned: true,
            pinnedBoundaryWorld: gate.pinnedPoint,
            secondaryCursorWorld: gate.secondaryCursor,
            faceOuterPoint,
            spotlightTarget: gate.secondaryCursor,
            shootProgress: spotlightPhaseRef.current.shootProgress,
          });
          enqueueUpdate({ ...cursorPatch, armature: nextArmature });
          return;
        }

        if (bypassLimits) {
          if (faceplateEaseFrameRef.current !== null) {
            window.cancelAnimationFrame(faceplateEaseFrameRef.current);
            faceplateEaseFrameRef.current = null;
          }
          const target = {
            x: world.x + activeDrag.offsetX,
            y: world.y + activeDrag.offsetY,
          };
          const nextArmature = solveFaceplateLookIK(
            activeDrag.startArmature,
            target.x,
            target.y,
            originOffset,
            activeDrag.collarHold,
            {
              bypassLimits: true,
              groundY: rigSystems.pressurePlateY ?? rigSystems.groundY,
              pullTarget: world,
            }
          );
          dragRef.current = {
            ...activeDrag,
            easedCursorWorld: world,
            targetCursorWorld: world,
            lastScreen: screen,
            pinnedBoundaryWorld: null,
            secondaryCursorWorld: null,
            collarHold: {
              braceR: nextArmature.joints.braceR.localAngle,
              braceL: nextArmature.joints.braceL.localAngle,
              clavOuterR: nextArmature.joints.clavOuterR.localAngle,
              clavOuterL: nextArmature.joints.clavOuterL.localAngle,
            },
          };
          armatureRef.current = nextArmature;
          setActivePlusWorld(world);
          onFaceplateDragMove?.({
            pointer: world,
            target,
            isPinned: false,
            pinnedBoundaryWorld: null,
            secondaryCursorWorld: null,
          });
          if (onPlanquetteDragMove) {
            const nextComp = computeArmature(nextArmature, originOffset);
            onPlanquetteDragMove({
              source: 'faceplate',
              effectorJointId: 'lip',
              effectorWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
              headWorld: { x: nextComp.head.x, y: nextComp.head.y },
              lipWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
              pointerWorld: world,
              pointerScreen: screen,
              isPinned: false,
              pinnedBoundaryWorld: null,
              secondaryCursorWorld: null,
            });
          }
          enqueueUpdate({ ...cursorPatch, armature: nextArmature });
          return;
        }
        activePencilStrokeIdRef.current = null;
        const goalCursor = easeFaceplateSeeingCursor(
          activeDrag.startFaceplate,
          world,
          activeDrag.maxSeeingRangePx
        );
        const nowMs = performance.now();
        const easeDtMs = Math.min(50, Math.max(4, nowMs - (faceplateEaseLastMsRef.current ?? nowMs - 16.67)));
        faceplateEaseLastMsRef.current = nowMs;
        const easeAlpha = 1 - Math.exp(-easeDtMs / 42);
        const easedCursor = {
          x: activeDrag.easedCursorWorld.x + (goalCursor.x - activeDrag.easedCursorWorld.x) * easeAlpha,
          y: activeDrag.easedCursorWorld.y + (goalCursor.y - activeDrag.easedCursorWorld.y) * easeAlpha,
        };
        const target = easeFaceplateSeeingCursor(
          activeDrag.startFaceplate,
          {
            x: easedCursor.x + activeDrag.offsetX,
            y: easedCursor.y + activeDrag.offsetY,
          },
          activeDrag.maxSeeingRangePx
        );
        const nextArmature = solveFaceplateLookIK(
          activeDrag.startArmature,
          target.x,
          target.y,
          originOffset,
          activeDrag.collarHold,
          {
            groundY: rigSystems.pressurePlateY ?? rigSystems.groundY,
            pullTarget: world,
          }
        );
        dragRef.current = {
          ...activeDrag,
          easedCursorWorld: easedCursor,
          targetCursorWorld: goalCursor,
          lastScreen: screen,
          pinnedBoundaryWorld: null,
          secondaryCursorWorld: null,
          collarHold: {
            braceR: nextArmature.joints.braceR.localAngle,
            braceL: nextArmature.joints.braceL.localAngle,
            clavOuterR: nextArmature.joints.clavOuterR.localAngle,
            clavOuterL: nextArmature.joints.clavOuterL.localAngle,
          },
        };
        armatureRef.current = nextArmature;
        setActivePlusWorld(easedCursor);
        onFaceplateDragMove?.({
          pointer: easedCursor,
          target,
          isPinned: false,
          pinnedBoundaryWorld: null,
          secondaryCursorWorld: null,
        });
        if (onPlanquetteDragMove) {
          const nextComp = computeArmature(nextArmature, originOffset);
          onPlanquetteDragMove({
            source: 'faceplate',
            effectorJointId: 'lip',
            effectorWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
            headWorld: { x: nextComp.head.x, y: nextComp.head.y },
            lipWorld: { x: nextComp.lip.x, y: nextComp.lip.y },
            pointerWorld: easedCursor,
            pointerScreen: screen,
            isPinned: false,
            pinnedBoundaryWorld: null,
            secondaryCursorWorld: null,
          });
        }
        if (
          Math.hypot(goalCursor.x - easedCursor.x, goalCursor.y - easedCursor.y) > 0.5 &&
          faceplateEaseFrameRef.current === null
        ) {
          faceplateEaseFrameRef.current = window.requestAnimationFrame(stepFaceplateEaseFrame);
        }
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'waist_balance') {
        const targetPelvisX = world.x + activeDrag.offsetX;
        const targetPelvisY = world.y + activeDrag.offsetY;
        const nextArmature = solveWaistBalanceHula(
          curArmature,
          targetPelvisX,
          targetPelvisY,
          activeDrag.footRPin,
          activeDrag.footLPin,
          originOffset,
          {
            baseRootRotation: activeDrag.startRootRotation,
            baseLumbarAngle: activeDrag.startLumbarAngle,
            baseThoraxAngle: activeDrag.startThoraxAngle,
            baseNeckAngle: activeDrag.startNeckAngle,
            startPelvisX: activeDrag.startPelvis.x,
            startPelvisY: activeDrag.startPelvis.y,
            bypassLimits,
          }
        );
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'torso_balance') {
        const targetTorsoX = world.x + activeDrag.offsetX;
        const targetTorsoY = world.y + activeDrag.offsetY;
        const nextArmature = solveTorsoBalance(
          curArmature,
          targetTorsoX,
          targetTorsoY,
          activeDrag.footRPin,
          activeDrag.footLPin,
          originOffset,
          {
            baseRootRotation: activeDrag.startRootRotation,
            baseLumbarAngle: activeDrag.startLumbarAngle,
            baseThoraxAngle: activeDrag.startThoraxAngle,
            baseNeckAngle: activeDrag.startNeckAngle,
            startPelvisX: activeDrag.startPelvis.x,
            startPelvisY: activeDrag.startPelvis.y,
            bypassLimits,
          }
        );
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'hip_toggle') {
        const nextArmature = solveHipToggleFromTarget(
          curArmature,
          world.x + activeDrag.offsetX,
          world.y + activeDrag.offsetY,
          originOffset
        );
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'collar_toggle') {
        const nextArmature = solveCollarToggleFromTarget(
          curArmature,
          activeDrag.side,
          world.x + activeDrag.offsetX,
          world.y + activeDrag.offsetY,
          originOffset
        );
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'arm_swivel') {
        const moveDist = Math.hypot(
          clientX - activeDrag.startClientX,
          clientY - activeDrag.startClientY
        );
        if (!activeDrag.hasDragged && moveDist < 5) {
          enqueueUpdate(cursorPatch);
          return;
        }
        if (!activeDrag.hasDragged) {
          dragRef.current = { ...activeDrag, hasDragged: true };
        }
        const deltaDeg = (clientY - activeDrag.startClientY) * 1.4;
        const rawNext = normalizeAngleDeg(activeDrag.startSwivelDeg + deltaDeg);
        const snappedNext =
          Math.abs(rawNext) < 14
            ? 0
            : Math.abs(Math.abs(rawNext) - 180) < 14
            ? 180
            : rawNext;
        const nextArmature = setArmReverseSwivel(curArmature, activeDrag.side, snappedNext);
        armatureRef.current = nextArmature;
        enqueueUpdate({ ...cursorPatch, armature: nextArmature });
        return;
      }

      if (activeDrag.type === 'finger_laser') {
        const screen = clientToScreenLocal(clientX, clientY);
        const gate = computeVitruvianCircleBoundaryPin(
          originOffset,
          canons.vitruvianCircleRadius,
          world,
          activeDrag.pinnedBoundaryWorld
        );
        const reachTarget = world;
        const liveCursor = world;
        const nextArmature = planquetteReachActive && !gate.isPinned ? solvePlanquetteArmReach(
          activeDrag.startArmature, activeDrag.tipId, reachTarget.x, reachTarget.y, originOffset,
          { solver: rigSystems.solver, constrainLimits: rigSystems.softLimits, softDamp: false }
        ) : solveFingerLaserPointIK(
          activeDrag.startArmature,
          activeDrag.tipId,
          reachTarget.x,
          reachTarget.y,
          originOffset,
          {
            ...limbPickup.current,
                solver: rigSystems.solver,
            constrainLimits: bypassLimits ? false : rigSystems.softLimits,
          }
        );
        const travelPx = Math.hypot(world.x - activeDrag.startCursor.x, world.y - activeDrag.startCursor.y) * zoomRef.current;
        let resolvedArmature = interpolateArmatures(activeDrag.startArmature, nextArmature, Math.min(1, travelPx / 20));
        if (curArmature.pinnedTargets && Object.keys(curArmature.pinnedTargets).length > 0) {
          resolvedArmature = solveChainedPinConstraints(resolvedArmature, originOffset, {
            excludedIds: [activeDrag.tipId],
            ...limbPickup.current,
                solver: rigSystems.solver,
            constrainLimits: bypassLimits ? false : rigSystems.softLimits,
          });
        }
        const resolvedComputed = computeArmature(resolvedArmature, originOffset);
        const tipPos = resolvedComputed[activeDrag.tipId];
        const laserLeftHand = hasLaserLeftHand(tipPos, liveCursor, gate.isPinned);

        if (laserLeftHand && !shiftKey) writePencilPoint(activeDrag.side, liveCursor);
        else activePencilStrokeIdRef.current = null;

        const nextFingerDrag = {
          ...activeDrag,
          laserDotWorld: liveCursor,
          pinnedBoundaryWorld: gate.pinnedPoint,
          secondaryCursorWorld: gate.secondaryCursor,
          laserLeftHand,
        };
        dragRef.current = nextFingerDrag;
        setDragState(nextFingerDrag);
        if (dragSessionRef.current) {
          dragSessionRef.current.endArmature = resolvedArmature;
        }

        armatureRef.current = resolvedArmature;
        setActivePlusWorld(gate.secondaryCursor ?? null);
        const source = activeDrag.side === 'R' ? 'handR' : 'handL';
        onPlanquetteDragMove?.({
          source,
          effectorJointId: activeDrag.tipId,
          effectorWorld: tipPos,
          pointerWorld: liveCursor,
          pointerScreen: screen,
          isPinned: gate.isPinned,
          pinnedBoundaryWorld: gate.pinnedPoint,
          secondaryCursorWorld: gate.secondaryCursor,
        });
        enqueueUpdate({ ...cursorPatch, armature: resolvedArmature });
        return;
      }

      if (activeDrag.type === 'ik') {
        const targetX = world.x + activeDrag.offsetX;
        const targetY = world.y + activeDrag.offsetY;
        const isArmEffector =
          activeDrag.jointId === 'handR' ||
          activeDrag.jointId === 'handL' ||
          activeDrag.jointId === 'fingerTipR' ||
          activeDrag.jointId === 'fingerTipL';
        const isLegEffector =
          activeDrag.jointId === 'footR' ||
          activeDrag.jointId === 'footL' ||
          activeDrag.jointId === 'toeR' ||
          activeDrag.jointId === 'toeL';
        const nextArmature =
          planquetteReachActive && isArmEffector && activeDrag.startArmature
            ? solvePlanquetteArmReach(
                activeDrag.startArmature,
                activeDrag.jointId as 'handR' | 'handL' | 'fingerTipR' | 'fingerTipL',
                targetX,
                targetY,
                originOffset,
                {
                  ...limbPickup.current,
                solver: rigSystems.solver,
                  softDamp: !bypassLimits,
                  constrainLimits: bypassLimits ? false : rigSystems.softLimits,
                }
              )
            : isLegEffector && activeDrag.startArmature
            ? solveCompensatedLegIK(
                activeDrag.startArmature,
                activeDrag.jointId as 'footR' | 'footL' | 'toeR' | 'toeL',
                targetX,
                targetY,
                originOffset,
                {
                  groundY: rigSystems.floorSnap ? rigSystems.pressurePlateY ?? rigSystems.groundY : undefined,
                  ...limbPickup.current,
                solver: rigSystems.solver,
                  softDamp: !bypassLimits,
                  constrainLimits: bypassLimits ? false : rigSystems.softLimits,
                }
              )
            : solveJointIK(curArmature, activeDrag.jointId, targetX, targetY, originOffset, {
                ...limbPickup.current,
                solver: rigSystems.solver,
                softDamp: !bypassLimits,
                constrainLimits: bypassLimits ? false : rigSystems.softLimits,
              });
        let resolvedArmature = nextArmature;
        if (resolvedArmature === nextArmature && curArmature.pinnedTargets && Object.keys(curArmature.pinnedTargets).length > 0) {
          resolvedArmature = solveChainedPinConstraints(nextArmature, originOffset, {
            excludedIds: [activeDrag.jointId],
            ...limbPickup.current,
                solver: rigSystems.solver,
            constrainLimits: bypassLimits ? false : rigSystems.softLimits,
          });
        }
        if (
          activeDrag.jointId === 'footR' ||
          activeDrag.jointId === 'footL' ||
          activeDrag.jointId === 'shinR' ||
          activeDrag.jointId === 'shinL' ||
          activeDrag.jointId === 'femurR' ||
          activeDrag.jointId === 'femurL'
        ) {
          const legSide: 'R' | 'L' = activeDrag.jointId.endsWith('R') ? 'R' : 'L';
          resolvedArmature = applyUngroundedFootOrientation(resolvedArmature, originOffset, {
            sides: [legSide],
            snapbackEnabled: snapbackEnabledRef.current,
            shiftHeld: Boolean(shiftKey ?? shiftPressedRef.current),
            groundY: rigSystems.floorSnap
              ? rigSystems.pressurePlateY ?? rigSystems.groundY
              : undefined,
            constrainLimits: bypassLimits ? false : rigSystems.softLimits,
          });
        }
        if (dragSessionRef.current) {
          dragSessionRef.current.endArmature = resolvedArmature;
        }
        armatureRef.current = resolvedArmature;
        if (isLegEffector) {
          setActivePlusWorld(world);
        }
        if (isArmEffector) {
          const screen = clientToScreenLocal(clientX, clientY);
          const source =
            activeDrag.jointId === 'handR' || activeDrag.jointId === 'fingerTipR'
              ? 'handR'
              : 'handL';
          const nextComp = computeArmature(resolvedArmature, originOffset);
          const eff = nextComp[activeDrag.jointId];
          setActivePlusWorld({ x: eff.x, y: eff.y });
          if (onPlanquetteDragMove) {
            onPlanquetteDragMove({
              source,
              effectorJointId: activeDrag.jointId as
                | 'handR'
                | 'handL'
                | 'fingerTipR'
                | 'fingerTipL',
              effectorWorld: { x: eff.x, y: eff.y },
              pointerWorld: world,
              pointerScreen: screen,
            });
          }
        }
        projectSimulatedPose(resolvedArmature, world);
        enqueueUpdate({ ...cursorPatch });
        return;
      }

      if (activeDrag.type === 'fk_rotate') {
        const { targetJointId, pivotX, pivotY, lastCursorDeg, rawAngle } = activeDrag;
        const distFromPivot = Math.hypot(world.x - pivotX, world.y - pivotY);
        if (distFromPivot * zoomRef.current < 6) {
          if (lastCursorDeg !== null) dragRef.current = { ...activeDrag, lastCursorDeg: null };
          enqueueUpdate(cursorPatch);
          return;
        }
        const currDeg = (Math.atan2(world.y - pivotY, world.x - pivotX) * 180) / Math.PI;
        if (lastCursorDeg === null) {
          dragRef.current = { ...activeDrag, lastCursorDeg: currDeg };
          enqueueUpdate(cursorPatch);
          return;
        }
        const deltaCursor = shortestAngleDelta(lastCursorDeg, currDeg);
        if (Math.abs(deltaCursor) < 1e-4) {
          enqueueUpdate(cursorPatch);
          return;
        }

        const runtime = curArmature.joints[targetJointId];
        const mult = getPhysicsMultiplier(runtime);
        if (mult === 0) {
          enqueueUpdate(cursorPatch);
          return;
        }

        const nextUnclamped = rawAngle + deltaCursor * mult;
        if (!bypassLimits && (targetJointId === 'swivelR' || targetJointId === 'swivelL')) {
          const collarSide: 'R' | 'L' = targetJointId === 'swivelR' ? 'R' : 'L';
          const { nextAngle, nextRawAngle } = applyCollarSwivelDragInput(
            curArmature,
            collarSide,
            nextUnclamped
          );
          dragRef.current = {
            ...activeDrag,
            lastCursorDeg: currDeg,
            rawAngle: nextRawAngle,
          };
          const nextArmature: ArmatureState = {
            ...curArmature,
            joints: {
              ...curArmature.joints,
              [targetJointId]: {
                ...runtime,
                localAngle: nextAngle,
              },
            },
          };
          armatureRef.current = nextArmature;
          enqueueUpdate({ ...cursorPatch, armature: nextArmature });
          return;
        }

        const isClosedTriangleSwivel =
          targetJointId === 'hipR' ||
          targetJointId === 'hipL' ||
          targetJointId === 'braceR' ||
          targetJointId === 'braceL';
        const swivelLimits = JOINT_SPEC_MAP[targetJointId]?.limits;
        const nextRawAngle =
          !bypassLimits && isClosedTriangleSwivel && swivelLimits
            ? Math.max(swivelLimits[0], Math.min(swivelLimits[1], nextUnclamped))
            : curArmature.continuousSpin || bypassLimits
            ? nextUnclamped
            : Math.max(-180, Math.min(180, nextUnclamped));
        const didMove =
          activeDrag.didMoveDuringDrag ||
          Math.hypot(clientX - activeDrag.startClientX, clientY - activeDrag.startClientY) >= 4;

        const constrainedAngle = applyJointAngleConstraint(
          nextRawAngle,
          curArmature.continuousSpin || bypassLimits
        );
        const nextLocalAngle =
          !bypassLimits && isClosedTriangleSwivel && swivelLimits
            ? Math.max(swivelLimits[0], Math.min(swivelLimits[1], constrainedAngle))
            : constrainedAngle;
        const isThumbJoint = targetJointId === 'thumbR' || targetJointId === 'thumbL';
        const isFingerJoint = targetJointId === 'fingerR' || targetJointId === 'fingerL';
        const isDigitRotation = isThumbJoint || isFingerJoint;

        const isHammer = fingerGunsModeRef.current && isThumbJoint && activeDrag.fingerGunHammerEligible;
        let resolvedDigitTargetAngle = nextLocalAngle;
        let nextNotchIndex = activeDrag.fingerGunNotchIndex ?? -1;
        if (
          fingerGunsModeRef.current &&
          isThumbJoint &&
          (!activeDrag.didMoveDuringDrag || activeDrag.fingerGunHammerEligible)
        ) {
          const side: 'R' | 'L' = targetJointId === 'thumbR' ? 'R' : 'L';
          const fingerId: 'fingerR' | 'fingerL' = side === 'R' ? 'fingerR' : 'fingerL';
          const fingerLocalDeg = curArmature.joints[fingerId]?.localAngle ?? 0;
          const hammer = computeRevolverHammerAngle({
            side,
            rawThumbLocalDeg: nextRawAngle,
            fingerLocalDeg,
            previousNotchIndex: activeDrag.fingerGunNotchIndex ?? -1,
            continuousSpin: Boolean(curArmature.continuousSpin || bypassLimits),
          });
          resolvedDigitTargetAngle = hammer.nextThumbLocalAngle;
          if (hammer.notchIndex !== nextNotchIndex && hammer.inHammerZone) {
            const clickDirection = hammer.notchIndex > nextNotchIndex ? 1 : -1;
            const kickSign = side === 'R' ? -clickDirection : clickDirection;
            const latched = hammer.notchIndex === REVOLVER_HAMMER_NOTCHES_DEG.length - 1;
            triggerHandInertiaImpulse(side, kickSign * (latched ? 3.1 : 1.65));
          }
          nextNotchIndex = hammer.notchIndex;
        }

        dragRef.current = {
          ...activeDrag,
          lastCursorDeg: currDeg,
          rawAngle: nextRawAngle,
          didMoveDuringDrag: didMove,
          fingerGunNotchIndex: nextNotchIndex,
          lastHandDeltaDeg:
            targetJointId === 'handR' || targetJointId === 'handL'
              ? deltaCursor * mult
              : activeDrag.lastHandDeltaDeg,
        };

        let nextArmature: ArmatureState =
          targetJointId === 'pelvis'
            ? {
                ...curArmature,
                rootRotation: bypassLimits
                  ? nextLocalAngle
                  : clampPelvisRotationAboveHips(curArmature, nextLocalAngle),
              }
            : isDigitRotation && !isHammer
            ? applyDigitSeparationCoupling(curArmature, targetJointId, resolvedDigitTargetAngle, {
                bypassLimits: Boolean(curArmature.continuousSpin || bypassLimits),
              })
            : {
                ...curArmature,
                joints: {
                  ...curArmature.joints,
                  [targetJointId]: {
                    ...runtime,
                    localAngle: resolvedDigitTargetAngle,
                  },
                },
              };

        // Accumulate the unrounded bearing separately so small pointer steps
        // survive the pose's angular precision and remain responsive at low speed.
        if (!isDigitRotation && (targetJointId === 'hipR' || targetJointId === 'hipL')) {
          nextArmature = solveGroundedLoinAdjustment(curArmature, nextArmature, originOffset, {
            groundY: rigSystems.pressurePlateY ?? rigSystems.groundY,
            bypassLimits,
          });
        }

        if (!isDigitRotation && curArmature.pinnedTargets && Object.keys(curArmature.pinnedTargets).length > 0) {
          nextArmature = solveChainedPinConstraints(nextArmature, originOffset, {
            excludedIds: [targetJointId],
            solver: rigSystems.solver,
            constrainLimits: bypassLimits ? false : rigSystems.softLimits,
          });
        }

        if (
          targetJointId === 'femurR' ||
          targetJointId === 'femurL' ||
          targetJointId === 'shinR' ||
          targetJointId === 'shinL'
        ) {
          const legSide: 'R' | 'L' = targetJointId.endsWith('R') ? 'R' : 'L';
          nextArmature = applyUngroundedFootOrientation(nextArmature, originOffset, {
            sides: [legSide],
            snapbackEnabled: snapbackEnabledRef.current,
            shiftHeld: Boolean(shiftKey ?? shiftPressedRef.current),
            groundY: rigSystems.floorSnap
              ? rigSystems.pressurePlateY ?? rigSystems.groundY
              : undefined,
            constrainLimits: bypassLimits ? false : rigSystems.softLimits,
          });
        }

        if (dragSessionRef.current) {
          dragSessionRef.current.endArmature = nextArmature;
        }

        armatureRef.current = nextArmature;
        projectSimulatedPose(nextArmature, world);
        enqueueUpdate({ ...cursorPatch });
        return;
      }

      if (activeDrag.type === 'leg_fk') {
        const {
          side,
          sourceRole,
          startArmature,
          pivotX,
          pivotY,
          lastCursorDeg,
          rawFemurAngle,
        } = activeDrag;
        const distFromPivot = Math.hypot(world.x - pivotX, world.y - pivotY);
        if (distFromPivot < 4) {
          enqueueUpdate(cursorPatch);
          return;
        }
        const currDeg = (Math.atan2(world.y - pivotY, world.x - pivotX) * 180) / Math.PI;
        if (lastCursorDeg === null) {
          dragRef.current = { ...activeDrag, lastCursorDeg: currDeg };
          enqueueUpdate(cursorPatch);
          return;
        }
        const deltaCursor = shortestAngleDelta(lastCursorDeg, currDeg);
        if (Math.abs(deltaCursor) < 1e-4) {
          enqueueUpdate(cursorPatch);
          return;
        }
        const femurId: JointId = side === 'R' ? 'femurR' : 'femurL';
        const runtime = startArmature.joints[femurId];
        const mult = getPhysicsMultiplier(runtime);
        if (mult === 0) {
          enqueueUpdate(cursorPatch);
          return;
        }
        const nextFemurAngle = rawFemurAngle + deltaCursor * mult;
        dragRef.current = {
          ...activeDrag,
          lastCursorDeg: currDeg,
          rawFemurAngle: nextFemurAngle,
        };
        const compensatedLeg = solveLegDragWithCompensation(
          startArmature,
          side,
          nextFemurAngle,
          sourceRole,
          { counterbalance: bypassLimits }
        );
        const nextArmature = applyUngroundedFootOrientation(compensatedLeg, originOffset, {
          sides: [side],
          snapbackEnabled: snapbackEnabledRef.current,
          shiftHeld: Boolean(shiftKey ?? shiftPressedRef.current),
          groundY: rigSystems.floorSnap
            ? rigSystems.pressurePlateY ?? rigSystems.groundY
            : undefined,
          constrainLimits: bypassLimits ? false : rigSystems.softLimits,
        });
        if (dragSessionRef.current) {
          dragSessionRef.current.endArmature = nextArmature;
        }
        armatureRef.current = nextArmature;
        projectSimulatedPose(nextArmature, world);
        enqueueUpdate({ ...cursorPatch });
      }
    },
    [
      clientToRigWorld,
      clientToScreenLocal,
      enqueueUpdate,
      onFaceplateDragMove,
      onPlanquetteDragMove,
      onCommitPressurePlate,
      originOffset,
      planquetteReachActive,
      faceplateReachActive,
      projectSimulatedPose,
      rigSystems.groundY,
      rigSystems.pressurePlateY,
      rigSystems.softLimits,
      rigSystems.solver,
      stepFaceplateEaseFrame,
    ]
  );

  const queuePointerMove = useCallback(
    (clientX: number, clientY: number, shiftKey?: boolean) => {
      if (shiftKey !== undefined) updatePencilLift(shiftKey);
      pendingPointerMoveRef.current = { clientX, clientY, shiftKey };
      if (pointerMoveFrameRef.current !== null) return;
      pointerMoveFrameRef.current = window.requestAnimationFrame(() => {
        pointerMoveFrameRef.current = null;
        const pending = pendingPointerMoveRef.current;
        pendingPointerMoveRef.current = null;
        if (!pending) return;
        runtimeCallbacks.current.onHoverWorld?.(clientToRigWorld(pending.clientX, pending.clientY));
        handlePointerMove(pending);
        flushUpdates();
      });
    },
    [clientToRigWorld, flushUpdates, handlePointerMove, updatePencilLift]
  );

  const flushPendingPointerMove = useCallback(() => {
    if (pointerMoveFrameRef.current !== null) {
      window.cancelAnimationFrame(pointerMoveFrameRef.current);
      pointerMoveFrameRef.current = null;
    }
    const pending = pendingPointerMoveRef.current;
    pendingPointerMoveRef.current = null;
    if (pending) handlePointerMove(pending);
  }, [handlePointerMove]);

  const launchOrb = useCallback((origin: Point2D, target: Point2D, chargeIntensity: number, retain = false) => {
    if (fireballFrameRef.current !== null) {
      window.cancelAnimationFrame(fireballFrameRef.current);
      fireballFrameRef.current = null;
    }
    const visibleBounds = {
      minX: -panRef.current.x / zoomRef.current,
      maxX: (viewportSize.width - panRef.current.x) / zoomRef.current,
      minY: -panRef.current.y / zoomRef.current,
      maxY: (viewportSize.height - panRef.current.y) / zoomRef.current,
    };
    const faceplateRadius = 25.5 * Math.max(0.5, armatureRef.current.joints.lip.scaleWidth);
    const radius = retain ? faceplateRadius * 0.5 : faceplateRadius;
    visibleBounds.minX += radius; visibleBounds.maxX -= radius;
    visibleBounds.minY += radius; visibleBounds.maxY -= radius;

    const launchOrigin = retain
      ? origin
      : { x: computedJointsRef.current.lip.x, y: computedJointsRef.current.lip.y };
    const durationMs = retain ? SENSE_ORB_DURATION_MS : FACEPLATE_BOUNCE_DURATION_MS;
    const sample = (p: number) =>
      retain
        ? computeSenseOrbFrame(launchOrigin, target, p, chargeIntensity, visibleBounds, radius)
        : computeFaceplateBounceFrame(
            launchOrigin,
            target,
            p,
            chargeIntensity,
            visibleBounds,
            { x: computedJointsRef.current.lip.x, y: computedJointsRef.current.lip.y }
          );
    const shotId = ++shotSequence.current;
    let previousHead = launchOrigin;
    const startMs = performance.now();
    setFireballVisual(
      sample(0.01)
    );
    let lastFrame = 0;
    const tickFireball = (now: number) => {
      const p = Math.min(1, (now - startMs) / durationMs);
      if (p >= 1) {
        fireballFrameRef.current = null;
        setFireballVisual(retain ? sample(1) : null);
        return;
      }
      const frame = Math.floor((now - startMs) / PROJECT_FRAME_MS);
      if (frame !== lastFrame) {
        lastFrame = frame;
        const visual = sample(p);
        runtimeCallbacks.current.onOrbSegment?.(shotId, previousHead, visual.head);
        previousHead = visual.head;
        setFireballVisual(visual);
      }
      fireballFrameRef.current = window.requestAnimationFrame(tickFireball);
    };
    fireballFrameRef.current = window.requestAnimationFrame(tickFireball);
    return sample(1).target;
  }, [viewportSize.width, viewportSize.height]);

  const handlePointerUp = useCallback(
    (e: Pick<PointerEvent, 'pointerId' | 'metaKey' | 'ctrlKey' | 'type'> & { altKey?: boolean; shiftKey?: boolean }) => {
      if (e.pointerId !== activePointer.current) return;
      activePointer.current = null;
      const cancelled = ['pointercancel', 'lostpointercapture', 'blur'].includes(e.type);
      if (cancelled) {
        pendingPointerMoveRef.current = null;
        updatePencilLift(false);
      }
      flushPendingPointerMove();
      if (faceplateEaseFrameRef.current !== null) {
        window.cancelAnimationFrame(faceplateEaseFrameRef.current);
        faceplateEaseFrameRef.current = null;
      }
      faceplateEaseLastMsRef.current = null;
      if (simPipelineRef.current.idleFlushTimer !== null) {
        window.clearTimeout(simPipelineRef.current.idleFlushTimer);
        simPipelineRef.current.idleFlushTimer = null;
      }
      if (svgRef.current?.hasPointerCapture(e.pointerId)) {
        svgRef.current.releasePointerCapture(e.pointerId);
      }
      const activeDrag = dragRef.current;
      if (activeDrag?.type === 'pressure_plate') {
        if (cancelled && armatureRef.current !== activeDrag.startArmature) {
          armatureRef.current = activeDrag.startArmature;
          onCommitPressurePlate(activeDrag.startArmature, activeDrag.startPlateY);
        }
        flushUpdates();
        setActiveDrag(null);
        return;
      }
      let shotPower = 0;
      let gazePoint: Point2D | undefined;
      let faceplateFireOrigin: Point2D | null = null;
      let faceplateFireTarget: Point2D | null = null;
      if (activeDrag?.type === 'faceplate_look') {
        const isPinnedRelease = activeDrag.pinnedBoundaryWorld !== null;
        const aimCursor = activeDrag.secondaryCursorWorld ?? lastFaceplateGazeRef.current ?? activeDrag.targetCursorWorld;
        const faceplateRadiusPx =
          30 * 0.85 * Math.max(0.5, armatureRef.current.joints.lip?.scaleWidth ?? 1);
        const outerFaceOrigin = computeFaceOuterPoint(
          { x: computedJointsRef.current.lip.x, y: computedJointsRef.current.lip.y },
          aimCursor,
          faceplateRadiusPx
        );
        onFaceplateDragMove?.({
          pointer: aimCursor,
          target: aimCursor,
          isPinned: isPinnedRelease,
          pinnedBoundaryWorld: activeDrag.pinnedBoundaryWorld,
          secondaryCursorWorld: activeDrag.secondaryCursorWorld,
          faceOuterPoint: outerFaceOrigin,
          spotlightTarget: aimCursor,
        });
        const distance = Math.hypot(aimCursor.x - activeDrag.startFaceplate.x, aimCursor.y - activeDrag.startFaceplate.y);
        shotPower = Math.min(1, distance / Math.max(1, activeDrag.maxSeeingRangePx));
        if (!cancelled && !runtimeCallbacks.current.confirmationActive && !activeDrag.suppressShot && (isPinnedRelease || distance * zoomRef.current >= 4)) {
          faceplateFireOrigin = outerFaceOrigin;
          faceplateFireTarget = aimCursor;
        }
      }
      flushTrailingSimWindow();
      flushUpdates();
      const releaseArmature = armatureRef.current;
      const releaseComputed = computeArmature(releaseArmature, originOffset);
      const releaseSpeedPxPerSec = simPipelineRef.current.lastSpeedPxPerSec;
      const releaseEnergy = computePoseEnergy(
        releaseArmature,
        releaseComputed,
        releaseSpeedPxPerSec
      );
      const isSwivelClickToggle = Boolean(activeDrag?.type === 'arm_swivel' && !activeDrag.hasDragged);
      if (isSwivelClickToggle && activeDrag?.type === 'arm_swivel') {
        onCommitPoseHistory();
        const toggled = toggleArmReverseSwivel(armatureRef.current, activeDrag.side);
        if (onAnimateArmature) {
          onAnimateArmature(toggled, DEFAULT_TOGGLE_TRANSITION_MS);
        } else {
          armatureRef.current = toggled;
          onUpdateArmature(toggled);
        }
      } else if (
        activeDrag &&
        (activeDrag.type === 'fk_rotate' ||
          activeDrag.type === 'leg_fk' ||
          activeDrag.type === 'ik' ||
          activeDrag.type === 'finger_laser' ||
          activeDrag.type === 'faceplate_look' ||
          activeDrag.type === 'waist_balance' ||
          activeDrag.type === 'torso_balance' ||
          activeDrag.type === 'neck_collar_magnet' ||
          activeDrag.type === 'shoulder_swivel_magnet' ||
          activeDrag.type === 'hip_toggle' ||
          activeDrag.type === 'collar_toggle' ||
          activeDrag.type === 'arm_swivel')
      ) {
        onCommitPoseHistory();
      }
      activePencilStrokeIdRef.current = null;
      setActiveDrag(null);
      setActivePlusWorld(null);
      if (activeDrag?.type === 'faceplate_look') {
        onFaceplateDragChange?.(false);
        onPlanquetteDragChange?.({ isDragging: false, source: null });
        if (faceplateFireOrigin && faceplateFireTarget) {
          if (!pencilModeRef.current && !e.altKey && (e.shiftKey ?? shiftPressedRef.current)) {
            gazePoint = launchOrb(faceplateFireOrigin, faceplateFireTarget, shotPower, true);
          } else if (e.metaKey || e.ctrlKey) {
            heldOrb.current = { origin: faceplateFireOrigin, target: faceplateFireTarget, power: shotPower };
          } else {
            launchOrb(faceplateFireOrigin, faceplateFireTarget, shotPower);
          }
        }
      } else if (
        activeDrag?.type === 'finger_laser' ||
        (activeDrag?.type === 'ik' &&
          (activeDrag.jointId === 'handR' ||
            activeDrag.jointId === 'handL' ||
            activeDrag.jointId === 'fingerTipR' ||
            activeDrag.jointId === 'fingerTipL'))
      ) {
        onPlanquetteDragChange?.({ isDragging: false, source: null });
      }
      let finalReleaseArmature = releaseArmature;
      let preserveHammerPose = false;
      if (
        !cancelled &&
        activeDrag?.type === 'fk_rotate' &&
        fingerGunsModeRef.current
      ) {
        if (
          (activeDrag.targetJointId === 'thumbR' || activeDrag.targetJointId === 'thumbL') &&
          (!activeDrag.didMoveDuringDrag || activeDrag.fingerGunHammerEligible)
        ) {
          const side: 'R' | 'L' = activeDrag.targetJointId === 'thumbR' ? 'R' : 'L';
          const rapidFire = Boolean(e.shiftKey);
          if (!activeDrag.didMoveDuringDrag) {
            const clickAction = computeNextHammerClickAction({
              side,
              armature: finalReleaseArmature,
              rapidFire,
            });
            const thumbId = activeDrag.targetJointId;
            finalReleaseArmature = {
              ...finalReleaseArmature,
              joints: {
                ...finalReleaseArmature.joints,
                [thumbId]: {
                  ...finalReleaseArmature.joints[thumbId],
                  localAngle: clickAction.nextThumbLocalAngle,
                },
              },
            };
            armatureRef.current = finalReleaseArmature;
            onUpdateArmature(finalReleaseArmature);
            if (clickAction.didFireHammer) {
              fireFingerGunShot(side, finalReleaseArmature);
              preserveHammerPose = rapidFire;
              if (rapidFire) {
                const chambered = loadSingleInkBullet(inkBulletsRef.current);
                inkBulletsRef.current = chambered;
                onInkBulletsChange?.(chambered);
              }
            } else {
              const chambered = loadSingleInkBullet(inkBulletsRef.current);
              inkBulletsRef.current = chambered;
              onInkBulletsChange?.(chambered);
              triggerHandInertiaImpulse(side, clickAction.handImpulseDeg);
              preserveHammerPose = true;
            }
          } else if (activeDrag.fingerGunNotchIndex === REVOLVER_HAMMER_NOTCHES_DEG.length - 1) {
            const chambered = loadSingleInkBullet(inkBulletsRef.current);
            inkBulletsRef.current = chambered;
            onInkBulletsChange?.(chambered);
            preserveHammerPose = true;
          }
        } else if (
          (activeDrag.targetJointId === 'handR' || activeDrag.targetJointId === 'handL') &&
          Math.abs(activeDrag.lastHandDeltaDeg ?? 0) > 0.35
        ) {
          const side: 'R' | 'L' = activeDrag.targetJointId === 'handR' ? 'R' : 'L';
          const follow = Math.max(-3.6, Math.min(3.6, (activeDrag.lastHandDeltaDeg ?? 0) * 0.42));
          triggerHandInertiaImpulse(side, follow);
        }
      }

      if (activeDrag && activeDrag.type !== 'pan' && !isSwivelClickToggle) {
        onDragEnd?.({
          armature: finalReleaseArmature,
          releaseSpeedPxPerSec,
          energy: releaseEnergy,
          faceplateRelease:
            faceplateFireOrigin && faceplateFireTarget
              ? (() => {
                  const dx = faceplateFireTarget.x - faceplateFireOrigin.x;
                  const dy = faceplateFireTarget.y - faceplateFireOrigin.y;
                  const len = Math.hypot(dx, dy);
                  return {
                    power: shotPower, gazePoint,
                    direction: Math.sign(dx) || 1,
                    aimVector: len > 1e-4 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 },
                  };
                })()
              : undefined,
          preservePose: !gazePoint && (preserveHammerPose || (!cancelled && (e.metaKey || e.ctrlKey))),
          cancelled,
          altKey: e.altKey,
          gazeTarget: activeDrag.type === 'faceplate_look' ? faceplateFireTarget ?? activeDrag.targetCursorWorld : undefined,
          ...(!cancelled && activeDrag.type === 'finger_laser' && activeDrag.pinnedBoundaryWorld
            ? {
                laserRelease: {
                  side: activeDrag.side,
                  tipOrigin: {
                    x: releaseComputed[activeDrag.tipId].x,
                    y: releaseComputed[activeDrag.tipId].y,
                  },
                  dotAtRelease: activeDrag.secondaryCursorWorld ?? activeDrag.laserDotWorld,
                },
              }
            : {}),
        });
      }
    },
    [
      launchOrb,
      updatePencilLift,
      flushPendingPointerMove,
      flushTrailingSimWindow,
      flushUpdates,
      onAnimateArmature,
      onCommitPoseHistory,
      onCommitPressurePlate,
      onDragEnd,
      onFaceplateDragChange,
      onFaceplateDragMove,
      onPlanquetteDragChange,
      onUpdateArmature,
      originOffset,
      planquetteReachActive,
      setActiveDrag,
      fireFingerGunShot,
      triggerHandInertiaImpulse,
      viewportSize.height,
      viewportSize.width,
    ]
  );

  useEffect(() => {
    activePointer.current = null;
    heldOrb.current = null;
    dragRef.current = null;
    setDragState(null);
    pendingUpdateRef.current = {};
    pendingPointerMoveRef.current = null;
    for (const ref of [flushFrameRef, pointerMoveFrameRef, faceplateEaseFrameRef, fireballFrameRef, spotlightPhaseFrameRef]) {
      if (ref.current !== null) cancelAnimationFrame(ref.current);
      ref.current = null;
    }
    if (simPipelineRef.current.idleFlushTimer !== null) clearTimeout(simPipelineRef.current.idleFlushTimer);
    simPipelineRef.current.windowFrames = [];
    setFireballVisual(null);
    setActivePlusWorld(null);
  }, [inputResetKey]);

  useEffect(() => {
    const releaseOnBlur = () => {
      spacePressedRef.current = false;
      if (activePointer.current !== null) {
        handlePointerUp({ pointerId: activePointer.current, type: 'blur', ctrlKey: false, metaKey: false });
      }
    };
    window.addEventListener('blur', releaseOnBlur);
    return () => window.removeEventListener('blur', releaseOnBlur);
  }, [handlePointerUp]);

  const colorActivationProgress = useMemo(() => {
    const faceCannonAct = Math.max(
      spotlightPhaseState.absorbProgress,
      spotlightPhaseState.shootProgress,
      fireballVisual?.active ? 1 : 0,
      dragState?.type === 'faceplate_look' ? 0.72 : 0,
      loadedHoverBrushVisual ? 0.85 : 0
    );
    const laserAct =
      dragState?.type === 'finger_laser' ||
      Boolean(fingerLaserVisual?.active) ||
      Boolean(dualLaserVisual) ||
      forceActiveLaserSide !== null
        ? 1
        : 0;
    const gunAct =
      gunShotEffects.some((shot) => !shot.dryFire)
        ? 1
        : gunShotEffects.length > 0
        ? 0.65
        : 0;
    return Math.max(0, Math.min(1, Math.max(faceCannonAct, laserAct, gunAct)));
  }, [
    dragState?.type,
    dualLaserVisual,
    fingerLaserVisual?.active,
    fireballVisual?.active,
    forceActiveLaserSide,
    gunShotEffects,
    loadedHoverBrushVisual,
    spotlightPhaseState.absorbProgress,
    spotlightPhaseState.shootProgress,
  ]);

  useEffect(() => {
    onColorActivationChange?.(colorActivationProgress);
  }, [colorActivationProgress, onColorActivationChange]);

  const stagePalette = useMemo(
    () =>
      resolveMannequinPalette({
        darkMode,
        greyscaleMode,
        isModelActive: Boolean(dragState) || isPoseTransitioning,
        isModelHovered: hoveredStageJointId !== null,
        hoveredJointId: hoveredStageJointId,
        selectedJointId,
        isFaceplateActive: dragState?.type === 'faceplate_look',
        isFaceplateChargingOrShooting:
          spotlightPhaseState.absorbProgress > 0.02 || spotlightPhaseState.shootProgress > 0.02,
        hasFireball: Boolean(fireballVisual?.active),
        activeLaserSide:
          dragState?.type === 'finger_laser'
            ? dragState.side
            : fingerLaserVisual?.active
            ? fingerLaserVisual.side
            : dualLaserVisual
            ? 'both'
            : forceActiveLaserSide,
        pencilMode,
        isPoseActive: Boolean(dragState) || isPoseTransitioning,
        colorActivationProgress,
      }),
    [
      colorActivationProgress,
      darkMode,
      dragState,
      dualLaserVisual,
      fingerLaserVisual?.active,
      fingerLaserVisual?.side,
      fireballVisual?.active,
      forceActiveLaserSide,
      greyscaleMode,
      hoveredStageJointId,
      isPoseTransitioning,
      pencilMode,
      selectedJointId,
      spotlightPhaseState.absorbProgress,
      spotlightPhaseState.shootProgress,
    ]
  );

  const inkRgb = stagePalette.inkRgb;
  const paperBg = legacyModel ? stagePalette.stageBgHex : darkMode ? '#17141b' : '#faf8f3';

  const eightHeadSpan = canons.eightHeadTotalPx;
  const eightHeadTopY = originOffset.y - eightHeadSpan / 2;

  const wsHalf = canons.workingSquareHalfPx;
  const wsX = originOffset.x - wsHalf;
  const wsY = originOffset.y - wsHalf;
  const navelCenter = computedJoints.lumbar ?? originOffset;
  const staticGroundY = rigSystems.groundY;
  const activePressurePlateY = rigSystems.pressurePlateY ?? staticGroundY;
  const groundedBodyIds: JointId[] = [
    'pelvis',
    'hipR',
    'hipL',
    'lumbar',
    'ribR',
    'ribL',
    'thorax',
    'head',
    'humerusR',
    'forearmR',
    'handR',
    'fingerTipR',
    'humerusL',
    'forearmL',
    'handL',
    'fingerTipL',
  ];
  const groundedBodyContact = groundedBodyIds.some((id) => {
    const joint = computedJoints[id];
    return Math.max(joint.y, joint.endY) >= activePressurePlateY - GROUND_CONTACT_TOLERANCE_PX;
  });
  const pressureLevel = Math.max(
    0,
    Math.min(
      1,
      0.5 +
        (staticGroundY - activePressurePlateY) / 160 +
        (groundedBodyContact ? 0.12 : 0)
    )
  );
  const footRWeightPin = getGroundContactPin(
    computedJoints.footR,
    computedJoints.toeR,
    activePressurePlateY,
    'R'
  );
  const footLWeightPin = getGroundContactPin(
    computedJoints.footL,
    computedJoints.toeL,
    activePressurePlateY,
    'L'
  );
  const groundWeightAbsorption = Math.max(
    footRWeightPin.weightAbsorption ?? 0,
    footLWeightPin.weightAbsorption ?? 0
  );
  const groundedFootCount = [footRWeightPin, footLWeightPin]
    .filter(pin => (pin.weightAbsorption ?? 0) > 0).length;
  const footPenetration = Math.max(0,
    computedJoints.footR.y - activePressurePlateY,
    computedJoints.footL.y - activePressurePlateY,
    computedJoints.toeR.y - activePressurePlateY,
    computedJoints.toeL.y - activePressurePlateY
  );
  const isMotionActive =
    isPoseTransitioning ||
    dragState !== null ||
    Boolean(energyBurstVisual?.active) ||
    Boolean(fireballVisual?.active && fireballVisual.progress < 1) ||
    Boolean(fingerLaserVisual?.active);
  const currentPoseEnergy = useMemo(
    () =>
      computePoseEnergy(
        armature,
        computedJoints,
        dragState ? simPipelineRef.current.lastSpeedPxPerSec : 0
      ),
    [armature, computedJoints, dragState]
  );
  const activeTelemetry = transitionTelemetry ?? dragProjectionTelemetry;
  const isCursorHiddenForIK = legacyModel && (
    dragState?.type === 'faceplate_look' ||
    dragState?.type === 'finger_laser' ||
    (dragState?.type === 'ik' &&
      (dragState.jointId === 'handR' ||
        dragState.jointId === 'handL' ||
        dragState.jointId === 'fingerTipR' ||
        dragState.jointId === 'fingerTipL' ||
        dragState.jointId === 'footR' ||
        dragState.jointId === 'footL' ||
        dragState.jointId === 'toeR' ||
        dragState.jointId === 'toeL')));
  const isFaceplateActive = dragState?.type === 'faceplate_look';
  const activeLaserSide: 'R' | 'L' | 'both' | null =
    dragState?.type === 'finger_laser'
      ? dragState.side
      : fingerLaserVisual?.active
      ? fingerLaserVisual.side
      : dualLaserVisual
      ? 'both'
      : forceActiveLaserSide;
  const activeLaserBeams: Array<{
    side: 'R' | 'L';
    start: Point2D;
    end: Point2D;
    dotOpacity: number;
  }> =
    dragState?.type === 'finger_laser' &&
    (dragState.pinnedBoundaryWorld !== null ||
      (pencilMode &&
        hasLaserLeftHand(
          computedJoints[dragState.side === 'R' ? 'fingerTipR' : 'fingerTipL'],
          dragState.laserDotWorld,
          false
        )))
      ? [
          {
            side: dragState.side,
            start:
              computedJoints[dragState.side === 'R' ? 'fingerTipR' : 'fingerTipL'],
            end: dragState.laserDotWorld,
            dotOpacity: 1,
          },
        ]
      : fingerLaserVisual?.active
      ? [
          {
            side: fingerLaserVisual.side,
            start: fingerLaserVisual.beamStart,
            end: fingerLaserVisual.beamEnd,
            dotOpacity: fingerLaserVisual.dotOpacity,
          },
        ]
      : dualLaserVisual
      ? [
          {
            side: 'R',
            start: dualLaserVisual.right.beamStart,
            end: dualLaserVisual.right.beamEnd,
            dotOpacity: dualLaserVisual.right.dotOpacity,
          },
          {
            side: 'L',
            start: dualLaserVisual.left.beamStart,
            end: dualLaserVisual.left.beamEnd,
            dotOpacity: dualLaserVisual.left.dotOpacity,
          },
        ]
      : [];
  if (isFaceplateActive && dragState?.type === 'faceplate_look') {
    lastFaceplateGazeRef.current =
      dragState.secondaryCursorWorld ?? activePlusWorld ?? dragState.easedCursorWorld;
  }
  const faceplateLightProgress =
    isFaceplateActive && dragState?.type === 'faceplate_look'
      ? computeFaceplateLightProgress(
          dragState.startFaceplate,
          { x: computedJoints.lip.x, y: computedJoints.lip.y },
          dragState.maxSeeingRangePx
        )
      : 0;
  const faceplateRadiusPx = 30 * 0.85 * Math.max(0.5, armature.joints.lip?.scaleWidth ?? 1);
  const outerHaloRadiusPx = canons.vitruvianCircleRadius * 1.72;
  const spotlightPhase = getSpotlightPhaseLabel(spotlightPhaseState);
  const haloAbsorption = computeHaloAbsorptionState(
    navelCenter,
    { x: computedJoints.lip.x, y: computedJoints.lip.y },
    faceplateRadiusPx,
    outerHaloRadiusPx,
    spotlightPhaseState.absorbProgress
  );
  const activeGazeTarget =
    isFaceplateActive && dragState?.type === 'faceplate_look'
      ? dragState.secondaryCursorWorld ?? activePlusWorld ?? dragState.easedCursorWorld
      : lastFaceplateGazeRef.current;
  const faceplateChargeLock =
    isFaceplateActive && dragState?.type === 'faceplate_look' && !dragState.suppressShot
      ? (() => {
          const dragDist = activeGazeTarget
            ? Math.hypot(
                activeGazeTarget.x - dragState.startFaceplate.x,
                activeGazeTarget.y - dragState.startFaceplate.y
              )
            : 0;
          const distRatio = Math.min(
            1,
            dragDist / Math.max(1, dragState.maxSeeingRangePx * 0.72)
          );
          return dragState.pinnedBoundaryWorld
            ? 1
            : Math.min(
                1,
                Math.max(distRatio, spotlightPhaseState.absorbProgress * 0.65 + distRatio * 0.35)
              );
        })()
      : 0;
  const fallbackSpotlightTarget = {
    x: computedJoints.lip.x,
    y: computedJoints.lip.y + Math.max(120, navelCenter.y - computedJoints.lip.y),
  };
  const spotlightOriginOuter = computeFaceOuterPoint(
    { x: computedJoints.lip.x, y: computedJoints.lip.y },
    activeGazeTarget ?? fallbackSpotlightTarget,
    faceplateRadiusPx
  );
  const activeCursorReach = activeGazeTarget
    ? Math.hypot(
        activeGazeTarget.x - spotlightOriginOuter.x,
        activeGazeTarget.y - spotlightOriginOuter.y
      ) + 32
    : 0;
  const spotlightMaxReachPx = Math.max(
    canons.vitruvianCircleRadius * 2.2,
    faceplateRadiusPx * FACEPLATE_SPOTLIGHT_REACH_MULTIPLIER * 2.5,
    activeCursorReach
  );
  const spotlightBeam = computeSpotlightBeamState(
    spotlightOriginOuter,
    activeGazeTarget,
    fallbackSpotlightTarget,
    spotlightPhaseState.shootProgress,
    faceplateRadiusPx,
    spotlightMaxReachPx,
    darkMode,
    {
      minX: originOffset.x - canons.vitruvianSquareWidth / 2,
      maxX: originOffset.x + canons.vitruvianSquareWidth / 2,
      minY: originOffset.y - canons.vitruvianSquareHeight / 2,
      maxY: originOffset.y + canons.vitruvianSquareHeight / 2,
    }
  );
  const screenDimMix = forceStageLightsUp
    ? 0
    : smoothstep01(spotlightPhaseState.shootProgress);
  const faceplateSpotlightTarget =
    spotlightPhaseState.shootProgress > 0.005 ? spotlightBeam.target : navelCenter;
  const activePinVisual =
    dragState?.type === 'faceplate_look' &&
    dragState.pinnedBoundaryWorld &&
    dragState.secondaryCursorWorld
      ? {
          pin: dragState.pinnedBoundaryWorld,
          cursor: dragState.secondaryCursorWorld,
        }
      : pencilMode && loadedHoverBrushVisual
      ? loadedHoverBrushVisual
      : null;
  function endCanvasPointer(event: React.PointerEvent<SVGSVGElement>) {
    touches.current.delete(event.pointerId);
    if (touchNavigation.current) {
      touchCamera.current = null;
      if (!touches.current.size) touchNavigation.current = false;
      return;
    }
    handlePointerUp(event);
  }
  const activeBrushLaser = pencilMode && activePinVisual ? activePinVisual : null;

  return (
    <div
      ref={containerRef}
      data-stage-viewport="true"
      data-page-id={pageId}
      data-dark-mode={darkMode ? 'true' : 'false'}
      data-greyscale-mode={greyscaleMode ? 'true' : 'false'}
      data-pencil-mode={pencilMode ? 'true' : 'false'}
      data-pencil-stroke-count={pencilStrokes.length}
      data-pose-interpolating={isPoseTransitioning ? 'true' : 'false'}
      data-sim-fps={SIM_FPS}
      data-project-fps={PROJECT_FPS}
      data-sim-frame={activeTelemetry.simFrame}
      data-projected-frame={activeTelemetry.projectedFrame}
      data-projected-source-offset={activeTelemetry.sourceOffset}
      data-pose-energy={currentPoseEnergy.normalized.toFixed(3)}
      data-pose-high-energy={currentPoseEnergy.isHighEnergy ? 'true' : 'false'}
      data-energy-burst-active={energyBurstVisual?.active ? 'true' : 'false'}
      data-spotlight-phase={spotlightPhase}
      data-absorb-progress={spotlightPhaseState.absorbProgress.toFixed(2)}
      data-shoot-progress={spotlightPhaseState.shootProgress.toFixed(2)}
      data-vw={viewportSize.width}
      data-vh={viewportSize.height}
      className={`relative flex-1 w-full h-full overflow-hidden select-none transition-colors duration-300 ${
        isCursorHiddenForIK ? 'cursor-hidden-active' : ''
      }`}
      style={{
        backgroundColor: paperBg,
        cursor: isCursorHiddenForIK
          ? 'none'
          : dragState?.type === 'pan'
          ? 'grabbing'
          : 'crosshair',
      }}
    >
      {/* Procedural Paper / Cover Substrate */}
      {legacyModel && <>
      <div
        aria-hidden="true"
        data-paper-surface="true"
        data-paper-role="backing-leaf"
        className="pointer-events-none absolute inset-0"
      >
        <img
          src={REPOSITORY_ASSET_PATHS.page21PaperPng}
          alt="Archival backing leaf"
          referrerPolicy="no-referrer"
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
            darkMode ? 'opacity-[0.07]' : 'opacity-85'
          }`}
          style={{
            filter:
              [darkMode ? 'invert(1)' : '', stagePalette.canvasFilterCss]
                .filter(Boolean)
                .join(' ') || undefined,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `url(${REPOSITORY_ASSET_PATHS.analogPaperPng})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            opacity: darkMode ? 0.05 : 0.14,
            filter:
              [darkMode ? 'invert(1)' : '', stagePalette.canvasFilterCss]
                .filter(Boolean)
                .join(' ') || undefined,
            mixBlendMode: darkMode ? 'screen' : 'multiply',
          }}
        />
      </div>

      {isCover && (
        <div
          aria-hidden="true"
          data-cover-surface="true"
          className="pointer-events-none absolute inset-0"
          style={{ backgroundColor: stagePalette.coverBgHex }}
        >
          <img
            src={REPOSITORY_ASSET_PATHS.page22CoverPng}
            alt="Symmetrical mottled back cover texture traced from 1901 manual page 22"
            referrerPolicy="no-referrer"
            className={`absolute inset-0 w-full h-full object-cover transition-all duration-300 ${
              darkMode ? 'opacity-[0.09] contrast-125' : 'opacity-86 contrast-105'
            }`}
            style={{
              filter:
                [darkMode ? 'invert(1)' : '', stagePalette.canvasFilterCss]
                  .filter(Boolean)
                  .join(' ') || undefined,
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              boxShadow: darkMode
                ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.16), inset 0 0 42px rgba(0, 0, 0, 0.85)'
                : 'inset 0 0 0 2px rgba(22, 0, 30, 0.24), inset 0 0 42px rgba(20, 16, 24, 0.22)',
            }}
          />
        </div>
      )}

      </>}
      {/* Main Proportional SVG World Plane */}
      <svg
        ref={svgRef}
        data-world-canvas="true"
        data-drag-type={dragState?.type ?? 'idle'}
        data-drag-pointer={dragState ? activePointer.current : undefined}
        data-drag-target={dragState && ('jointId' in dragState ? dragState.jointId :
          'tipId' in dragState ? dragState.tipId : 'targetJointId' in dragState ? dragState.targetJointId : dragState.type === 'faceplate_look' ? 'lip' : dragState.type) || undefined}
        className="relative w-full h-full block touch-none"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDownCapture={(e) => {
          if (!inputBlocked && e.pointerType === 'touch' && !(e.target as Element).closest('[data-film-overlay]')) {
            touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (touches.current.size >= 2 || touchNavigation.current) {
              e.preventDefault();
              e.stopPropagation();
              touchNavigation.current = true;
              if (activePointer.current !== null) {
                const previous = activePointer.current;
                handlePointerUp({ pointerId: previous, type: 'pointercancel', metaKey: false, ctrlKey: false });
                if (touches.current.has(previous)) e.currentTarget.setPointerCapture(previous);
              }
              e.currentTarget.setPointerCapture(e.pointerId);
              if (touches.current.size === 2 && !touchCamera.current) {
                const [first, second] = [...touches.current.values()];
                const rect = e.currentTarget.getBoundingClientRect();
                touchCamera.current = {
                  distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
                  zoom: zoomRef.current,
                  anchor: clientToRigWorld((first.x + second.x) / 2, (first.y + second.y) / 2),
                  left: rect.left, top: rect.top,
                };
              }
              return;
            }
          }
          updatePencilLift(e.shiftKey);
          if ((e.target as Element).closest('[data-film-overlay]')) return;
          if (activePointer.current !== null) {
            e.stopPropagation();
            return;
          }
          if (!inputBlocked && e.button === 0 && onConfirmPointer?.(
            clientToRigWorld(e.clientX, e.clientY), e.metaKey || e.ctrlKey
          )) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (!inputBlocked && e.button === 0 && !e.metaKey && !e.ctrlKey &&
              fingerGunsModeRef.current && !runtimeCallbacks.current.confirmationActive &&
              inkBulletsRef.current.remaining > 0) {
            const current = armatureRef.current;
            const side = (['R', 'L'] as const).find(hand =>
              isThumbHammerCocked(hand, current.joints[`thumb${hand}`].localAngle,
                current.joints[`finger${hand}`].localAngle));
            if (side) {
              e.preventDefault();
              e.stopPropagation();
              const id = `thumb${side}` as const;
              const action = computeNextHammerClickAction({ side, armature: current, rapidFire: e.shiftKey });
              const next = { ...current, joints: { ...current.joints,
                [id]: { ...current.joints[id], localAngle: action.nextThumbLocalAngle },
              } };
              armatureRef.current = next;
              onUpdateArmature(next);
              fireFingerGunShot(side, next);
              if (e.shiftKey) {
                const chambered = loadSingleInkBullet(inkBulletsRef.current);
                inkBulletsRef.current = chambered;
                onInkBulletsChange?.(chambered);
              }
              return;
            }
          }
          if (inputBlocked || (e.button === 0 && e.detail >= 2)) {
            e.preventDefault(); e.stopPropagation(); return;
          }
          if (e.button === 0 && e.metaKey && e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            beginPanDrag(e);
            return;
          }
          if (e.button === 0) {
            const shot = heldOrb.current;
            heldOrb.current = null;
            activePencilStrokeIdRef.current = null;
            setLoadedHoverBrushVisual(null);
            if (shot) launchOrb(shot.origin, shot.target, shot.power);
            if (!e.metaKey && !e.ctrlKey) onCanvasClick?.();
          }
          if (e.button === 0 && e.target === e.currentTarget) {
            const world = clientToRigWorld(e.clientX, e.clientY);
            const nearestJointId = findNearestJointId(world, computedJointsRef.current);
            if (nearestJointId) onSelectJoint(nearestJointId);
          }
        }}
        onDoubleClick={(e) => {
          if (inputBlocked) return;
          const point = clientToRigWorld(e.clientX, e.clientY);
          const nearest = findNearestJointId(point, computedJointsRef.current);
          if (nearest && Math.hypot(computedJointsRef.current[nearest].x - point.x, computedJointsRef.current[nearest].y - point.y) * zoomRef.current < 24) {
            e.preventDefault(); e.stopPropagation(); runtimeCallbacks.current.onPinJoint?.(nearest);
          }
        }}
        onPointerDown={handlePointerDownStage}
        onPointerMove={(e) => {
          if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
            touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (touchNavigation.current) {
              const start = touchCamera.current;
              const [first, second] = [...touches.current.values()];
              if (start && first && second) {
                const distance = Math.hypot(first.x - second.x, first.y - second.y);
                const nextZoom = Math.max(0.1, Math.min(MAX_ZOOM, start.zoom * distance / start.distance));
                const nextPan = {
                  x: (first.x + second.x) / 2 - start.left - start.anchor.x * nextZoom,
                  y: (first.y + second.y) / 2 - start.top - start.anchor.y * nextZoom,
                };
                zoomRef.current = nextZoom;
                panRef.current = nextPan;
                enqueueUpdate({ zoom: nextZoom, pan: nextPan });
              }
              return;
            }
          }
          if (activePointer.current !== null && activePointer.current !== e.pointerId) return;
          if (dragRef.current?.type === 'finger_laser' || dragRef.current?.type === 'faceplate_look') {
            const bounds = e.currentTarget.getBoundingClientRect();
            if (e.clientX < bounds.left || e.clientX >= bounds.right ||
                e.clientY < bounds.top || e.clientY >= bounds.bottom) {
              handlePointerUp(e);
              return;
            }
          }
          markCursorMoving();
          queuePointerMove(e.clientX, e.clientY, e.shiftKey);
        }}
        onPointerUp={endCanvasPointer}
        onPointerCancel={endCanvasPointer}
        onLostPointerCapture={handlePointerUp}
        onPointerLeave={(e) => {
          if (touchNavigation.current) return;
          // A laser aim is a canvas gesture, not a document-level drag. Once
          // the cursor leaves the stage, release it through the normal recoil
          // path instead of letting pointer capture keep solving off-canvas.
          runtimeCallbacks.current.onHoverWorld?.(null);
          if (dragRef.current?.type === 'finger_laser' || dragRef.current?.type === 'faceplate_look') {
            handlePointerUp(e);
            return;
          }
          flushPendingPointerMove();
          setLoadedHoverBrushVisual(null);
          activePencilStrokeIdRef.current = null;
          if (cursorStopTimerRef.current !== null) {
            window.clearTimeout(cursorStopTimerRef.current);
            cursorStopTimerRef.current = null;
          }
          setIsCursorStopped(true);
          enqueueUpdate({ hasCursor: true, cursor: null });
          flushUpdates();
        }}
      >
        <defs>
          <pattern
            id="grid-subpyxl"
            width={SUBPYXL_PX}
            height={SUBPYXL_PX}
            patternUnits="userSpaceOnUse"
            x={originOffset.x}
            y={originOffset.y}
          >
            <path
              d={`M ${SUBPYXL_PX} 0 L 0 0 0 ${SUBPYXL_PX}`}
              fill="none"
              stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.sub})`}
              strokeWidth={0.5}
              vectorEffect="non-scaling-stroke"
            />
          </pattern>
          <pattern
            id="grid-pyxl"
            width={PYXL_PX}
            height={PYXL_PX}
            patternUnits="userSpaceOnUse"
            x={originOffset.x}
            y={originOffset.y}
          >
            <path
              d={`M ${PYXL_PX} 0 L 0 0 0 ${PYXL_PX}`}
              fill="none"
              stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.pyxl})`}
              strokeWidth={0.9}
              vectorEffect="non-scaling-stroke"
            />
          </pattern>
          <pattern
            id="grid-megapyxl"
            width={MEGAPYXL_PX}
            height={MEGAPYXL_PX}
            patternUnits="userSpaceOnUse"
            x={originOffset.x}
            y={originOffset.y}
          >
            <path
              d={`M ${MEGAPYXL_PX} 0 L 0 0 0 ${MEGAPYXL_PX}`}
              fill="none"
              stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.mega})`}
              strokeWidth={1.35}
              vectorEffect="non-scaling-stroke"
            />
          </pattern>

          <radialGradient
            id="vitruvian-outer-dim-grad"
            gradientUnits="userSpaceOnUse"
            cx={originOffset.x}
            cy={originOffset.y}
            r={canons.vitruvianCircleRadius * 1.48}
          >
            <stop offset="0%" stopColor={stagePalette.vignetteHex} stopOpacity={0} />
            <stop offset="62%" stopColor={stagePalette.vignetteHex} stopOpacity={0} />
            <stop offset="82%" stopColor={stagePalette.vignetteHex} stopOpacity={darkMode ? 0.34 : 0.16} />
            <stop offset="100%" stopColor={stagePalette.vignetteHex} stopOpacity={darkMode ? 0.56 : 0.27} />
          </radialGradient>

          <radialGradient id="navel-backlight-outer" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor={darkMode ? '#FAF5FF' : '#FFFDF6'}
              stopOpacity={darkMode ? 0.25 : 0.94}
            />
            <stop
              offset="18%"
              stopColor={darkMode ? '#F3E8FF' : '#FFF9E8'}
              stopOpacity={darkMode ? 0.18 : 0.8}
            />
            <stop
              offset="38%"
              stopColor={darkMode ? '#E9D5FF' : '#FFF4D6'}
              stopOpacity={darkMode ? 0.11 : 0.54}
            />
            <stop
              offset="60%"
              stopColor={darkMode ? '#C084FC' : '#FDECC2'}
              stopOpacity={darkMode ? 0.055 : 0.28}
            />
            <stop
              offset="80%"
              stopColor={darkMode ? '#A855F7' : '#F8E3B2'}
              stopOpacity={darkMode ? 0.02 : 0.1}
            />
            <stop
              offset="93%"
              stopColor={darkMode ? '#9333EA' : '#F6E0AD'}
              stopOpacity={darkMode ? 0.005 : 0.025}
            />
            <stop
              offset="100%"
              stopColor={darkMode ? '#9333EA' : '#F6E0AD'}
              stopOpacity={0}
            />
          </radialGradient>

          <radialGradient id="navel-backlight-core" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor="#FFFFFF"
              stopOpacity={darkMode ? 0.26 : 0.9}
            />
            <stop
              offset="28%"
              stopColor={darkMode ? '#F3E8FF' : '#FFFAED'}
              stopOpacity={darkMode ? 0.14 : 0.62}
            />
            <stop
              offset="62%"
              stopColor={darkMode ? '#D8B4FE' : '#FDF1CE'}
              stopOpacity={darkMode ? 0.05 : 0.24}
            />
            <stop
              offset="88%"
              stopColor={darkMode ? '#C084FC' : '#FDECC0'}
              stopOpacity={darkMode ? 0.012 : 0.05}
            />
            <stop
              offset="100%"
              stopColor={darkMode ? '#C084FC' : '#FDECC0'}
              stopOpacity={0}
            />
          </radialGradient>
          <linearGradient
            id="faceplate-navel-cone"
            gradientUnits="userSpaceOnUse"
            x1={spotlightBeam.origin.x}
            y1={spotlightBeam.origin.y}
            x2={faceplateSpotlightTarget.x}
            y2={faceplateSpotlightTarget.y}
          >
            <stop offset="0%" stopColor="#9333EA" stopOpacity="0.24" />
            <stop offset="28%" stopColor="#22C55E" stopOpacity="0.29" />
            <stop offset="68%" stopColor="#4ADE80" stopOpacity="0.26" />
            <stop offset="84%" stopColor="#4ADE80" stopOpacity="0.11" />
            <stop offset="100%" stopColor="#4ADE80" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="energy-burst-core-grad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ECFDF5" stopOpacity="0.98" />
            <stop offset="38%" stopColor="#86EFAC" stopOpacity="0.86" />
            <stop offset="76%" stopColor="#22C55E" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#16A34A" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="energy-burst-outer-grad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#A7F3D0" stopOpacity="0.62" />
            <stop offset="45%" stopColor="#34D399" stopOpacity="0.48" />
            <stop offset="80%" stopColor="#059669" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#047857" stopOpacity="0" />
          </radialGradient>
          <filter id="spotlight-feather" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation={spotlightBeam.originRadiusPx * 0.65} />
          </filter>
          <filter id="sense-orb-soft-focus" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation={6} />
          </filter>
          <radialGradient id="sense-orb-core-grad" cx="43%" cy="42%" r="56%">
            <stop offset="0%" stopColor="#86EFAC" stopOpacity="0.82" />
            <stop offset="45%" stopColor="#4ADE80" stopOpacity="0.70" />
            <stop offset="74%" stopColor="#34D399" stopOpacity="0.40" />
            <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sense-orb-ink-dot">
            <stop offset="0%" stopColor="#30113F" stopOpacity="0.85" />
            <stop offset="35%" stopColor="#3F2054" stopOpacity="0.58" />
            <stop offset="100%" stopColor="#3F2054" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sense-orb-gleam" cx="36%" cy="27%" r="39%">
            <stop offset="0%" stopColor="#ECFDF5" stopOpacity="0.8" />
            <stop offset="36%" stopColor="#BBF7D0" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#BBF7D0" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sense-orb-halo-grad">
            <stop offset="0%" stopColor="#4ADE80" stopOpacity="0.46" />
            <stop offset="55%" stopColor="#4ADE80" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#4ADE80" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="finger-laser-dot-grad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
            <stop offset="28%" stopColor="#4ADE80" stopOpacity="0.9" />
            <stop offset="62%" stopColor="#22C55E" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#16A34A" stopOpacity="0" />
          </radialGradient>
        </defs>

        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {/* Endless proportional light ink grid layers */}
          {legacyModel && grid.showSubpyxl && (
            <rect
              x={endlessBounds.minX}
              y={endlessBounds.minY}
              width={endlessBounds.width}
              height={endlessBounds.height}
              fill="url(#grid-subpyxl)"
              opacity={subpyxlZoomOpacity}
              pointerEvents="none"
            />
          )}
          {legacyModel && grid.showPyxl && (
            <rect
              x={endlessBounds.minX}
              y={endlessBounds.minY}
              width={endlessBounds.width}
              height={endlessBounds.height}
              fill="url(#grid-pyxl)"
              pointerEvents="none"
            />
          )}
          {legacyModel && grid.showMegapyxl && (
            <rect
              x={endlessBounds.minX}
              y={endlessBounds.minY}
              width={endlessBounds.width}
              height={endlessBounds.height}
              fill="url(#grid-megapyxl)"
              pointerEvents="none"
            />
          )}

          {/* Symmetrical X / Y Datum Axes & Optical Center Reticle */}
          <g pointerEvents="none">
            <line
              x1={originOffset.x}
              y1={endlessBounds.minY - 1200}
              x2={originOffset.x}
              y2={endlessBounds.maxY + 1200}
              stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.axis})`}
              strokeWidth={1.1}
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={endlessBounds.minX - 1200}
              y1={originOffset.y}
              x2={endlessBounds.maxX + 1200}
              y2={originOffset.y}
              stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.axis})`}
              strokeWidth={1.1}
              vectorEffect="non-scaling-stroke"
            />
            <g transform={`translate(${originOffset.x}, ${originOffset.y}) scale(${1 / zoom})`}>
              <circle
                r={7}
                fill="none"
                stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.axis + 0.18})`}
                strokeWidth={1.1}
              />
              <circle r={1.8} fill={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.axis + 0.3})`} />
            </g>
          </g>

          {/* Backlit Cover Paper: Navel-Centered Halo (absorbs cleanly into faceplate radius) + Outer Dim */}
          {legacyModel && isCover && (
            <>
              <g
                data-navel-halo="true"
                data-halo-scale={haloAbsorption.scale.toFixed(4)}
                pointerEvents="none"
                opacity={haloAbsorption.opacity}
                transform={`translate(${haloAbsorption.center.x.toFixed(2)}, ${haloAbsorption.center.y.toFixed(2)}) scale(${haloAbsorption.scale.toFixed(4)}) translate(${-navelCenter.x.toFixed(2)}, ${-navelCenter.y.toFixed(2)})`}
              >
                <circle
                  cx={navelCenter.x}
                  cy={navelCenter.y}
                  r={outerHaloRadiusPx}
                  fill="url(#navel-backlight-outer)"
                />
                <circle
                  cx={navelCenter.x}
                  cy={navelCenter.y}
                  r={canons.headUnitPx * 3.4}
                  fill="url(#navel-backlight-core)"
                />
                {haloAbsorption.rimOpacity > 0.02 && (
                  <circle
                    cx={navelCenter.x}
                    cy={navelCenter.y}
                    r={outerHaloRadiusPx * 0.72}
                    fill="none"
                    stroke="#86EFAC"
                    strokeOpacity={haloAbsorption.rimOpacity * 0.65}
                    strokeWidth={6}
                  />
                )}
              </g>
              <rect
                data-vitruvian-dim="true"
                x={endlessBounds.minX}
                y={endlessBounds.minY}
                width={endlessBounds.width}
                height={endlessBounds.height}
                fill="url(#vitruvian-outer-dim-grad)"
                pointerEvents="none"
              />
            </>
          )}

          {/* Proportional Working Square */}
          {legacyModel && grid.showWorkingSquare && (
            <g pointerEvents="none">
              <rect
                x={wsX}
                y={wsY}
                width={canons.workingSquareSidePx}
                height={canons.workingSquareSidePx}
                fill="none"
                stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.guide})`}
                strokeWidth={1.1}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={wsX}
                y1={wsY}
                x2={wsX + canons.workingSquareSidePx}
                y2={wsY + canons.workingSquareSidePx}
                stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.guide * 0.42})`}
                strokeWidth={0.75}
                strokeDasharray="4 6"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={wsX + canons.workingSquareSidePx}
                y1={wsY}
                x2={wsX}
                y2={wsY + canons.workingSquareSidePx}
                stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.guide * 0.42})`}
                strokeWidth={0.75}
                strokeDasharray="4 6"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}

          {/* Vitruvian Classical Circle & Square Overlay */}
          {legacyModel && grid.showVitruvianGuide && (
            <g pointerEvents="none">
              <rect
                x={originOffset.x - canons.vitruvianSquareWidth / 2}
                y={originOffset.y - canons.vitruvianSquareHeight / 2}
                width={canons.vitruvianSquareWidth}
                height={canons.vitruvianSquareHeight}
                fill="none"
                stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.guide})`}
                strokeWidth={1.1}
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={originOffset.x}
                cy={originOffset.y}
                r={canons.vitruvianCircleRadius}
                fill="none"
                stroke={`rgba(${inkRgb}, ${LIGHT_INK_OPACITY.guide})`}
                strokeWidth={1.1}
                strokeDasharray="5 5"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}

          {/* 8-Head Horizontal Proportional Ruled Bands */}
          {legacyModel && grid.showEightHeadGuide && (
            <g pointerEvents="none">
              {EIGHT_HEAD_INDICES.map((idx) => {
                const y = eightHeadTopY + idx * canons.headUnitPx;
                const halfBand = canons.vitruvianSquareWidth / 2;
                return (
                  <g key={`head-div-${idx}`}>
                    <line
                      x1={originOffset.x - halfBand}
                      y1={y}
                      x2={originOffset.x + halfBand}
                      y2={y}
                      stroke={`rgba(${inkRgb}, ${idx === 0 || idx === 8 ? 0.28 : 0.14})`}
                      strokeWidth={idx === 0 || idx === 8 ? 1.0 : 0.75}
                      strokeDasharray={idx === 4 ? undefined : '4 6'}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
            </g>
          )}

          <line
            x1={endlessBounds.minX}
            y1={activePressurePlateY}
            x2={endlessBounds.maxX}
            y2={activePressurePlateY}
            data-ground-line="true"
            data-pressure-plate="true"
            data-ground-y={activePressurePlateY}
            data-pressure-level={pressureLevel.toFixed(2)}
            data-weight-absorption={groundWeightAbsorption.toFixed(2)}
            data-weight-control-r={footRWeightPin.controlJoint}
            data-weight-control-l={footLWeightPin.controlJoint}
            data-grounded-foot-count={groundedFootCount}
            data-grounded-body-contact={groundedBodyContact ? 'true' : 'false'}
            data-foot-penetration={footPenetration}
            fill="none"
            stroke={
              groundedFootCount === 0
                ? stagePalette.groundAirborneHex
                : isGroundLineHovered
                ? stagePalette.groundHoverHex
                : stagePalette.groundHex
            }
            strokeOpacity={
              isGroundLineHovered ? 0.96 : groundedFootCount === 0 ? 0.9 : darkMode ? 0.88 : 0.72
            }
            strokeWidth={isGroundLineHovered ? 2.2 : 1.75}
            vectorEffect="non-scaling-stroke"
            pointerEvents="stroke"
            style={{ cursor: 'ns-resize' }}
            onPointerEnter={() => setIsGroundLineHovered(true)}
            onPointerLeave={() => setIsGroundLineHovered(false)}
            onPointerDown={beginPressurePlateDrag}
          >
            <title>{`Drag vertically to adjust ground · Height ${activePressurePlateY.toFixed(1)} · ${groundedFootCount} feet in contact`}</title>
          </line>

          {/* Persistent Pencil Strokes Saved Across Mode & Pose States */}
          {pencilStrokes.length > 0 && (
            <g data-pencil-strokes="true" pointerEvents="none">
              <defs>
                {pencilStrokes.map((stroke) => {
                  if (stroke.id !== activePencilStrokeIdRef.current) return null;
                  const p0 = stroke.points[0];
                  const pLast = stroke.points[stroke.points.length - 1];
                  const sameSpot = Math.hypot(pLast.x - p0.x, pLast.y - p0.y) < 1;
                  const displayStops = resolvePencilDisplayStops(
                    stroke.stops,
                    greyscaleMode,
                    true
                  );
                  return (
                    <linearGradient
                      key={`grad-${stroke.id}`}
                      id={`pencil-stroke-grad-${stroke.id}`}
                      gradientUnits="userSpaceOnUse"
                      x1={p0.x}
                      y1={p0.y}
                      x2={sameSpot ? p0.x + 1 : pLast.x}
                      y2={pLast.y}
                    >
                      <stop offset="0%" stopColor={displayStops[0]} />
                      <stop offset="50%" stopColor={displayStops[1]} />
                      <stop offset="100%" stopColor={displayStops[2]} />
                    </linearGradient>
                  );
                })}
              </defs>
              {pencilStrokes.map((stroke) => {
                const pathD = buildStrokePathD(stroke.points);
                const isActiveStroke = stroke.id === activePencilStrokeIdRef.current;
                const displayStops = resolvePencilDisplayStops(
                  stroke.stops,
                  greyscaleMode,
                  isActiveStroke
                );
                const settledStrokeColor = darkMode
                  ? stroke.side === 'L'
                    ? '#4ADE80'
                    : '#C084FC'
                  : resolvePlacedStrokeColor(stroke.side, greyscaleMode);
                const isBoldBrush = Boolean(stroke.isBold || stroke.side === 'face');
                return (
                  <path
                    key={stroke.id}
                    data-pencil-stroke-id={stroke.id}
                    data-pencil-stroke-side={stroke.side}
                    data-pencil-stroke-bold={isBoldBrush ? 'true' : 'false'}
                    data-pencil-stroke-settled={isActiveStroke ? 'false' : 'true'}
                    data-pencil-stroke-stops={displayStops.join(',')}
                    d={pathD}
                    fill="none"
                    stroke={
                      isActiveStroke
                        ? `url(#pencil-stroke-grad-${stroke.id})`
                        : settledStrokeColor
                    }
                    strokeWidth={
                      isBoldBrush
                        ? BOLD_LASER_VISION_STROKE_WIDTH
                        : STANDARD_PENCIL_STROKE_WIDTH
                    }
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeOpacity={0.94}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </g>
          )}

          {/* Dark, dim stage backdrop when faceplate spotlight emits; brightens cleanly once Y & N are spotted */}
          <rect
            data-stage-dim-backdrop="true"
            x={endlessBounds.minX}
            y={endlessBounds.minY}
            width={endlessBounds.width}
            height={endlessBounds.height}
            fill={forceStageLightsUp ? '#FAF5FF' : '#06020A'}
            opacity={forceStageLightsUp ? (darkMode ? 0.14 : 0.24) : spotlightBeam.stageDimOpacity}
            pointerEvents="none"
          />

          {/* 43-Joint Vitruvian Ink Mannequin */}
          <DigitalMannequin
            legacyModel={legacyModel}
            armature={armature}
            computedJoints={computedJoints}
            selectedJointId={selectedJointId}
            zoom={zoom}
            hitRadiusMultiplier={hitRadiusMultiplier}
            darkMode={darkMode}
            greyscaleMode={greyscaleMode}
            pencilMode={pencilMode}
            showDorsalSpines={showDorsalSpines}
            recoilFrame={recoilFrame}
            isPanning={dragState?.type === 'pan'}
            isMotionActive={isMotionActive}
            isPosing={Boolean(dragState) || isPoseTransitioning}
            suppressHeavyFilter={suppressHeavyFilter}
            poseEnergy={currentPoseEnergy.normalized}
            poseEnergyCentroid={currentPoseEnergy.centroid}
            isFaceplateActive={isFaceplateActive}
            activeLaserSide={activeLaserSide}
            faceplateGazeTarget={
              isFaceplateActive || spotlightPhaseState.shootProgress > 0.02
                ? activeGazeTarget
                : null
            }
            isCursorStopped={isCursorStopped}
            onPointerDownJoint={handlePointerDownJoint}
            onPointerDownBone={handlePointerDownBone}
            onPointerDownHipToggle={handlePointerDownHipToggle}
            onPointerDownArmSwivel={handlePointerDownArmSwivel}
            onPointerDownNeckCollarMagnet={beginNeckCollarMagnetDrag}
            onResetNeckCollarMagnet={resetNeckCollarMagnet}
            onPointerDownShoulderSwivelMagnet={beginShoulderSwivelMagnetDrag}
            onResetShoulderSwivelMagnet={resetShoulderSwivelMagnet}
            onPointerDownTorso={beginTorsoBalanceDrag}
            onHoverJoint={(id) => {
              setHoveredStageJointId(id);
              onHoverJoint?.(id);
            }}
            faceplateLightProgress={faceplateLightProgress}
            faceplateAbsorbProgress={spotlightPhaseState.absorbProgress}
            faceplateShootProgress={spotlightPhaseState.shootProgress}
            faceplateProjectile={fireballVisual}
            faceplateChargeLock={faceplateChargeLock}
            faceplateScreenDim={screenDimMix}
          />
          {energyBurstVisual?.active && (
            <g
              data-energy-burst-ball="true"
              data-burst-progress={energyBurstVisual.progress.toFixed(3)}
              transform={`translate(${energyBurstVisual.center.x.toFixed(2)}, ${energyBurstVisual.center.y.toFixed(2)})`}
              pointerEvents="none"
              style={{ mixBlendMode: darkMode ? 'screen' : 'normal' }}
            >
{legacyModel ? <>
              <circle
                r={energyBurstVisual.shockwaveRadiusPx}
                fill="none"
                stroke="#6EE7B7"
                strokeOpacity={energyBurstVisual.shockwaveOpacity}
                strokeWidth={2.2}
                vectorEffect="non-scaling-stroke"
              />
              <circle
                r={energyBurstVisual.outerRadiusPx}
                fill="url(#energy-burst-outer-grad)"
                opacity={energyBurstVisual.outerOpacity}
              />
              <circle
                r={energyBurstVisual.coreRadiusPx}
                fill="url(#energy-burst-core-grad)"
                opacity={energyBurstVisual.coreOpacity}
              />
              {energyBurstVisual.particles.map((pt, idx) => (
                <circle
                  key={idx}
                  cx={Math.cos(pt.angleRad) * pt.distPx}
                  cy={Math.sin(pt.angleRad) * pt.distPx}
                  r={pt.radiusPx}
                  fill="#A7F3D0"
                  fillOpacity={pt.opacity}
                />
              ))}

</> : <TracedJointEffect source="5" radius={energyBurstVisual.coreRadiusPx} opacity={energyBurstVisual.coreOpacity} darkMode={darkMode} greyscaleMode={greyscaleMode} />}
            </g>
          )}
          {faceplateChargeLock > 0.02 && !fireballVisual?.active && (() => {
            const lockEased = smoothstep01(faceplateChargeLock);
            const locked = faceplateChargeLock >= 0.85;
            const aim = activeGazeTarget ?? fallbackSpotlightTarget;
            const aimDx = aim.x - computedJoints.lip.x;
            const aimDy = aim.y - computedJoints.lip.y;
            const aimDist = Math.hypot(aimDx, aimDy);
            const aimAngleDeg = aimDist > 1e-3 ? (Math.atan2(aimDy, aimDx) * 180) / Math.PI : 0;
            const ringR = faceplateRadiusPx * (2.2 - 1.02 * lockEased);
            const spinDeg = aimAngleDeg + (1 - lockEased) * 44;
            const baseLockColor = locked
              ? darkMode || greyscaleMode
                ? '#C084FC'
                : '#22C55E'
              : darkMode || greyscaleMode
              ? '#A855F7'
              : '#467C59';
            const lockColor = blendHexColors(baseLockColor, '#FFFFFF', screenDimMix);
            return (
              <g
                data-faceplate-lock-in="true"
                data-faceplate-locked={locked ? 'true' : 'false'}
                data-lock-progress={faceplateChargeLock.toFixed(2)}
                pointerEvents="none"
              >
                <g transform={`translate(${computedJoints.lip.x.toFixed(2)}, ${computedJoints.lip.y.toFixed(2)}) rotate(${spinDeg.toFixed(1)})`}>
                  {[0, 90, 180, 270].map((deg) => {
                    const a1 = ((deg - 24) * Math.PI) / 180;
                    const a2 = ((deg + 24) * Math.PI) / 180;
                    const x1 = Math.cos(a1) * ringR;
                    const y1 = Math.sin(a1) * ringR;
                    const x2 = Math.cos(a2) * ringR;
                    const y2 = Math.sin(a2) * ringR;
                    const tickX = Math.cos((deg * Math.PI) / 180) * (ringR + 6);
                    const tickY = Math.sin((deg * Math.PI) / 180) * (ringR + 6);
                    const innerX = Math.cos((deg * Math.PI) / 180) * (ringR - 3);
                    const innerY = Math.sin((deg * Math.PI) / 180) * (ringR - 3);
                    return (
                      <g key={deg}>
                        <path
                          d={`M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${ringR.toFixed(2)} ${ringR.toFixed(2)} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`}
                          fill="none"
                          stroke={lockColor}
                          strokeWidth={locked ? 2.4 : 1.7}
                          strokeOpacity={0.35 + 0.6 * lockEased}
                          strokeLinecap="round"
                          vectorEffect="non-scaling-stroke"
                        />
                        <line
                          x1={innerX.toFixed(2)}
                          y1={innerY.toFixed(2)}
                          x2={tickX.toFixed(2)}
                          y2={tickY.toFixed(2)}
                          stroke={lockColor}
                          strokeWidth={locked ? 2 : 1.3}
                          strokeOpacity={0.35 + 0.65 * lockEased}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}
                  <circle
                    r={(faceplateRadiusPx * (1.06 + 0.14 * (1 - lockEased))).toFixed(2)}
                    fill="none"
                    stroke={lockColor}
                    strokeWidth={locked ? 1.8 : 1.1}
                    strokeDasharray={locked ? undefined : '4 4'}
                    strokeOpacity={0.28 + 0.62 * lockEased}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
                {aimDist > faceplateRadiusPx * 1.1 && (
                  <line
                    x1={spotlightOriginOuter.x}
                    y1={spotlightOriginOuter.y}
                    x2={aim.x}
                    y2={aim.y}
                    stroke={lockColor}
                    strokeWidth={locked ? 1.8 : 1.2}
                    strokeDasharray="6 5"
                    strokeOpacity={0.25 + 0.5 * lockEased}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })()}
          {legacyModel && spotlightPhaseState.shootProgress > 0.005 && spotlightBeam.pathD && (
            <g data-sense-spotlight-2d="true" pointerEvents="none">
              <path
                data-faceplate-light-cone="true"
                d={spotlightBeam.pathD}
                fill="url(#faceplate-navel-cone)"
                filter="url(#spotlight-feather)"
                opacity={smoothstep01(spotlightPhaseState.shootProgress) * 0.92}
              />
              {/* Uncut complementary Origin Circle at outer face point */}
              <circle
                data-spotlight-origin-circle="true"
                cx={spotlightBeam.origin.x}
                cy={spotlightBeam.origin.y}
                r={spotlightBeam.originRadiusPx}
                fill={spotlightBeam.originComplementaryHex}
                fillOpacity={smoothstep01(spotlightPhaseState.shootProgress) * 0.62}
                stroke={blendHexColors('#C084FC', '#FFFFFF', screenDimMix)}
                strokeOpacity={smoothstep01(spotlightPhaseState.shootProgress) * 0.92}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
          {fireballVisual?.active && (
            <g
              data-sense-orb="true"
              data-spotlight-fireball="true"
              data-orb-progress={fireballVisual.progress.toFixed(3)}
              data-orb-x={fireballVisual.head.x.toFixed(1)}
              data-orb-y={fireballVisual.head.y.toFixed(1)}
              pointerEvents="none"
            >
              {fireballVisual.impactRingOpacity > 0.01 && (
                <circle
                  data-faceplate-bounce-ring="true"
                  cx={fireballVisual.target.x}
                  cy={fireballVisual.target.y}
                  r={fireballVisual.impactRingRadiusPx}
                  fill="none"
                  stroke={darkMode || greyscaleMode ? '#C084FC' : '#22C55E'}
                  strokeOpacity={fireballVisual.impactRingOpacity}
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          )}
          {activeLaserBeams.map((beam) => {
            const pencilStops = getPencilPaletteForSide(beam.side);
            const isPencilBeam = pencilMode;
            const beamDist = Math.hypot(beam.end.x - beam.start.x, beam.end.y - beam.start.y);
            const pencilGradId = `active-pencil-beam-grad-${beam.side}`;
            const ticks = isPencilBeam ? [] : computeMeasuringTapeTicks(beam.start, beam.end);
            return (
              <g
                key={`laser-${beam.side}`}
                data-finger-laser="true"
                data-finger-laser-side={beam.side}
                data-pencil-beam={isPencilBeam ? 'true' : 'false'}
                opacity={isPencilBeam && pencilLifted ? 0.33 : 1}
                data-pencil-stops={isPencilBeam ? pencilStops.join(',') : undefined}
                pointerEvents="none"
              >
                {isPencilBeam && (
                  <defs>
                    <linearGradient
                      id={pencilGradId}
                      gradientUnits="userSpaceOnUse"
                      x1={beam.start.x}
                      y1={beam.start.y}
                      x2={beamDist < 1 ? beam.start.x + 1 : beam.end.x}
                      y2={beam.end.y}
                    >
                      <stop offset="0%" stopColor={pencilStops[0]} />
                      <stop offset="50%" stopColor={pencilStops[1]} />
                      <stop offset="100%" stopColor={pencilStops[2]} />
                    </linearGradient>
                  </defs>
                )}
                {fingerLaserVisual?.ripplePathD && fingerLaserVisual.side === beam.side && (
                  <path
                    data-finger-laser-recoil="true"
                    d={fingerLaserVisual.ripplePathD}
                    fill="none"
                    stroke={isPencilBeam ? pencilStops[1] : '#BBF7D0'}
                    strokeOpacity={fingerLaserVisual.phase === 'retracting' ? 0.9 : 0.45}
                    strokeWidth={Math.max(2, (fingerLaserVisual.rippleAmp ?? 0) * 0.16)}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <line
                  data-finger-laser-beam="true"
                  x1={beam.start.x}
                  y1={beam.start.y}
                  x2={beam.end.x}
                  y2={beam.end.y}
                  stroke={isPencilBeam ? `url(#${pencilGradId})` : '#22C55E'}
                  strokeOpacity={isPencilBeam ? 0.65 : 0.38}
                  strokeWidth={isPencilBeam ? 3.1 : 4.2}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={beam.start.x}
                  y1={beam.start.y}
                  x2={beam.end.x}
                  y2={beam.end.y}
                  stroke={isPencilBeam ? `url(#${pencilGradId})` : '#ECFDF5'}
                  strokeOpacity={0.98}
                  strokeWidth={isPencilBeam ? 1.3 : 1.35}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                {ticks.map((tick, idx) => (
                  <line
                    key={`tick-${idx}`}
                    x1={tick.x1}
                    y1={tick.y1}
                    x2={tick.x2}
                    y2={tick.y2}
                    stroke="#86EFAC"
                    strokeOpacity={tick.isMajor ? 0.75 : 0.45}
                    strokeWidth={tick.isMajor ? 1.4 : 0.8}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {beam.dotOpacity > 0.02 && (
                <g
                  data-finger-laser-dot="true"
                  transform={`translate(${beam.end.x.toFixed(2)}, ${beam.end.y.toFixed(2)}) scale(${1 / Math.max(0.65, zoom)})`}
                  opacity={beam.dotOpacity}
                >
{legacyModel ? <>
                  <circle
                    r={9.5}
                    fill={isPencilBeam ? pencilStops[0] : 'url(#finger-laser-dot-grad)'}
                    fillOpacity={isPencilBeam ? 0.34 : 1}
                  />
                  <circle
                    r={3.4}
                    fill={isPencilBeam ? pencilStops[1] : '#16A34A'}
                    fillOpacity={0.96}
                    stroke={isPencilBeam ? pencilStops[2] : undefined}
                    strokeWidth={isPencilBeam ? 1.2 : 0}
                  />
                  {dwellBurnState?.active ? (
                    <circle
                      data-laser-dwell-burn="true"
                      data-dwell-mode={dwellBurnState.mode}
                      r={2.5}
                      fill={dwellBurnState.centerColorHex}
                      style={
                        dwellBurnState.mode === 'oversaturate'
                          ? { filter: 'saturate(3.4) brightness(1.3)' }
                          : { mixBlendMode: 'difference' }
                      }
                    />
                  ) : (
                    <>
                      <circle r={1.8} fill={isPencilBeam ? pencilStops[0] : '#4ADE80'} />
                      <circle r={0.95} fill="#FFFFFF" />
                    </>
                  )}

</> : <TracedJointEffect source="5" radius={3.4} darkMode={darkMode} greyscaleMode={greyscaleMode} />}
                </g>
              )}
            </g>
          );
        })}
          {legacyModel && fingerGunsMode &&
            (['R', 'L'] as const).map((side) => {
              const thumbId: 'thumbR' | 'thumbL' = side === 'R' ? 'thumbR' : 'thumbL';
              const fingerId: 'fingerR' | 'fingerL' = side === 'R' ? 'fingerR' : 'fingerL';
              const thumbTipId: JointId = side === 'R' ? 'thumbTipR' : 'thumbTipL';
              const thumbJoint = computedJoints[thumbId];
              const fingerJoint = computedJoints[fingerId];
              const thumbLocal = armature.joints[thumbId]?.localAngle ?? 0;
              const fingerLocal = armature.joints[fingerId]?.localAngle ?? 0;
              const cockedDeg = getThumbCockedDeg(side, thumbLocal, fingerLocal);
              const isHoveringThumb =
                hoveredStageJointId === thumbId ||
                hoveredStageJointId === thumbTipId ||
                (dragState?.type === 'fk_rotate' && dragState.targetJointId === thumbId);
              if (cockedDeg <= -4 && !isHoveringThumb) return null;
              const arcR = 32;
              const baseRad = (fingerJoint.worldAngle * Math.PI) / 180;
              const sign = side === 'R' ? 1 : -1;
              return (
                <g
                  key={`revolver-hammer-arc-${side}`}
                  data-revolver-hammer-arc={side}
                  data-hammer-cocked-deg={cockedDeg.toFixed(1)}
                  pointerEvents="none"
                >
                  {REVOLVER_HAMMER_NOTCHES_DEG.map((notchDeg, idx) => {
                    const rad = baseRad + sign * ((notchDeg * Math.PI) / 180);
                    const x1 = thumbJoint.x + Math.cos(rad) * (arcR - 3.5);
                    const y1 = thumbJoint.y + Math.sin(rad) * (arcR - 3.5);
                    const x2 = thumbJoint.x + Math.cos(rad) * (arcR + 3.5);
                    const y2 = thumbJoint.y + Math.sin(rad) * (arcR + 3.5);
                    const isEngaged = cockedDeg >= notchDeg - 6;
                    return (
                      <line
                        key={`notch-${side}-${idx}`}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={
                          isEngaged
                            ? '#A855F7'
                            : darkMode
                            ? '#D8B4FE'
                            : '#16A34A'
                        }
                        strokeOpacity={isEngaged ? 0.96 : 0.45}
                        strokeWidth={isEngaged ? 2.4 : 1.4}
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </g>
              );
            })}
          {gunShotEffects.map((shot) => {
            const elapsedMs = Math.max(0, performance.now() - shot.createdAtMs);
            const smokeProgress = Math.min(1, elapsedMs / GUN_SMOKE_DURATION_MS);
            const flashVisible = !shot.dryFire && elapsedMs <= ONE_FRAME_FLASH_MS * 2.5;
            const flashFade = flashVisible
              ? Math.max(0.25, 1 - elapsedMs / (ONE_FRAME_FLASH_MS * 2.5))
              : 0;
            const smokeFade = Math.pow(Math.max(0, 1 - smokeProgress), 1.35);
            const dryFade = Math.max(0, 1 - elapsedMs / GUN_SMOKE_DURATION_MS);
            const angleDeg = (Math.atan2(shot.aimDir.y, shot.aimDir.x) * 180) / Math.PI;
            if (!legacyModel) return <g key={shot.id} data-finger-gun-shot={shot.side}
              data-dry-fire={shot.dryFire ? 'true' : 'false'} pointerEvents="none">
              {!shot.dryFire && <TracedJointEffect x={shot.goldenTarget.x} y={shot.goldenTarget.y}
                radius={4.5} opacity={smokeFade} darkMode={darkMode} greyscaleMode={greyscaleMode} />}
            </g>;

            return (
              <g
                key={shot.id}
                data-finger-gun-shot={shot.side}
                data-dry-fire={shot.dryFire ? 'true' : 'false'}
                pointerEvents="none"
              >
                {flashVisible && (
                  <>
                    <line
                      x1={shot.muzzle.x}
                      y1={shot.muzzle.y}
                      x2={shot.goldenTarget.x}
                      y2={shot.goldenTarget.y}
                      stroke="#F59E0B"
                      strokeOpacity={0.78 * flashFade}
                      strokeWidth={3.2}
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={shot.muzzle.x}
                      y1={shot.muzzle.y}
                      x2={shot.goldenTarget.x}
                      y2={shot.goldenTarget.y}
                      stroke="#FEF08A"
                      strokeOpacity={0.96 * flashFade}
                      strokeWidth={1.35}
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <g
                      transform={`translate(${shot.muzzle.x.toFixed(2)}, ${shot.muzzle.y.toFixed(2)}) rotate(${angleDeg.toFixed(1)})`}
                      opacity={flashFade}
                    >
                      <polygon
                        points="0,-5 18,0 0,5 7,12 -3,3 -10,0 -3,-3 7,-12"
                        fill="#FEF08A"
                        stroke="#F59E0B"
                        strokeWidth={1.1}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                    <g
                      transform={`translate(${shot.goldenTarget.x.toFixed(2)}, ${shot.goldenTarget.y.toFixed(2)})`}
                      opacity={flashFade}
                    >
                      <circle r={11 * flashFade + 3} fill="#F59E0B" fillOpacity={0.34} />
                      <circle r={4.5} fill="#FEF08A" fillOpacity={0.95} />
                    </g>
                  </>
                )}
                {shot.particles.map((p: GunSmokeParticle) => (
                  <path
                    key={p.id}
                    d={p.inkBlotPathD}
                    transform={`translate(${p.x.toFixed(2)}, ${p.y.toFixed(2)}) rotate(${p.rotationDeg.toFixed(1)}) scale(${p.radius.toFixed(2)})`}
                    fill={p.colorHex}
                    fillOpacity={Math.max(0, Math.min(1, p.baseOpacity * smokeFade))}
                  />
                ))}
                {shot.dryFire && (
                  <text
                    x={shot.muzzle.x}
                    y={shot.muzzle.y - 14 - elapsedMs * 0.04}
                    textAnchor="middle"
                    fill={darkMode ? '#FCA5A5' : '#DC2626'}
                    fillOpacity={dryFade}
                    fontSize={11 / Math.max(0.6, zoom)}
                    fontWeight={700}
                    style={{ fontFamily: 'monospace' }}
                  >
                    EMPTY · RELOAD
                  </text>
                )}
              </g>
            );
          })}
          {activeBrushLaser && (
            <g data-face-brush-laser="true" opacity={pencilLifted ? 0.33 : 1} pointerEvents="none">
              <defs>
                <linearGradient
                  id="face-brush-laser-grad"
                  gradientUnits="userSpaceOnUse"
                  x1={activeBrushLaser.pin.x}
                  y1={activeBrushLaser.pin.y}
                  x2={
                    Math.hypot(
                      activeBrushLaser.cursor.x - activeBrushLaser.pin.x,
                      activeBrushLaser.cursor.y - activeBrushLaser.pin.y
                    ) < 1
                      ? activeBrushLaser.pin.x + 1
                      : activeBrushLaser.cursor.x
                  }
                  y2={activeBrushLaser.cursor.y}
                >
                  <stop offset="0%" stopColor={PENCIL_LASER_VISION_STOPS[0]} />
                  <stop offset="50%" stopColor={PENCIL_LASER_VISION_STOPS[1]} />
                  <stop offset="100%" stopColor={PENCIL_LASER_VISION_STOPS[2]} />
                </linearGradient>
              </defs>
              <line
                data-brush-laser-glow="true"
                x1={activeBrushLaser.pin.x}
                y1={activeBrushLaser.pin.y}
                x2={activeBrushLaser.cursor.x}
                y2={activeBrushLaser.cursor.y}
                stroke="url(#face-brush-laser-grad)"
                strokeOpacity={0.72}
                strokeWidth={6.2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <line
                data-brush-laser-core="true"
                x1={activeBrushLaser.pin.x}
                y1={activeBrushLaser.pin.y}
                x2={activeBrushLaser.cursor.x}
                y2={activeBrushLaser.cursor.y}
                stroke="url(#face-brush-laser-grad)"
                strokeOpacity={0.98}
                strokeWidth={2.6}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              {legacyModel ? <>
              <circle
                data-vitruvian-pin-anchor="true"
                cx={activeBrushLaser.pin.x}
                cy={activeBrushLaser.pin.y}
                r={6.5 / Math.max(0.45, zoom)}
                fill="#9333EA"
                fillOpacity={0.86}
                stroke="#F3E8FF"
                strokeWidth={1.6}
                vectorEffect="non-scaling-stroke"
              />
              <g
                data-face-brush-dot="true"
                transform={`translate(${activeBrushLaser.cursor.x.toFixed(2)}, ${activeBrushLaser.cursor.y.toFixed(2)}) scale(${1 / Math.max(0.65, zoom)})`}
              >
                <circle r={11.5} fill={PENCIL_LASER_VISION_STOPS[0]} fillOpacity={0.36} />
                <circle
                  r={4.6}
                  fill={PENCIL_LASER_VISION_STOPS[1]}
                  fillOpacity={0.96}
                  stroke={PENCIL_LASER_VISION_STOPS[2]}
                  strokeWidth={1.4}
                />
                <circle r={1.6} fill="#FFFFFF" />
              </g>
              </> : <TracedJointEffect x={activeBrushLaser.cursor.x} y={activeBrushLaser.cursor.y}
                radius={4.6 / Math.max(.65,zoom)} darkMode={darkMode} greyscaleMode={greyscaleMode} />}
            </g>
          )}
          {legacyModel && activePinVisual && !activeBrushLaser && (
            <g data-calibration-tether="true" pointerEvents="none">
              <line
                data-calibration-line="true"
                x1={activePinVisual.pin.x}
                y1={activePinVisual.pin.y}
                x2={activePinVisual.cursor.x}
                y2={activePinVisual.cursor.y}
                stroke="#A855F7"
                strokeOpacity={0.44}
                strokeWidth={1.7}
                strokeDasharray="5 5"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                data-vitruvian-pin-anchor="true"
                cx={activePinVisual.pin.x}
                cy={activePinVisual.pin.y}
                r={5.5 / Math.max(0.45, zoom)}
                fill="#9333EA"
                fillOpacity={0.78}
                stroke="#D8B4FE"
                strokeWidth={1.4}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
          {worldOverlay}
          {isCursorHiddenForIK && activePlusWorld && (
            <g
              data-ik-green-plus="true"
              data-secondary-aim-cursor={activePinVisual ? 'true' : undefined}
              transform={`translate(${activePlusWorld.x}, ${activePlusWorld.y}) scale(${1 / zoom})`}
              pointerEvents="none"
            >
              <path
                d="M -7 0 H 7 M 0 -7 V 7"
                fill="none"
                stroke={
                  activePinVisual
                    ? '#9333EA'
                    : pencilMode && dragState?.type === 'finger_laser'
                    ? getPencilPaletteForSide(dragState.side)[0]
                    : darkMode
                    ? '#86EFAC'
                    : '#16A34A'
                }
                strokeWidth={2}
                strokeLinecap="square"
              />
            </g>
          )}
        </g>
      </svg>

      {/* Symmetrical Scan-Edge Stage Border */}
      {legacyModel && <ScanBorderLayer
        vw={viewportSize.width}
        vh={viewportSize.height}
        substrate={meta.substrate}
        darkMode={darkMode}
        greyscaleMode={greyscaleMode}
        canvasFilterCss={stagePalette.canvasFilterCss}
        turnAnim={null}
      />}
    </div>
  );
});
