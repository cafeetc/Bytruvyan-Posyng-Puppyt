import { useAnimationTable } from './film/AnimationTable';
import { usePuppetSession } from './interaction/usePuppetSession';
import { JourneyOverlay, PuppetControls } from './components/JourneyOverlay';
import { TaffyEngine } from './components/TaffyEngine';
import { useViewportSensor } from './utils/viewportSensor';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
} from 'react';
import {
  Contrast,
  Crosshair,
  Eraser,
  Film,
  HelpCircle,
  Maximize2,
  Minus,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import {
  BookStageCanvas,
  DragEndReleaseInfo,
  DualLaserVisualState,
  FingerLaserVisualState,
  ProjectionTelemetry,
} from './components/BookStageCanvas';
import {
  FirstScreenStageSvgOverlay,
  IntroStage,
} from './components/FirstScreenIntro';
import { JOINT_SPEC_MAP } from './data/digitalRig';
import {
  DEFAULT_CANVAS_ORIGIN,
  PoseEngineSnapshot,
  createPoseEngine,
} from './engine/PoseEngine';
import { GridConfig, PageId } from './types/canvas';
import { ArmatureState, JointId, Point2D, RigSystemsConfig } from './types/rig';
import {
  DEFAULT_POSE_TRANSITION_MS,
  DEFAULT_TOGGLE_TRANSITION_MS,
  ELASTI_HOSE_TRANSITION_MS,
  TransitionEasing,
  computeArmature,
  computePoseTransitionFrame,
  createPosePreset,
  hasArmaturePoseDelta,
  interpolateArmatures,
  solveFingerLaserPointIK,
  pullFaceplateToward,
} from './utils/kinematics';
import {
  PROJECT_FRAME_MS,
  SIM_FRAMES_PER_PROJECTED,
  SIM_FRAME_MS,
  EnergyBurstVisualFrame,
  FACE_CANNON_FRAME_DURATION_MS,
  FACE_CANNON_TOTAL_FRAMES,
  FINGER_LASER_RELEASE_DURATION_MS,
  FINGER_LASER_TOTAL_FRAMES,
  PoseFrame60,
  computeEnergyBurstVisualFrame,
  computeFaceCannonRecoilFrame,
  computeFingerLaserReleaseFrame,
  computeTapeRipplePath,
  computePoseEnergy,
  evaluateBurstCorrectionFrame,
  faceCannonFrame,
  selectStrongestPoseFromWindow,
} from './utils/frameProjection';
import {
  FACEPLATE_ZOOM_TRANSITION_MS,
  INTRO_FACEPLATE_THRESHOLD_PX,
  IntroChoice,
  NameOptimizationStep,
  PLANQUETTE_IDLE_COMMIT_MS,
  TARGET_OPTIMIZED_NAME,
  buildNameOptimizationSteps,
  canEnterNameArc,
  canSelectIntroChoice,
  computeFaceplateZoomCamera,
  computeHandCalibrationTargets,
  computeIntroCamera,
  computeWelcomeCamera,
  computePlanquetteArc,
  computePlanquetteCamera,
  evaluateFaceplateChoice,
  hitTestPlanquetteArc,
  resolveFaceplateTargetChoice,
  WELCOME_TRANSITION_MS,
} from './utils/introFraming';
import {
  DEFAULT_STAGE_ZOOM,
  PYXL_PX,
  computeSymmetricalCenterPan,
  computeSymmetricalFitZoom,
  formatSignedNum,
} from './utils/proportions';
import { deserializePose, serializeLottiePose, serializePose } from './utils/poseSerialization';
import {
  CustomSnapbackTarget,
  captureSnapbackTarget,
  isTPoseActiveOnScreen,
  resolveSnapbackDestination,
} from './utils/snapback';
import {
  DEFAULT_FINGER_GUN_CAPACITY,
  InkBulletsState,
  createInitialInkBulletsState,
  reloadInkBullets,
} from './utils/fingerGuns';
import {
  PencilStroke,
  loadPencilStrokes,
  savePencilStrokes,
} from './utils/pencilStrokes';
import { INTRO_STAGE_OBJECTS } from './data/stageObjects';

const INITIAL_PAGE: PageId = 'page-22';

const DEFAULT_GRID: GridConfig = {
  showSubpyxl: true,
  showPyxl: true,
  showMegapyxl: true,
  showVitruvianGuide: true,
  showWorkingSquare: true,
  showEightHeadGuide: true,
};

// Other IK solvers ('analytical', 'ccd') remain preserved in code; UI toggles strictly between FABRIK IK and FK.
const SOLVER_ORDER: readonly RigSystemsConfig['solver'][] = [
  'analytical',
  'fabrik',
  'ccd',
];

const SOLVER_LABELS: Record<RigSystemsConfig['solver'], string> = {
  analytical: 'Analytical',
  fabrik: 'FABRIK',
  ccd: 'CCD',
};

function getInitialViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1440, height: 780 };
  }
  return {
    width: Math.max(320, Math.round(window.innerWidth)),
    height: Math.max(240, Math.round(window.innerHeight - 84)),
  };
}

export default function App() {
  const viewportProfile = useViewportSensor();
  const [pageId] = useState<PageId>(INITIAL_PAGE);
  const [darkMode, setDarkMode] = useState(false);
  const [legacyModel, setLegacyModel] = useState(false);
  const [colorSetting, setColorSetting] = useState<'greyscale' | 'true-greyscale' | 'color'>('greyscale');
  const greyscaleMode = colorSetting !== 'color';
  const trueGreyscale = colorSetting === 'true-greyscale';
  const cycleColorSetting = useCallback(() => {
    setColorSetting((prev) =>
      prev === 'greyscale'
        ? 'true-greyscale'
        : prev === 'true-greyscale'
        ? 'color'
        : 'greyscale'
    );
  }, []);
  const [colorActivationLevel, setColorActivationLevel] = useState(0);
  const [pencilLifted, setPencilLifted] = useState(false);
  const [pencilMode, setPencilMode] = useState(false);
  const [fingerGunsMode, setFingerGunsMode] = useState(true);
  const [inkBullets, setInkBullets] = useState<InkBulletsState>(() =>
    createInitialInkBulletsState(DEFAULT_FINGER_GUN_CAPACITY)
  );
  const fingerGunsModeRef = useRef(fingerGunsMode);
  fingerGunsModeRef.current = fingerGunsMode;
  const [pencilStrokes, setPencilStrokes] = useState<PencilStroke[]>(() => loadPencilStrokes());
  const [viewportSize, setViewportSize] = useState(getInitialViewportSize);
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;

  useEffect(() => {
    savePencilStrokes(pencilStrokes);
  }, [pencilStrokes]);

  const cursorXRef = useRef<HTMLSpanElement | null>(null);
  const cursorYRef = useRef<HTMLSpanElement | null>(null);

  const engineRef = useRef<ReturnType<typeof createPoseEngine> | null>(null);
  if (!engineRef.current) {
    engineRef.current = createPoseEngine({
      canvasOrigin: DEFAULT_CANVAS_ORIGIN,
    });
  }
  const engine = engineRef.current;
  const session = usePuppetSession(engine);

  const restLipRef = useRef<{ x: number; y: number } | null>(null);
  if (!restLipRef.current) {
    const initialLip = engine.getJoint('lip');
    restLipRef.current = { x: initialLip.x, y: initialLip.y };
  }
  const restLip = restLipRef.current;

  const [snapshot, setSnapshot] = useState<PoseEngineSnapshot>(() =>
    engine.getSnapshot()
  );
  const [selectedJointId, setSelectedJointId] = useState<JointId>('lip');
  const [isPoseTransitioning, setIsPoseTransitioning] = useState(false);

  const [initialAutostart] = useState(true);
  const [introStage, setIntroStage] = useState<IntroStage>(() =>
    initialAutostart ? 'complete' : 'faceplate_zoom'
  );
  const introStageRef = useRef<IntroStage>(introStage);
  introStageRef.current = introStage;

  const [hasDragged, setHasDragged] = useState(false);
  const firstDrag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const helpButtonRef = useRef<HTMLButtonElement | null>(null);
  const helpPanelRef = useRef<HTMLElement | null>(null);
  const [isDraggingFaceplate, setIsDraggingFaceplate] = useState(false);
  const isDraggingFaceplateRef = useRef(false);
  const isDraggingFingerPromptRef = useRef(false);
  const lastFingerWorldPromptRef = useRef<Point2D | null>(null);
  const [hoveredChoice, setHoveredChoice] = useState<IntroChoice | null>(null);
  const hoveredChoiceRef = useRef<IntroChoice | null>(null);
  const faceplateDragWorldRef = useRef<{ pointer: Point2D; target: Point2D } | null>(null);
  const hoverDwellTimerRef = useRef<number | null>(null);
  const nResponseFallbackTimerRef = useRef<number | null>(null);
  const [pyrsonName, setPyrsonName] = useState<string | null>(() =>
    initialAutostart ? 'Bytruvyus' : null
  );
  const [optimizingStep, setOptimizingStep] = useState<NameOptimizationStep | null>(null);
  const welcomeTimerRef = useRef<number | null>(null);
  const welcomeCameraFrameRef = useRef<number | null>(null);
  const introCameraFrameRef = useRef<number | null>(null);
  const introTimersRef = useRef<number[]>([]);

  const [planquetteName, setPlanquetteName] = useState('');
  const [planquetteHoveredIndex, setPlanquetteHoveredIndex] = useState<number | null>(null);
  const [planquetteHoveredChar, setPlanquetteHoveredChar] = useState<string | null>(null);
  const planquetteHoveredIndexRef = useRef<number | null>(null);
  const planquetteHoveredCharRef = useRef<string | null>(null);
  const planquetteDwellTimerRef = useRef<number | null>(null);
  const planquetteIdleCommitTimerRef = useRef<number | null>(null);
  const dwellCommittedTileIdxRef = useRef<number | null>(null);
  const [planquetteSource, setPlanquetteSource] = useState<
    'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL' | null
  >(
    null
  );
  const [planquetteCursorWorld, setPlanquetteCursorWorld] = useState<Point2D | null>(null);

  const [camera, setCamera] = useState(() => {
    const initialSize = getInitialViewportSize();
    if (initialAutostart) {
      return {
        zoom: DEFAULT_STAGE_ZOOM,
        pan: computeSymmetricalCenterPan(
          initialSize.width,
          initialSize.height,
          DEFAULT_CANVAS_ORIGIN.x,
          DEFAULT_CANVAS_ORIGIN.y,
          DEFAULT_STAGE_ZOOM
        ),
        userEdited: false,
      };
    }
    const introCam = computeIntroCamera(
      initialSize.width,
      initialSize.height,
      DEFAULT_CANVAS_ORIGIN
    );
    return {
      zoom: introCam.zoom,
      pan: introCam.pan,
      userEdited: false,
    };
  });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const [energyBurstVisual, setEnergyBurstVisual] = useState<EnergyBurstVisualFrame | null>(null);
  const [fingerLaserVisual, setFingerLaserVisual] = useState<FingerLaserVisualState | null>(null);
  const [recoilFrame, setRecoilFrame] = useState(0);
  const [showDualLaserCalibration, setShowDualLaserCalibration] = useState(false);
  const snapback = session.snapback;
  const snapbackRef = useRef(snapback);
  snapbackRef.current = snapback;
  const [customSnapbackTarget, setCustomSnapbackTarget] =
    useState<CustomSnapbackTarget | null>(null);
  const customSnapbackTargetRef = useRef(customSnapbackTarget);
  customSnapbackTargetRef.current = customSnapbackTarget;
  const poseFileInputRef = useRef<HTMLInputElement | null>(null);
  const fingerLaserAnimRef = useRef<number | null>(null);
  const faceCannonAnimRef = useRef<number | null>(null);
  const jsonFocusSnapshotRef = useRef<string | null>(null);
  const [transitionTelemetry, setTransitionTelemetry] = useState<ProjectionTelemetry | null>(null);
  const historyRef = useRef<ArmatureState[]>([]);
  const redoHistoryRef = useRef<ArmatureState[]>([]);
  const preservedPoseRef = useRef<ArmatureState | null>(null);
  const preservedReleaseRef = useRef<DragEndReleaseInfo | null>(null);
  const transitionRef = useRef<{
    from: ArmatureState;
    to: ArmatureState;
    startMs: number;
    durationMs: number;
    targetPreset: 'tpose' | null;
    easing: TransitionEasing;
    burst?: { energy: number; centroid: Point2D };
    totalSimSteps: number;
    processedSimSteps: number;
    projectedCount: number;
    lastProjectedOffset: number;
    lastProjectedArmature: ArmatureState;
    windowFrames: PoseFrame60[];
    rafId: number;
  } | null>(null);

  useEffect(() => {
    return engine.subscribe((next) => {
      setSnapshot(next);
    });
  }, [engine]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (!showHelp) return;
    const handlePointerDownOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (helpPanelRef.current?.contains(target)) return;
      if (helpButtonRef.current?.contains(target)) return;
      setShowHelp(false);
    };
    window.addEventListener('pointerdown', handlePointerDownOutside, true);
    return () => window.removeEventListener('pointerdown', handlePointerDownOutside, true);
  }, [showHelp]);

  const settleTimer = useRef<number | undefined>(undefined);
  const cancelPoseTransition = useCallback(() => {
    setRecoilFrame(0);
    if (transitionRef.current) {
      cancelAnimationFrame(transitionRef.current.rafId);
      transitionRef.current = null;
      setIsPoseTransitioning(false);
    }
    if (fingerLaserAnimRef.current !== null) {
      cancelAnimationFrame(fingerLaserAnimRef.current);
      fingerLaserAnimRef.current = null;
      setIsPoseTransitioning(false);
    }
    if (faceCannonAnimRef.current !== null) {
      cancelAnimationFrame(faceCannonAnimRef.current);
      faceCannonAnimRef.current = null;
      setIsPoseTransitioning(false);
    }
    setFingerLaserVisual(null);
    setEnergyBurstVisual(null);
    setTransitionTelemetry(null);
  }, []);

  useEffect(() => {
    return () => {
      cancelPoseTransition();
      if (welcomeCameraFrameRef.current !== null) {
        cancelAnimationFrame(welcomeCameraFrameRef.current);
        welcomeCameraFrameRef.current = null;
      }
      if (introCameraFrameRef.current !== null) {
        cancelAnimationFrame(introCameraFrameRef.current);
        introCameraFrameRef.current = null;
      }
      if (hoverDwellTimerRef.current !== null) {
        window.clearTimeout(hoverDwellTimerRef.current);
      }
      if (nResponseFallbackTimerRef.current !== null) {
        window.clearTimeout(nResponseFallbackTimerRef.current);
      }
      if (planquetteDwellTimerRef.current !== null) {
        window.clearTimeout(planquetteDwellTimerRef.current);
      }
      if (planquetteIdleCommitTimerRef.current !== null) {
        window.clearTimeout(planquetteIdleCommitTimerRef.current);
      }
      if (welcomeTimerRef.current !== null) {
        window.clearTimeout(welcomeTimerRef.current);
      }
      for (const id of introTimersRef.current) {
        window.clearTimeout(id);
      }
    };
  }, [cancelPoseTransition]);

  const handleCursorMove = useCallback(
    (coords: { x: number; y: number } | null) => {
      if (cursorXRef.current) {
        cursorXRef.current.textContent = coords
          ? `${formatSignedNum(coords.x / PYXL_PX)} pyx`
          : '+0.00 pyx';
      }
      if (cursorYRef.current) {
        cursorYRef.current.textContent = coords
          ? `${formatSignedNum(coords.y / PYXL_PX)} pyx`
          : '+0.00 pyx';
      }
    },
    []
  );

  const handleViewportResize = useCallback(
    (nextSize: { width: number; height: number }) => {
      const prevSize = viewportSizeRef.current;
      if (prevSize.width === nextSize.width && prevSize.height === nextSize.height) {
        return;
      }
      viewportSizeRef.current = nextSize;
      setViewportSize(nextSize);
      if (
        introStageRef.current === 'welcomed' &&
        welcomeCameraFrameRef.current !== null
      ) {
        cancelAnimationFrame(welcomeCameraFrameRef.current);
        welcomeCameraFrameRef.current = null;
      }
      setCamera((prev) => {
        if (!prev.userEdited) {
          if (introStageRef.current === 'input_name') {
            const planCam = computePlanquetteCamera(
              nextSize.width,
              nextSize.height,
              DEFAULT_CANVAS_ORIGIN.x,
              DEFAULT_CANVAS_ORIGIN.y
            );
            return {
              zoom: planCam.zoom,
              pan: planCam.pan,
              userEdited: false,
            };
          }
          if (introStageRef.current === 'welcomed') {
            const welcomeCam = computeWelcomeCamera(
              nextSize.width,
              nextSize.height,
              DEFAULT_CANVAS_ORIGIN
            );
            return { zoom: welcomeCam.zoom, pan: welcomeCam.pan, userEdited: false };
          }
          if (introStageRef.current === 'faceplate_zoom') {
            if (introCameraFrameRef.current !== null) {
              return prev;
            }
            const zoomCam = computeFaceplateZoomCamera(
              nextSize.width,
              nextSize.height,
              restLip
            );
            return { zoom: zoomCam.zoom, pan: zoomCam.pan, userEdited: false };
          }
          if (introStageRef.current === 'greeting_1') {
            const zoomCam = computeFaceplateZoomCamera(
              nextSize.width,
              nextSize.height,
              restLip
            );
            return { zoom: zoomCam.zoom, pan: zoomCam.pan, userEdited: false };
          }
          if (introStageRef.current === 'calibrating_hands') {
            if (introCameraFrameRef.current !== null) {
              return prev;
            }
            const introCam = computeIntroCamera(
              nextSize.width,
              nextSize.height,
              DEFAULT_CANVAS_ORIGIN
            );
            return { zoom: introCam.zoom, pan: introCam.pan, userEdited: false };
          }
          if (
            introStageRef.current === 'greeting_2' ||
            introStageRef.current === 'prompt' ||
            introStageRef.current === 'n_response'
          ) {
            const introCam = computeIntroCamera(
              nextSize.width,
              nextSize.height,
              DEFAULT_CANVAS_ORIGIN
            );
            return {
              zoom: introCam.zoom,
              pan: introCam.pan,
              userEdited: false,
            };
          }
          const nextZoom = DEFAULT_STAGE_ZOOM;
          return {
            zoom: nextZoom,
            pan: computeSymmetricalCenterPan(
              nextSize.width,
              nextSize.height,
              DEFAULT_CANVAS_ORIGIN.x,
              DEFAULT_CANVAS_ORIGIN.y,
              nextZoom
            ),
            userEdited: false,
          };
        }
        return {
          ...prev,
          pan: {
            x: prev.pan.x + (nextSize.width - prevSize.width) / 2,
            y: prev.pan.y + (nextSize.height - prevSize.height) / 2,
          },
        };
      });
    },
    [restLip]
  );

  const fitSymmetricalView = useCallback((size = viewportSizeRef.current) => {
    const nextZoom = computeSymmetricalFitZoom(size.width, size.height);
    const nextPan = computeSymmetricalCenterPan(
      size.width,
      size.height,
      DEFAULT_CANVAS_ORIGIN.x,
      DEFAULT_CANVAS_ORIGIN.y,
      nextZoom
    );
    setCamera({ zoom: nextZoom, pan: nextPan, userEdited: false });
  }, []);

  const handleZoomChange = useCallback((nextZoom: number) => {
    setCamera((prev) => ({ ...prev, zoom: nextZoom, userEdited: true }));
  }, []);

  const handlePanChange = useCallback((nextPan: { x: number; y: number }) => {
    setCamera((prev) => ({ ...prev, pan: nextPan, userEdited: true }));
  }, []);

  const handleZoomDelta = useCallback((deltaZoom: number) => {
    const size = viewportSizeRef.current;
    setCamera((prev) => {
      const minZoom = Math.min(
        0.1,
        computeSymmetricalFitZoom(size.width, size.height)
      );
      const nextZoom = Math.max(
        minZoom,
        Math.min(5.0, Math.round((prev.zoom + deltaZoom) * 100) / 100)
      );
      const cx = size.width / 2;
      const cy = size.height / 2;
      const worldX = (cx - prev.pan.x) / prev.zoom;
      const worldY = (cy - prev.pan.y) / prev.zoom;
      return {
        zoom: nextZoom,
        pan: {
          x: cx - worldX * nextZoom,
          y: cy - worldY * nextZoom,
        },
        userEdited: true,
      };
    });
  }, []);

  const handleSetExactZoom = useCallback((targetZoom: number) => {
    const size = viewportSizeRef.current;
    const minZoom = Math.min(
      0.1,
      computeSymmetricalFitZoom(size.width, size.height)
    );
    const nextZoom = Math.max(minZoom, Math.min(5.0, targetZoom));
    setCamera({
      zoom: nextZoom,
      pan: computeSymmetricalCenterPan(
        size.width,
        size.height,
        DEFAULT_CANVAS_ORIGIN.x,
        DEFAULT_CANVAS_ORIGIN.y,
        nextZoom
      ),
      userEdited: true,
    });
  }, []);

  const commitPoseHistory = useCallback(() => {
    const current = transitionRef.current
      ? transitionRef.current.to
      : engine.getArmature();
    historyRef.current = [...historyRef.current.slice(-24), structuredClone(current)];
    redoHistoryRef.current = [];
  }, [engine]);

  const animateArmatureTo = useCallback(
    (
      targetArmature: ArmatureState,
      durationMs: number = DEFAULT_POSE_TRANSITION_MS,
      targetPreset: 'tpose' | null = null,
      easing: TransitionEasing = 'smooth',
      burstConfig?: { energy: number; centroid: Point2D },
      cannon?: NonNullable<DragEndReleaseInfo['faceplateRelease']>
    ) => {
      const fromArmature = engine.getArmature();
      if (durationMs <= 0 || (!cannon && !burstConfig && !hasArmaturePoseDelta(fromArmature, targetArmature))) {
        cancelPoseTransition();
        if (targetPreset === 'tpose') {
          engine.resetToTPose({ preserveConstraints: true });
        } else {
          engine.setArmature(targetArmature, targetPreset);
        }
        return;
      }

      cancelPoseTransition();
      setIsPoseTransitioning(true);

      const totalSimSteps = Math.max(2, Math.round(durationMs / SIM_FRAME_MS));
      const transition = {
        from: fromArmature,
        to: targetArmature,
        startMs: performance.now(),
        durationMs,
        targetPreset,
        easing,
        burst: burstConfig,
        totalSimSteps,
        processedSimSteps: 0,
        projectedCount: 0,
        lastProjectedOffset: 0,
        lastProjectedArmature: fromArmature,
        windowFrames: [] as PoseFrame60[],
        rafId: 0,
      };
      transitionRef.current = transition;
      if (burstConfig) {
        setEnergyBurstVisual(
          computeEnergyBurstVisualFrame(0.01, burstConfig.energy, burstConfig.centroid)
        );
      }

      const step = (now: number) => {
        if (transitionRef.current !== transition) return;
        const elapsedMs = Math.max(0, now - transition.startMs);
        const progress = Math.min(1, elapsedMs / Math.max(1, transition.durationMs));
        const targetSimStep = Math.min(
          transition.totalSimSteps,
          Math.max(1, Math.floor(elapsedMs / SIM_FRAME_MS) + 1)
        );

        while (transition.processedSimSteps < targetSimStep) {
          transition.processedSimSteps += 1;
          const stepIndex = transition.processedSimSteps;
          const stepProgress = stepIndex / transition.totalSimSteps;
          const simArmature = cannon
            ? faceCannonFrame(fromArmature, targetArmature, stepProgress, cannon)
            : transition.burst
            ? evaluateBurstCorrectionFrame(
                transition.from,
                transition.to,
                stepProgress,
                transition.burst.energy
              )
            : computePoseTransitionFrame(
                transition.from,
                transition.to,
                stepIndex * SIM_FRAME_MS,
                transition.durationMs,
                transition.easing
              ).armature;

          transition.windowFrames.push({
            simFrameIndex: stepIndex,
            armature: simArmature,
            energy: computePoseEnergy(simArmature).normalized,
            isFinalFrame: stepIndex === transition.totalSimSteps,
          });

          if (transition.windowFrames.length >= SIM_FRAMES_PER_PROJECTED) {
            const bucket = transition.windowFrames.splice(0, SIM_FRAMES_PER_PROJECTED);
            const selection = selectStrongestPoseFromWindow(
              bucket,
              transition.lastProjectedArmature
            );
            transition.projectedCount += 1;
            transition.lastProjectedOffset = selection.sourceOffset;
            transition.lastProjectedArmature = selection.frame.armature;
            engine.setArmature(selection.frame.armature, null);
          }
        }

        if (transition.burst) {
          setEnergyBurstVisual(
            computeEnergyBurstVisualFrame(
              progress,
              transition.burst.energy,
              transition.burst.centroid
            )
          );
        }

        setTransitionTelemetry({
          simFrame: transition.processedSimSteps,
          projectedFrame: transition.projectedCount,
          sourceOffset: transition.lastProjectedOffset,
        });

        if (elapsedMs >= transition.durationMs || transition.processedSimSteps >= transition.totalSimSteps) {
          if (transition.windowFrames.length > 0) {
            const remaining = transition.windowFrames.map((f, idx) =>
              idx === transition.windowFrames.length - 1 ? { ...f, isFinalFrame: true } : f
            );
            transition.windowFrames = [];
            const selection = selectStrongestPoseFromWindow(
              remaining,
              transition.lastProjectedArmature
            );
            transition.projectedCount += 1;
            transition.lastProjectedOffset = selection.sourceOffset;
            engine.setArmature(selection.frame.armature, null);
          }
          transitionRef.current = null;
          setIsPoseTransitioning(false);
          setEnergyBurstVisual(null);
          setTransitionTelemetry(null);
          if (transition.targetPreset === 'tpose') {
            engine.resetToTPose({ preserveConstraints: true });
          } else {
            engine.setArmature(transition.to, transition.targetPreset);
          }
        } else {
          transition.rafId = requestAnimationFrame(step);
        }
      };

      transition.rafId = requestAnimationFrame(step);
    },
    [cancelPoseTransition, engine]
  );

  const handleUpdateArmature = useCallback(
    (next: ArmatureState) => {
      cancelPoseTransition();
      session.move(next);
    },
    [cancelPoseTransition, session]
  );

  const handleAnimateArmature = useCallback(
    (next: ArmatureState, durationMs: number = DEFAULT_TOGGLE_TRANSITION_MS) => {
      animateArmatureTo(next, durationMs, null);
    },
    [animateArmatureTo]
  );

  const animateFingerLaserRelease = useCallback(
    (
      fromArmature: ArmatureState,
      targetArmature: ArmatureState,
      laserRelease: NonNullable<DragEndReleaseInfo['laserRelease']>,
      snapToTPose: boolean = true
    ) => {
      cancelPoseTransition();
      const finish = () => {
        fingerLaserAnimRef.current = null;
        setIsPoseTransitioning(false);
        setFingerLaserVisual(null);
        setRecoilFrame(0);
        setTransitionTelemetry(null);
        if (snapToTPose) {
          engine.resetToTPose({ preserveConstraints: true });
        } else {
          engine.setArmature(targetArmature, null);
        }
      };

      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        finish();
        return;
      }

      setIsPoseTransitioning(true);
      const tipId: 'fingerTipR' | 'fingerTipL' =
        laserRelease.side === 'R' ? 'fingerTipR' : 'fingerTipL';
      const startMs = performance.now();
      let lastAppliedFrame = -1;

      const step = (now: number) => {
        const elapsedMs = Math.max(0, now - startMs);
        if (elapsedMs >= FINGER_LASER_RELEASE_DURATION_MS) {
          finish();
          return;
        }

        const continuousProgress = Math.min(1, elapsedMs / FINGER_LASER_RELEASE_DURATION_MS);
        const frame = computeFingerLaserReleaseFrame(
          fromArmature,
          targetArmature,
          laserRelease.tipOrigin,
          laserRelease.dotAtRelease,
          continuousProgress,
          laserRelease.side
        );
        engine.setArmature(frame.armature, null);
        const comp = computeArmature(frame.armature, DEFAULT_CANVAS_ORIGIN);
        const liveTip = comp[tipId];
        const alignedRipplePathD = frame.ripplePathD
          ? computeTapeRipplePath(
              { x: liveTip.x, y: liveTip.y },
              frame.beamEnd,
              frame.rippleAmp ?? 0,
              3.5
            )
          : undefined;
        setFingerLaserVisual({
          active: frame.beamActive,
          side: laserRelease.side,
          beamStart: { x: liveTip.x, y: liveTip.y },
          beamEnd: frame.beamEnd,
          dotOpacity: frame.dotOpacity,
          ripplePathD: alignedRipplePathD,
          rippleAmp: frame.rippleAmp,
          phase: frame.phase,
        });

        const discreteIdx = Math.min(
          FINGER_LASER_TOTAL_FRAMES - 1,
          Math.floor(elapsedMs / PROJECT_FRAME_MS)
        );
        if (discreteIdx !== lastAppliedFrame) {
          lastAppliedFrame = discreteIdx;
          setRecoilFrame(frame.frameNumber);
          setTransitionTelemetry({
            simFrame: (discreteIdx + 1) * SIM_FRAMES_PER_PROJECTED,
            projectedFrame: discreteIdx + 1,
            sourceOffset: 0,
          });
        }
        fingerLaserAnimRef.current = requestAnimationFrame(step);
      };

      fingerLaserAnimRef.current = requestAnimationFrame(step);
    },
    [cancelPoseTransition, engine]
  );

  const animateFaceCannonRecoil = useCallback(
    (
      fromArmature: ArmatureState,
      targetArmature: ArmatureState,
      faceplateRelease: NonNullable<DragEndReleaseInfo['faceplateRelease']>,
      resetToTPoseOnFinish: boolean
    ) => {
      cancelPoseTransition();
      const finish = () => {
        faceCannonAnimRef.current = null;
        setIsPoseTransitioning(false);
        setRecoilFrame(0);
        setTransitionTelemetry(null);
        if (resetToTPoseOnFinish) {
          engine.resetToTPose({ preserveConstraints: true });
        } else {
          engine.setArmature(targetArmature, null);
        }
      };

      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        finish();
        return;
      }

      setIsPoseTransitioning(true);
      const totalDurationMs = FACE_CANNON_TOTAL_FRAMES * FACE_CANNON_FRAME_DURATION_MS;
      const groundY =
        engine.getConstraints().pressurePlateY ?? engine.getConstraints().groundY;
      const keyframeNumbers: readonly (1 | 2 | 3 | 4 | 5)[] = [1, 2, 3, 4, 5];
      const poses: ArmatureState[] = [
        fromArmature,
        ...keyframeNumbers.map(
          (frameNumber) =>
            computeFaceCannonRecoilFrame(
              fromArmature,
              targetArmature,
              faceplateRelease.aimVector,
              faceplateRelease.power,
              groundY,
              frameNumber,
              DEFAULT_CANVAS_ORIGIN
            ).armature
        ),
      ];

      const startMs = performance.now();
      let lastFrameApplied = 1;
      engine.setArmature(poses[1], null);
      setRecoilFrame(1);
      setTransitionTelemetry({
        simFrame: SIM_FRAMES_PER_PROJECTED,
        projectedFrame: 1,
        sourceOffset: 0,
      });

      const step = (now: number) => {
        const elapsedMs = Math.max(0, now - startMs);
        if (elapsedMs >= totalDurationMs) {
          finish();
          return;
        }
        const exactSegment = Math.min(
          FACE_CANNON_TOTAL_FRAMES - 1e-4,
          (elapsedMs / totalDurationMs) * FACE_CANNON_TOTAL_FRAMES
        );
        const segIdx = Math.min(FACE_CANNON_TOTAL_FRAMES - 1, Math.floor(exactSegment));
        const segT = exactSegment - segIdx;
        const smoothArmature = interpolateArmatures(
          poses[segIdx],
          poses[segIdx + 1],
          segT,
          'linear'
        );
        engine.setArmature(smoothArmature, null);

        const discreteFrame = Math.min(FACE_CANNON_TOTAL_FRAMES, segIdx + 1);
        if (discreteFrame !== lastFrameApplied) {
          lastFrameApplied = discreteFrame;
          setRecoilFrame(discreteFrame);
          setTransitionTelemetry({
            simFrame: discreteFrame * SIM_FRAMES_PER_PROJECTED,
            projectedFrame: discreteFrame,
            sourceOffset: 0,
          });
        }
        faceCannonAnimRef.current = requestAnimationFrame(step);
      };

      faceCannonAnimRef.current = requestAnimationFrame(step);
    },
    [cancelPoseTransition, engine]
  );

  const handleElastiHoseSnap = useCallback(
    (releaseInfo?: DragEndReleaseInfo) => {
      if (introStageRef.current === 'welcomed') {
        setIntroStage('complete');
        if (!cameraRef.current.userEdited) {
          fitSymmetricalView(viewportSizeRef.current);
        }
      }
      commitPoseHistory();
      const currentArmature = releaseInfo?.armature ?? engine.getArmature();
      if (releaseInfo?.preservePose) {
        preservedPoseRef.current = structuredClone(currentArmature);
        preservedReleaseRef.current = releaseInfo.laserRelease || releaseInfo.faceplateRelease
          ? structuredClone(releaseInfo)
          : null;
        if (releaseInfo.laserRelease) {
          setFingerLaserVisual({
            active: true,
            side: releaseInfo.laserRelease.side,
            beamStart: releaseInfo.laserRelease.tipOrigin,
            beamEnd: releaseInfo.laserRelease.dotAtRelease,
            dotOpacity: 1,
            phase: 'retracting',
          });
        }
        engine.setArmature(currentArmature, null);
        return;
      }

      const {
        shouldSnapBack,
        shouldResetToTPose,
        targetArmature: snapbackArmature,
        targetPressurePlateY,
      } = resolveSnapbackDestination({
        snapbackEnabled: snapbackRef.current,
        customTarget: customSnapbackTargetRef.current,
        currentArmature,
        canvasOrigin: DEFAULT_CANVAS_ORIGIN,
      });
      const { pressurePlateY, groundY } = engine.getConstraints();
      const shiftY = (pressurePlateY ?? groundY) - (targetPressurePlateY ?? groundY);
      let targetArmature = snapbackArmature;
      if (shouldSnapBack && shiftY) {
        const pelvis = computeArmature(snapbackArmature, DEFAULT_CANVAS_ORIGIN).pelvis;
        targetArmature = { ...snapbackArmature, rootX: pelvis.x, rootY: pelvis.y + shiftY, isAnchorPinned: false };
      }

      if (releaseInfo?.faceplateRelease) {
        const shot = releaseInfo.faceplateRelease;
        const target = shot.gazePoint ? pullFaceplateToward(shouldSnapBack ? targetArmature : createPosePreset("tpose", currentArmature), shot.gazePoint, DEFAULT_CANVAS_ORIGIN) : targetArmature;
        animateArmatureTo(target, 440 + 180 * shot.power, shouldSnapBack && !shot.gazePoint ? 'tpose' : null, 'smooth', undefined, shot);
        return;
      }

      if (releaseInfo?.laserRelease) {
        animateFingerLaserRelease(
          currentArmature,
          targetArmature,
          releaseInfo.laserRelease,
          shouldResetToTPose
        );
        return;
      }

      // Snap back with the elastic pose transition only. The energy-burst
      // overlay causes a visible flash and is not part of the posing action.
      animateArmatureTo(targetArmature, ELASTI_HOSE_TRANSITION_MS, shouldSnapBack ? 'tpose' : null, 'elastic');
    },
    [
      animateArmatureTo,
      animateFaceCannonRecoil,
      animateFingerLaserRelease,
      commitPoseHistory,
      engine,
      fitSymmetricalView,
    ]
  );

  const handleCanvasClick = useCallback(() => {
    if (!preservedPoseRef.current) return;
    const pendingRelease = preservedReleaseRef.current;
    preservedPoseRef.current = null;
    preservedReleaseRef.current = null;
    handleElastiHoseSnap(pendingRelease ? { ...pendingRelease, preservePose: false } : undefined);
  }, [handleElastiHoseSnap]);

  const handleResetTPose = useCallback(() => {
    preservedPoseRef.current = null;
    preservedReleaseRef.current = null;
    setCustomSnapbackTarget(null);
    customSnapbackTargetRef.current = null;
    if (engine.getConstraints().pressurePlateY !== undefined) {
      engine.setConstraints({ pressurePlateY: undefined });
    }
    commitPoseHistory();
    const canonicalTPose = createPosePreset('tpose', {
      ...engine.getArmature(),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
      isAnchorPinned: true,
      hipToggleSign: 1,
    });
    animateArmatureTo(canonicalTPose, ELASTI_HOSE_TRANSITION_MS, 'tpose', 'elastic');
  }, [animateArmatureTo, commitPoseHistory, engine]);

  const handleDoubleClickSnapback = useCallback(() => {
    const captured = captureSnapbackTarget(
      engine.getArmature(),
      engine.getConstraints(),
      DEFAULT_CANVAS_ORIGIN
    );
    if (!captured.activated || !captured.target) {
      return;
    }
    preservedPoseRef.current = null;
    preservedReleaseRef.current = null;
    setCustomSnapbackTarget(captured.target);
    customSnapbackTargetRef.current = captured.target;
    if (!session.snapback) session.toggleSnapback();
    snapbackRef.current = true;
  }, [engine]);

  const handleUpdateRigSystems = useCallback(
    (patch: Partial<RigSystemsConfig>) => {
      engine.setConstraints(patch);
    },
    [engine]
  );

  const downloadText = useCallback((name: string, text: string, type = 'application/json') => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }, []);

  const [jsonDraft, setJsonDraft] = useState<string | null>(null);
  const [jsonNotice, setJsonNotice] = useState('');
  const jsonField = useRef<HTMLTextAreaElement>(null);

  function applyPoseText(text: string) {
    const next = deserializePose(text);
    for (const id of Object.keys(engine.getArmature().joints) as (keyof typeof next.joints)[]) {
      if (!Number.isFinite(next.joints[id]?.localAngle)) throw new Error('Incomplete joint data');
    }
    cancelPoseTransition();
    engine.setArmature(next, null);
    commitPoseHistory();
  }

  const handleImportPose = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      applyPoseText(await file.text());
      setJsonDraft(null);
    } catch {
      // Invalid or foreign files are rejected without disturbing the live pose.
    }
  }, [commitPoseHistory, engine]);

  const handleCycleSolver = useCallback(() => {
    const isCurrentlyFk = engine.getConstraints().interactionMode === 'fk';
    if (isCurrentlyFk) {
      engine.setConstraints({ interactionMode: 'ik', solver: 'fabrik' });
    } else {
      engine.setConstraints({ interactionMode: 'fk' });
    }
  }, [engine]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        const isRedo = e.shiftKey;
        const source = isRedo ? redoHistoryRef.current : historyRef.current;
        const last = source[source.length - 1];
        if (last) {
          e.preventDefault();
          source.pop();
          const current = engine.getArmature();
          if (isRedo) {
            historyRef.current = [...historyRef.current, structuredClone(current)];
          } else {
            redoHistoryRef.current = [...redoHistoryRef.current, structuredClone(current)];
          }
          animateArmatureTo(last, DEFAULT_TOGGLE_TRANSITION_MS, null);
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        const next = redoHistoryRef.current.pop();
        if (next) {
          e.preventDefault();
          const current = engine.getArmature();
          historyRef.current = [...historyRef.current, structuredClone(current)];
          animateArmatureTo(next, DEFAULT_TOGGLE_TRANSITION_MS, null);
        }
        return;
      }
      if (e.key === 'Escape') {
        setShowHelp(false);
        return;
      }
      if (e.key === '?' && (introStageRef.current === 'welcomed' || introStageRef.current === 'complete')) {
        e.preventDefault();
        setShowHelp((prev) => !prev);
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPencilMode((prev) => !prev);
        return;
      }
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'r' &&
        fingerGunsModeRef.current
      ) {
        e.preventDefault();
        setInkBullets((prev) => reloadInkBullets(prev));
        return;
      }
      if (e.key === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        commitPoseHistory();
        engine.nudgeJointAngle(selectedJointId, -5);
      } else if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        commitPoseHistory();
        engine.nudgeJointAngle(selectedJointId, 5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [animateArmatureTo, commitPoseHistory, engine, selectedJointId]);

  const selectedSpec = useMemo(() => JOINT_SPEC_MAP[selectedJointId], [selectedJointId]);
  const { pose, computedJoints, constraints } = snapshot;

  const faceplateEvaluation = useMemo(
    () =>
      evaluateFaceplateChoice(
        computedJoints.lip.x,
        restLip.x,
        INTRO_FACEPLATE_THRESHOLD_PX,
        computedJoints.lip.y,
        restLip.y
      ),
    [computedJoints.lip.x, computedJoints.lip.y, restLip.x, restLip.y]
  );

  const resetRigToNeutralTPose = useCallback(
    (durationMs = DEFAULT_TOGGLE_TRANSITION_MS) => {
      const target = createPosePreset('tpose', {
        ...engine.getArmature(),
        rootX: DEFAULT_CANVAS_ORIGIN.x,
        rootY: DEFAULT_CANVAS_ORIGIN.y,
        isAnchorPinned: true,
        hipToggleSign: 1,
      });
      animateArmatureTo(target, durationMs, 'tpose');
    },
    [animateArmatureTo, engine]
  );

  const clearHoverDwell = useCallback(() => {
    if (hoverDwellTimerRef.current !== null) {
      window.clearTimeout(hoverDwellTimerRef.current);
      hoverDwellTimerRef.current = null;
    }
  }, []);

  const animateWelcomeCamera = useCallback((size = viewportSizeRef.current) => {
    if (welcomeCameraFrameRef.current !== null) {
      cancelAnimationFrame(welcomeCameraFrameRef.current);
    }
    const start = { ...cameraRef.current };
    const target = computeWelcomeCamera(size.width, size.height, DEFAULT_CANVAS_ORIGIN);
    const startMs = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startMs) / WELCOME_TRANSITION_MS);
      const eased = t * t * (3 - 2 * t);
      setCamera({
        zoom: start.zoom + (target.zoom - start.zoom) * eased,
        pan: {
          x: start.pan.x + (target.pan.x - start.pan.x) * eased,
          y: start.pan.y + (target.pan.y - start.pan.y) * eased,
        },
        userEdited: false,
      });
      if (t < 1) {
        welcomeCameraFrameRef.current = requestAnimationFrame(step);
      } else {
        welcomeCameraFrameRef.current = null;
      }
    };
    welcomeCameraFrameRef.current = requestAnimationFrame(step);
  }, []);

  const animateIntroCamera = useCallback(
    (
      targetBuilder: (size: { width: number; height: number }) => { zoom: number; pan: Point2D },
      durationMs: number,
      onComplete?: () => void
    ) => {
      if (introCameraFrameRef.current !== null) {
        cancelAnimationFrame(introCameraFrameRef.current);
        introCameraFrameRef.current = null;
      }
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion || durationMs <= 0) {
        const target = targetBuilder(viewportSizeRef.current);
        setCamera({ zoom: target.zoom, pan: target.pan, userEdited: false });
        onComplete?.();
        return;
      }
      const start = { ...cameraRef.current };
      const startMs = performance.now();
      const step = (now: number) => {
        const rawT = Math.min(1, Math.max(0, (now - startMs) / durationMs));
        const eased =
          rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
        const target = targetBuilder(viewportSizeRef.current);
        setCamera({
          zoom: start.zoom + (target.zoom - start.zoom) * eased,
          pan: {
            x: start.pan.x + (target.pan.x - start.pan.x) * eased,
            y: start.pan.y + (target.pan.y - start.pan.y) * eased,
          },
          userEdited: false,
        });
        if (rawT < 1) {
          introCameraFrameRef.current = requestAnimationFrame(step);
        } else {
          introCameraFrameRef.current = null;
          onComplete?.();
        }
      };
      introCameraFrameRef.current = requestAnimationFrame(step);
    },
    []
  );

  useEffect(() => {
    if (initialAutostart || introStageRef.current !== 'faceplate_zoom') return;
    animateIntroCamera(
      (size) => computeFaceplateZoomCamera(size.width, size.height, restLip),
      FACEPLATE_ZOOM_TRANSITION_MS,
      () => {
        if (introStageRef.current === 'faceplate_zoom') {
          setIntroStage('greeting_1');
        }
      }
    );
  }, [animateIntroCamera, initialAutostart, restLip]);

  const clearPlanquetteDwell = useCallback(() => {
    if (planquetteDwellTimerRef.current !== null) {
      window.clearTimeout(planquetteDwellTimerRef.current);
      planquetteDwellTimerRef.current = null;
    }
  }, []);

  const resetPlanquetteTracking = useCallback(() => {
    clearPlanquetteDwell();
    planquetteHoveredIndexRef.current = null;
    planquetteHoveredCharRef.current = null;
    dwellCommittedTileIdxRef.current = null;
    setPlanquetteHoveredIndex(null);
    setPlanquetteHoveredChar(null);
    setPlanquetteCursorWorld(null);
    setPlanquetteSource(null);
  }, [clearPlanquetteDwell]);

  const dualLaserTargets = useMemo(
    () => computeHandCalibrationTargets(DEFAULT_CANVAS_ORIGIN.x, DEFAULT_CANVAS_ORIGIN.y),
    []
  );

  useEffect(() => {
    if (introStage !== 'input_name') {
      setShowDualLaserCalibration(false);
      return;
    }
    if (!cameraRef.current.userEdited) {
      if (introCameraFrameRef.current !== null) {
        cancelAnimationFrame(introCameraFrameRef.current);
        introCameraFrameRef.current = null;
      }
      const planCam = computePlanquetteCamera(
        viewportSizeRef.current.width,
        viewportSizeRef.current.height,
        DEFAULT_CANVAS_ORIGIN.x,
        DEFAULT_CANVAS_ORIGIN.y
      );
      setCamera({
        zoom: planCam.zoom,
        pan: planCam.pan,
        userEdited: false,
      });
    }
    setShowDualLaserCalibration(true);
    const baseTPose = createPosePreset('tpose', {
      ...engine.getArmature(),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
      isAnchorPinned: true,
      hipToggleSign: 1,
    });
    const rAimed = solveFingerLaserPointIK(
      baseTPose,
      'fingerTipR',
      dualLaserTargets.rightHandTarget.x,
      dualLaserTargets.rightHandTarget.y,
      DEFAULT_CANVAS_ORIGIN
    );
    const dualAimed = solveFingerLaserPointIK(
      rAimed,
      'fingerTipL',
      dualLaserTargets.leftHandTarget.x,
      dualLaserTargets.leftHandTarget.y,
      DEFAULT_CANVAS_ORIGIN
    );
    animateArmatureTo(dualAimed, 340, null);
  }, [animateArmatureTo, dualLaserTargets, engine, introStage]);

  const handleGreetingSequenceComplete = useCallback(() => {
    if (introStageRef.current === 'greeting_1') {
      setIntroStage('calibrating_hands');
      animateIntroCamera(
        (size) => computeIntroCamera(size.width, size.height, DEFAULT_CANVAS_ORIGIN),
        650
      );
    } else if (introStageRef.current === 'greeting_2') {
      setIntroStage('prompt');
    }
  }, [animateIntroCamera]);

  const handleCalibratingHandsComplete = useCallback(() => {
    if (introStageRef.current === 'calibrating_hands') {
      setIntroStage('greeting_2');
    }
  }, []);

  const handleNResponseComplete = useCallback(() => {
    if (nResponseFallbackTimerRef.current !== null) {
      window.clearTimeout(nResponseFallbackTimerRef.current);
      nResponseFallbackTimerRef.current = null;
    }
    if (introStageRef.current === 'n_response') {
      setIntroStage('input_name');
    }
  }, []);

  const handleChooseIntroSide = useCallback(
    (choice: IntroChoice) => {
      clearHoverDwell();
      hoveredChoiceRef.current = null;
      faceplateDragWorldRef.current = null;
      setHoveredChoice(null);

      if (!isDraggingFaceplateRef.current && !isDraggingFingerPromptRef.current) {
        handleElastiHoseSnap();
      }

      if (choice === 'Y') {
        setIntroStage('n_response');
        if (nResponseFallbackTimerRef.current !== null) {
          window.clearTimeout(nResponseFallbackTimerRef.current);
        }
        nResponseFallbackTimerRef.current = window.setTimeout(() => {
          nResponseFallbackTimerRef.current = null;
          if (introStageRef.current === 'n_response') {
            setIntroStage('input_name');
          }
        }, 3200);
      } else {
        setIntroStage('input_name');
      }
    },
    [clearHoverDwell, handleElastiHoseSnap]
  );

  const handleHoverChoice = useCallback(
    (choice: IntroChoice | null) => {
      const hasActiveController =
        isDraggingFaceplateRef.current || isDraggingFingerPromptRef.current;
      const gatedChoice =
        hasActiveController && introStageRef.current === 'prompt' ? choice : null;
      if (hoveredChoiceRef.current === gatedChoice) return;
      hoveredChoiceRef.current = gatedChoice;
      setHoveredChoice(gatedChoice);
      clearHoverDwell();
      if (gatedChoice) {
        hoverDwellTimerRef.current = window.setTimeout(() => {
          hoverDwellTimerRef.current = null;
          hoveredChoiceRef.current = null;
          handleChooseIntroSide(gatedChoice);
        }, 1000);
      }
    },
    [clearHoverDwell, handleChooseIntroSide]
  );

  const handleFaceplateDragMove = useCallback(
    (drag: { pointer: Point2D; target: Point2D }) => {
      faceplateDragWorldRef.current = drag;
      if (!isDraggingFaceplateRef.current || introStageRef.current !== 'prompt') {
        if (!isDraggingFingerPromptRef.current) {
          handleHoverChoice(null);
        }
        return;
      }
      const currentLip = engine.getJoint('lip');
      const nextChoice = resolveFaceplateTargetChoice(true, restLip, [
        drag.pointer,
        drag.target,
        currentLip,
      ]);
      handleHoverChoice(nextChoice);
    },
    [engine, handleHoverChoice, restLip]
  );

  const handleFaceplateDragChange = useCallback(
    (isDragging: boolean) => {
      isDraggingFaceplateRef.current = isDragging;
      setIsDraggingFaceplate(isDragging);

      if (isDragging) {
        faceplateDragWorldRef.current = null;
        if (introStageRef.current === 'input_name') {
          setShowDualLaserCalibration(false);
        }
        if (introStageRef.current === 'prompt') {
          const currentLip = engine.getJoint('lip');
          handleHoverChoice(resolveFaceplateTargetChoice(true, restLip, [currentLip]));
        }
        return;
      }

      const lastDrag = faceplateDragWorldRef.current;
      faceplateDragWorldRef.current = null;
      handleHoverChoice(null);

      if (introStageRef.current !== 'prompt') return;

      const currentLip = engine.getJoint('lip');
      const placedChoice = resolveFaceplateTargetChoice(true, restLip, [
        lastDrag?.pointer,
        lastDrag?.target,
        currentLip,
      ]);
      if (placedChoice) {
        handleChooseIntroSide(placedChoice);
      }
    },
    [engine, handleChooseIntroSide, handleHoverChoice, restLip]
  );

  const handlePlanquetteDragMove = useCallback(
    (info: {
      source: 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL';
      effectorJointId: 'lip' | 'handR' | 'handL' | 'fingerTipR' | 'fingerTipL';
      effectorWorld: Point2D;
      headWorld?: Point2D;
      lipWorld?: Point2D;
      pointerWorld: Point2D;
      pointerScreen: Point2D;
    }) => {
      if (introStageRef.current === 'prompt') {
        if (!canSelectIntroChoice(info.source)) return;
        isDraggingFingerPromptRef.current = true;
        lastFingerWorldPromptRef.current = info.effectorWorld;
        const nextChoice = resolveFaceplateTargetChoice(true, restLip, [
          info.effectorWorld,
          info.pointerWorld,
        ]);
        handleHoverChoice(nextChoice);
        return;
      }
      if (introStageRef.current !== 'input_name') return;
      if (!canEnterNameArc(info.source)) return;

      const arc = computePlanquetteArc(DEFAULT_CANVAS_ORIGIN.x, DEFAULT_CANVAS_ORIGIN.y);

      const functionalCursorWorld: Point2D =
        info.source === 'thumbR' || info.source === 'thumbL'
          ? info.pointerWorld
          : info.effectorWorld;

      setPlanquetteSource(info.source);
      setPlanquetteCursorWorld(functionalCursorWorld);

      const letter = hitTestPlanquetteArc(
        functionalCursorWorld.x,
        functionalCursorWorld.y,
        arc
      );
      const nextIdx = letter ? letter.index : null;
      if (nextIdx !== planquetteHoveredIndexRef.current) {
        clearPlanquetteDwell();
        dwellCommittedTileIdxRef.current = null;
        planquetteHoveredIndexRef.current = nextIdx;
        planquetteHoveredCharRef.current = letter ? letter.char : null;
        setPlanquetteHoveredIndex(nextIdx);
        setPlanquetteHoveredChar(letter ? letter.char : null);

        if (letter) {
          const committedIdx = letter.index;
          const committedChar = letter.char;
          planquetteDwellTimerRef.current = window.setTimeout(() => {
            planquetteDwellTimerRef.current = null;
            if (introStageRef.current !== 'input_name') return;
            if (planquetteHoveredIndexRef.current !== committedIdx) return;
            dwellCommittedTileIdxRef.current = committedIdx;
            setPlanquetteName((prev) => (prev.length < 32 ? prev + committedChar : prev));
          }, 1000);
        }
      }
    },
    [clearPlanquetteDwell, handleHoverChoice, restLip]
  );

  const handlePlanquetteDragChange = useCallback(
    (info: {
      isDragging: boolean;
      source: 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL' | null;
    }) => {
      if (info.isDragging) {
        if (introStageRef.current === 'prompt' && info.source && canSelectIntroChoice(info.source)) {
          isDraggingFingerPromptRef.current = true;
        }
        if (introStageRef.current === 'input_name') {
          setShowDualLaserCalibration(false);
          setPlanquetteSource(
            info.source && canEnterNameArc(info.source) ? info.source : null
          );
        }
        return;
      }

      const lastPromptWorld = lastFingerWorldPromptRef.current;
      isDraggingFingerPromptRef.current = false;
      lastFingerWorldPromptRef.current = null;

      if (introStageRef.current === 'prompt') {
        handleHoverChoice(null);
        const placedChoice = resolveFaceplateTargetChoice(true, restLip, [lastPromptWorld]);
        if (placedChoice) {
          handleChooseIntroSide(placedChoice);
        }
      }

      if (introStageRef.current === 'input_name') {
        const hoveredIdx = planquetteHoveredIndexRef.current;
        const hoveredChar = planquetteHoveredCharRef.current;
        if (
          hoveredIdx !== null &&
          hoveredIdx !== dwellCommittedTileIdxRef.current &&
          hoveredChar !== null
        ) {
          setPlanquetteName((prev) => (prev.length < 32 ? prev + hoveredChar : prev));
        }
      }
      resetPlanquetteTracking();
    },
    [
      handleChooseIntroSide,
      handleHoverChoice,
      resetPlanquetteTracking,
      restLip,
    ]
  );

  const handleSubmitPyrsonName = useCallback(
    (rawName: string) => {
      if (planquetteIdleCommitTimerRef.current !== null) {
        window.clearTimeout(planquetteIdleCommitTimerRef.current);
        planquetteIdleCommitTimerRef.current = null;
      }
      resetPlanquetteTracking();
      setShowDualLaserCalibration(false);
      setPlanquetteName('');
      handleElastiHoseSnap();

      const steps = buildNameOptimizationSteps(rawName, TARGET_OPTIMIZED_NAME);
      setOptimizingStep(steps[0]);
      setIntroStage('optimizing');

      if (!cameraRef.current.userEdited) {
        fitSymmetricalView(viewportSizeRef.current);
      }

      for (const id of introTimersRef.current) {
        window.clearTimeout(id);
      }
      if (welcomeTimerRef.current !== null) {
        window.clearTimeout(welcomeTimerRef.current);
        welcomeTimerRef.current = null;
      }

      const ids: number[] = [];
      let elapsedMs = 0;

      for (let idx = 0; idx < steps.length; idx++) {
        const step = steps[idx];
        if (idx > 0) {
          const triggerAt = elapsedMs;
          ids.push(
            window.setTimeout(() => {
              setOptimizingStep(step);
            }, triggerAt)
          );
        }
        elapsedMs += step.dwellMs;
      }

      ids.push(
        window.setTimeout(() => {
          setOptimizingStep(null);
          setPyrsonName(TARGET_OPTIMIZED_NAME);
          // The welcome screen is a stable pose state, not the endpoint of the
          // preceding elastic animation (which may still be in flight).
          cancelPoseTransition();
          engine.resetToTPose({ preserveConstraints: true });
          setIntroStage('welcomed');
          animateWelcomeCamera(viewportSizeRef.current);
        }, elapsedMs)
      );
      introTimersRef.current = ids;
    },
    [
      cancelPoseTransition,
      engine,
      animateWelcomeCamera,
      handleElastiHoseSnap,
      resetPlanquetteTracking,
    ]
  );

  // Wait until the name is either submitted via Claim or has stayed unchanged for 5 seconds
  useEffect(() => {
    if (planquetteIdleCommitTimerRef.current !== null) {
      window.clearTimeout(planquetteIdleCommitTimerRef.current);
      planquetteIdleCommitTimerRef.current = null;
    }
    if (introStage !== 'input_name' || !planquetteName.trim()) {
      return;
    }
    const pendingName = planquetteName;
    planquetteIdleCommitTimerRef.current = window.setTimeout(() => {
      planquetteIdleCommitTimerRef.current = null;
      if (introStageRef.current === 'input_name' && pendingName.trim()) {
        handleSubmitPyrsonName(pendingName);
      }
    }, PLANQUETTE_IDLE_COMMIT_MS);

    return () => {
      if (planquetteIdleCommitTimerRef.current !== null) {
        window.clearTimeout(planquetteIdleCommitTimerRef.current);
        planquetteIdleCommitTimerRef.current = null;
      }
    };
  }, [introStage, planquetteName, handleSubmitPyrsonName]);

  const table = useAnimationTable({
    readPose: () => engine.getArmature(),
    writePose: next => engine.setArmature(next),
    resetPose: () => engine.resetToTPose({ preserveConstraints: true }),
    camera: { zoom: camera.zoom, pan: camera.pan },
    writeCamera: next => setCamera({ ...next, userEdited: true }),
    size: viewportSize, lip: computedJoints.lip, head: computedJoints.head,
    onOpeningChoice: () => session.startJourney('name'),
    choicePoints: [
      { part: 'head', point: computedJoints.lip, radius: session.faceRadius },
      ...(['fingerTipR', 'fingerTipL'] as const).map(id => ({ part: 'hands' as const, point: computedJoints[id], radius: 12 })),
      ...(['toeR', 'toeL'] as const).map(id => ({ part: 'feet' as const, point: computedJoints[id], radius: 12 })),
    ],
  });
  useEffect(() => {
    table.checkChoice();
  }, [computedJoints, table.holding]);
  const readTaffyPose = useCallback(() => engine.getArmature(), [engine]);
  const liveJSON = useMemo(() => (jsonDraft === null ? serializePose(pose.armature, false) : jsonDraft), [pose.armature, jsonDraft]);
  const dualLaserVisual: DualLaserVisualState | null =
    introStage === 'input_name' && showDualLaserCalibration
      ? {
          right: {
            beamStart: {
              x: computedJoints.fingerTipR.x,
              y: computedJoints.fingerTipR.y,
            },
            beamEnd: dualLaserTargets.rightHandTarget,
            dotOpacity: 1,
          },
          left: {
            beamStart: {
              x: computedJoints.fingerTipL.x,
              y: computedJoints.fingerTipL.y,
            },
            beamEnd: dualLaserTargets.leftHandTarget,
            dotOpacity: 1,
          },
        }
      : null;

  const showChrome = true;
  const handleBeginPosing = useCallback(() => {
    setIntroStage('complete');
    fitSymmetricalView(viewportSizeRef.current);
  }, [fitSymmetricalView]);

  useEffect(() => {
    if (session.stage === 'off') return;
    const joints = computeArmature(createPosePreset('tpose', { ...engine.getArmature(), rootX: DEFAULT_CANVAS_ORIGIN.x, rootY: DEFAULT_CANVAS_ORIGIN.y }), DEFAULT_CANVAS_ORIGIN);
    const { width, height } = viewportSizeRef.current;
    let minX = joints.handL.x - 80, maxX = joints.handR.x + 80;
    if (minX > maxX) [minX, maxX] = [maxX - 160, minX + 160];
    let minY = joints.head.y - 300, maxY = engine.getConstraints().groundY + 90;
    if (session.stage === 'loading') { minX = joints.lip.x - 38; maxX = joints.lip.x + 38; minY = joints.lip.y - 38; maxY = joints.lip.y + 38; }
    else if (session.stage === 'choice') { minX = joints.lip.x - 230; maxX = joints.lip.x + 230; minY = joints.lip.y - 85; maxY = joints.lip.y + 125; }
    else if (session.stage === 'name') { minY = joints.lip.y - 300; maxY = joints.pelvis.y + 60; }
    else if (session.stage === 'artifact') { maxX = Math.max(maxX, joints.lip.x + 420); minY = joints.head.y - 180; maxY = joints.pelvis.y + 80; }
    const nextZoom = Math.min(width / (maxX - minX), (height - 110) / (maxY - minY));
    const target = { zoom: nextZoom, pan: { x: width / 2 - (minX + maxX) / 2 * nextZoom, y: (height + 70) / 2 - (minY + maxY) / 2 * nextZoom }, userEdited: false };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = cameraRef.current, start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const frame = reduced ? 6 : Math.min(6, Math.floor((now - start) / (1000 / 24)) + 1);
      const t = frame / 6, ease = t * t * (3 - 2 * t), overshoot = frame === 4 || frame === 5 ? .025 : 0;
      setCamera({ zoom: (from.zoom + (target.zoom - from.zoom) * ease) * (1 - overshoot), pan: { x: from.pan.x + (target.pan.x - from.pan.x) * ease, y: from.pan.y + (target.pan.y - from.pan.y) * ease }, userEdited: false });
      if (frame < 6) raf = requestAnimationFrame(step); else setCamera(target);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [session.stage, engine]);

  const tPoseActive = useMemo(
    () => isTPoseActiveOnScreen(pose.armature, constraints, DEFAULT_CANVAS_ORIGIN),
    [constraints, pose.armature]
  );

  return (
    <div
      className="pose-studio h-[100dvh] w-screen flex flex-col overflow-hidden"
      style={{ '--studio-color-activation': colorActivationLevel.toFixed(2) } as CSSProperties}
      data-true-greyscale={trueGreyscale}
      data-color-setting={colorSetting}
      data-model-view={legacyModel ? 'legacy' : 'fk'}
      data-film-intertitle={table.intertitle}
      data-greyscale-mode={greyscaleMode ? 'true' : 'false'}
      data-color-activation={colorActivationLevel.toFixed(2)}
      data-pencil-mode={pencilMode ? 'true' : 'false'}
      data-finger-guns-mode={fingerGunsMode ? 'true' : 'false'}
      data-pencil-stroke-count={pencilStrokes.length}
      data-stage-object-count={INTRO_STAGE_OBJECTS.length}
      data-jump-count={session.jumpCount}
      data-landed-jump-count={session.landedJumpCount}
      data-jump-phase={session.jumpState.phase}
      data-jump-elapsed={session.jumpState.elapsed}
      data-loin-clearance={session.jumpState.loinClearance}
      data-shin-length={session.jumpState.shinLength}
      data-snapback-enabled={snapback ? 'true' : 'false'}
      data-snapback-target={customSnapbackTarget ? 'pose' : 'tpose'}
      data-tpose-active={tPoseActive ? 'true' : 'false'}
    >
      {/* Top Control Bar — Hidden during initial intro, slides down when welcomed */}
      <header
        data-chrome-visible={showChrome ? 'true' : 'false'}
        aria-hidden={!showChrome}
        className={`studio-header px-2.5 sm:px-5 border-b flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 shrink-0 z-20 transition-all duration-500 ease-out ${
          showChrome
            ? 'min-h-[46px] py-1.5 border-b opacity-100 translate-y-0'
            : 'h-0 min-h-0 py-0 border-b-0 opacity-0 -translate-y-full pointer-events-none overflow-hidden'
        }`}
      >
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              fitSymmetricalView();
            }}
            data-testid="link-studio-home"
            aria-label="Fit the Bytruvyus posing canvas"
            className="studio-wordmark font-typewriter font-bold text-xs sm:text-base text-[#F4EFF9] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#D8B4FE]"
          >
            <span className="studio-seal" aria-hidden="true"><span>B</span></span>
            <span>BYTRUVYUS</span>
          </a>
          {pyrsonName && pyrsonName.toLowerCase() !== 'bytruvyus' && (
            <span className="font-typewriter text-xs sm:text-sm text-[#D8B4FE] truncate">
              · {pyrsonName}
            </span>
          )}
          {session.stage === 'off' && (
            <button
              type="button"
              data-testid="button-film-editor"
              aria-label={table.mode === 'off' ? 'Open Film Editor' : 'Close Film Editor'}
              aria-pressed={table.mode !== 'off'}
              title={table.mode === 'off' ? 'Film Editor' : 'Close Film Editor'}
              onClick={() => {
                cancelPoseTransition();
                if (table.mode === 'off') table.open(false);
                else table.close();
              }}
              className={`studio-control p-1 rounded-[2px] transition-opacity cursor-pointer ${
                table.mode !== 'off'
                  ? 'opacity-100 text-[#6EE7B7] bg-[#2C143B]'
                  : 'opacity-20 hover:opacity-100 focus-visible:opacity-100 text-[#9F8EAA] hover:text-[#FAF6FF] hover:bg-[#2A1D36]'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5">
          <div role="group" aria-label="Puppet model" className="flex gap-1">
            <button type="button" className="studio-control px-2 py-1 text-xs aria-pressed:text-[#6EE7B7]"
              aria-pressed={!legacyModel} onClick={() => setLegacyModel(false)}>FK</button>
            <button type="button" className="studio-control px-2 py-1 text-xs aria-pressed:text-[#6EE7B7]"
              aria-pressed={legacyModel} onClick={() => setLegacyModel(true)}>Legacy</button>
          </div>
          <span className="hidden lg:flex items-center gap-2 mr-2 font-vera text-[9px] tracking-[0.18em] text-[#9F8EAA]">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#79B98B]" />
            ARCHIVE PLATE / 22
          </span>
          <button
            type="button"
            onClick={handleCycleSolver}
            aria-pressed={constraints.interactionMode === 'fk'}
            data-testid="button-cycle-solver"
            title={
              constraints.interactionMode === 'fk'
                ? 'Switch to FABRIK IK mode'
                : 'Switch to FK direct joint rotation mode'
            }
            className="studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/14 text-[#D9CBE8] hover:text-[#FAF6FF] hover:bg-[#2A1D36] flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              {constraints.interactionMode === 'fk'
                ? 'FK'
                : `IK: ${SOLVER_LABELS.fabrik}`}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={constraints.softLimits}
            data-testid="button-toggle-limits"
            onClick={() =>
              handleUpdateRigSystems({ softLimits: !constraints.softLimits })
            }
            title="Toggle anatomical joint angle limits"
            className={`studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              constraints.softLimits
                ? 'bg-[#2C143B] border-[#D8B4FE]/40 text-[#FAF6FF]'
                : 'bg-[#1D1026] border-[#EBE0F5]/14 text-[#B8A9C9] hover:text-[#FAF6FF]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Limits</span>
          </button>

          <button
            type="button"
            aria-pressed={constraints.showDorsalSpines ?? false}
            data-testid="button-toggle-spines"
            onClick={() =>
              handleUpdateRigSystems({ showDorsalSpines: !(constraints.showDorsalSpines ?? false) })
            }
            title="Toggle Back mode: reveal the cardboard cutout bones and hips"
            className={`studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              (constraints.showDorsalSpines ?? false)
                ? 'bg-[#2C143B] border-[#D8B4FE]/40 text-[#FAF6FF]'
                : 'bg-[#1D1026] border-[#EBE0F5]/14 text-[#B8A9C9] hover:text-[#FAF6FF]'
            }`}
          >
            <span>{constraints.showDorsalSpines ?? false ? 'Back' : 'Front'}</span>
          </button>

          <button
            type="button"
            aria-pressed={snapback}
            data-testid="button-toggle-snapback"
            aria-label="Snapback"
            onClick={() => session.toggleSnapback()}
            title="Toggle elastic snapback to T-Pose on release"
            className={`studio-control px-2.5 py-1.5 font-vera text-[10px] font-bold rounded-[2px] border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              snapback
                ? customSnapbackTarget
                  ? 'bg-[#2C143B] border-[#A855F7]/70 text-[#FAF6FF]'
                  : 'bg-[#2C143B] border-[#D8B4FE]/40 text-[#FAF6FF]'
                : 'bg-[#1D1026] border-[#EBE0F5]/14 text-[#B8A9C9] hover:text-[#FAF6FF]'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${customSnapbackTarget && snapback ? 'text-[#D8B4FE]' : ''}`} />
            <span className="hidden sm:inline">
              {customSnapbackTarget ? 'Snapback · Pose' : 'Snapback'}
            </span>
          </button>

          <span
            data-testid="pose-diagnostics"
            title="Live pose energy and ground contact diagnostics"
            className="hidden 2xl:inline font-typewriter text-[9px] text-[#9F8EAA] tabular-nums whitespace-nowrap"
          >
            E:{Math.round(computePoseEnergy(engine.getArmature()).normalized * 100)}% ·{' '}
            {snapshot.groundContact.groundedFootCount > 0 ||
            snapshot.groundContact.groundedBodyContact
              ? 'GROUND'
              : 'AIR'}
          </span>

          <span className="hidden lg:inline-block h-4 w-px bg-[#EBE0F5]/14 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => { cancelPoseTransition(); session.fullReset(); }}
            data-testid="button-reset-t-pose"
            title="Revert to T-pose"
            className="studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white hover:bg-[#2C143B] flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>T-Pose</span>
          </button>

          <button
            type="button"
            aria-pressed={colorSetting !== 'color'}
            data-testid="button-toggle-greyscale"
            data-color-setting={colorSetting}
            onClick={cycleColorSetting}
            title="Cycle 3-setting color system: Greyscale (selective highlights) → True Greyscale → Color"
            className={`studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              colorSetting === 'true-greyscale'
                ? 'bg-[#18181B] border-[#E4E4E7]/70 text-[#FAFAFA]'
                : colorSetting === 'greyscale'
                ? 'bg-[#2C143B] border-[#C084FC]/70 text-[#FAF6FF]'
                : 'bg-[#1D1026] border-[#6EE7B7]/60 text-[#FAF6FF]'
            }`}
          >
            <Contrast
              className={`w-3.5 h-3.5 ${
                colorSetting === 'true-greyscale'
                  ? 'text-[#E4E4E7]'
                  : colorSetting === 'greyscale'
                  ? 'text-[#C084FC]'
                  : 'text-[#6EE7B7]'
              }`}
            />
            <span className="hidden sm:inline">
              {colorSetting === 'true-greyscale'
                ? 'True Greyscale'
                : colorSetting === 'greyscale'
                ? 'Greyscale'
                : 'Color'}
            </span>
            <span className="flex items-center gap-0.5 ml-0.5" aria-hidden="true">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  colorSetting === 'greyscale' ? 'bg-[#C084FC]' : 'bg-[#EBE0F5]/25'
                }`}
              />
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  colorSetting === 'true-greyscale' ? 'bg-[#FAFAFA]' : 'bg-[#EBE0F5]/25'
                }`}
              />
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  colorSetting === 'color' ? 'bg-[#6EE7B7]' : 'bg-[#EBE0F5]/25'
                }`}
              />
            </span>
          </button>



          <button
            type="button"
            aria-pressed={darkMode}
            data-testid="button-toggle-lighting"
            onClick={() => setDarkMode((prev) => !prev)}
            title="Toggle Dark Mode"
            className={`studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              darkMode
                ? 'bg-[#FAF6FF] border-white text-[#16001E]'
                : 'bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white'
            }`}
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
          </button>

          <div
            title={`Active Viewport Mode: ${viewportProfile.deviceType.toUpperCase()} (${viewportProfile.width}x${viewportProfile.height})`}
            className="hidden xl:flex items-center gap-1.5 px-2 py-1 rounded-[2px] bg-[#1D1026]/80 border border-[#EBE0F5]/10 text-[10px] font-vera text-[#A78BFA] whitespace-nowrap"
          >
            <span className="w-2 h-2 rounded-full bg-[#34D399] animate-pulse" />
            <span className="capitalize">{viewportProfile.deviceType}</span>
          </div>

          <button
            ref={helpButtonRef}
            type="button"
            aria-expanded={showHelp}
            data-testid="button-toggle-help"
            onClick={() => setShowHelp((prev) => !prev)}
            title="Toggle Pose Studio Guide (?)"
            className={`studio-control px-2 sm:px-2.5 py-1 sm:py-1.5 font-vera text-[10px] font-bold rounded-[2px] border flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              showHelp
                ? 'bg-[#2C143B] border-[#6EE7B7] text-[#FAF6FF]'
                : 'bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white hover:bg-[#2C143B]'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#6EE7B7]" />
            <span className="hidden sm:inline">Guide</span>
          </button>

          {table.mode === 'off' && (
            <PuppetControls
              session={session}
              onStart={() => {
                cancelPoseTransition();
                table.open(true);
              }}
              onExit={() => {
                cancelPoseTransition();
                session.exitJourney();
              }}
              onReset={() => {
                cancelPoseTransition();
                preservedPoseRef.current = null;
                preservedReleaseRef.current = null;
                session.fullReset();
              }}
            />
          )}
        </div>
      </header>

      {/* Primary Interactive Posing Canvas */}
      <main className="flex-1 w-full min-w-0 min-h-0 flex flex-col relative"
        onPointerDownCapture={event => {
          if (!hasDragged && event.isTrusted && event.button === 0 &&
              (event.target as Element).closest('[data-world-canvas]')) {
            firstDrag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          }
        }}
        onPointerMoveCapture={event => {
          const start = firstDrag.current;
          if (start?.id === event.pointerId && (event.buttons & 1) &&
              Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 4) {
            firstDrag.current = null;
            setHasDragged(true);
          }
        }}
        onPointerUpCapture={() => { firstDrag.current = null; }}
        onPointerCancelCapture={() => { firstDrag.current = null; }}
      >
        <BookStageCanvas
          pageId={pageId}
          grid={DEFAULT_GRID}
          legacyModel={legacyModel}
          darkMode={darkMode}
          greyscaleMode={greyscaleMode}
          pencilMode={pencilMode}
          fingerGunsMode={fingerGunsMode}
          inkBullets={inkBullets}
          onInkBulletsChange={setInkBullets}
          pencilStrokes={pencilStrokes}
          onPencilStrokesChange={setPencilStrokes}
          onPencilLiftChange={setPencilLifted}
          zoom={camera.zoom}
          pan={camera.pan}
          armature={pose.armature}
          computedJoints={computedJoints}
          selectedJointId={selectedJointId}
          hitRadiusMultiplier={viewportProfile.isTouch ? viewportProfile.hitRadiusMultiplier : 1}
          onZoomChange={handleZoomChange}
          onPanChange={handlePanChange}
          onViewportResize={handleViewportResize}
          onCursorMove={handleCursorMove}
          onSelectJoint={id => { setSelectedJointId(id); session.select(id); }}
          onUpdateArmature={handleUpdateArmature}
          onAnimateArmature={handleAnimateArmature}
          isPoseTransitioning={isPoseTransitioning}
          onCancelPoseTransition={cancelPoseTransition}
          onCommitPoseHistory={commitPoseHistory}
          rigSystems={constraints}
          snapbackEnabled={snapback}
          showDorsalSpines={constraints.showDorsalSpines ?? false}
          onStartPressurePlate={() => session.cancelRecovery()}
          onCommitPressurePlate={(pose, height) => session.moveGround(pose, height)}
          planquetteReachActive={session.stage === 'name' || session.confirming || session.drawing || session.stage === 'absorb'}
          inputBlocked={session.airborne || (table.mode === 'play' && !table.holding)}
          inputResetKey={session.resetVersion}
          confirmationActive={session.confirming}
          faceplateReachActive={session.stage === 'choice' || table.holding}
          onGestureStart={(id, mode) => session.begin(id, mode)}
          onHoverWorld={point => session.hover(point)}
          onConfirmPointer={(point, command) => session.confirmPointer(point, command)}
          onPinJoint={id => { cancelPoseTransition(); session.select(id); session.togglePin(id); }}
          onOrbSegment={(shot, from, to) => session.orbSegment(shot, from, to)}
          onFaceplateDragChange={handleFaceplateDragChange}
          onFaceplateDragMove={handleFaceplateDragMove}
          onPlanquetteDragChange={handlePlanquetteDragChange}
          onPlanquetteDragMove={handlePlanquetteDragMove}
          onDragEnd={info => {
            if (info && !session.release(table.mode === 'edit' ? { ...info, preservePose: true } : info) && table.mode === 'off') {
              handleElastiHoseSnap(info);
            }
          }}
          onCanvasClick={() => { if (!session.confirming) handleCanvasClick(); }}
          onColorActivationChange={setColorActivationLevel}
          energyBurstVisual={energyBurstVisual}
          fingerLaserVisual={fingerLaserVisual}
          recoilFrame={recoilFrame}
          dualLaserVisual={dualLaserVisual}
          transitionTelemetry={transitionTelemetry}
          suppressHeavyFilter={
            viewportProfile.isLowPerformance ||
            introStage !== 'complete' ||
            Boolean(energyBurstVisual?.active) ||
            isPoseTransitioning ||
            recoilFrame > 0
          }
          worldOverlay={<>
            <JourneyOverlay session={session} legacyModel={legacyModel} darkMode={darkMode} greyscaleMode={greyscaleMode} />
            {table.overlay}
            {table.mode === 'off' && session.stage === 'off' && (
              <g pointerEvents="none" transform={`translate(${(computedJoints.footL.x + computedJoints.footR.x) / 2}, ${Math.max(computedJoints.footL.y, computedJoints.footR.y, computedJoints.toeL.y, computedJoints.toeR.y) + 18 / camera.zoom}) scale(${1 / camera.zoom})`}>
                <text textAnchor="middle" className={`pose-first-drag font-vera text-xs ${hasDragged ? 'pose-first-drag-erased' : ''}`}
                  aria-hidden={hasDragged || undefined} fill={darkMode ? '#F4EFF9' : '#301A3C'}>Drag joints to pose</text>
              </g>
            )}
          </>}
        />

        {/* Modular Canvas Tool Icons — Pencil & Finger Guns */}
        {showChrome && table.mode !== 'play' && (
          <div
            data-testid="canvas-modular-tools"
            aria-label="Canvas tools"
            className="absolute top-3 left-3 z-20 flex flex-col items-start gap-1.5 pointer-events-none"
          >
            {/* Pencil Module */}
            <div
              data-canvas-module="pencil"
              className="studio-menu-surface pointer-events-auto flex items-center gap-1 p-0.5 rounded-[2px] border border-[#EBE0F5]/22 bg-[#14091C]/88 shadow-md backdrop-blur-sm"
            >
              <button
                type="button"
                aria-pressed={pencilMode}
                aria-label={pencilMode ? (pencilLifted ? 'Pencil lifted' : 'Pencil down') : 'Toggle Pencil mode'}
                data-testid="button-toggle-pencil"
                onClick={() => setPencilMode((prev) => !prev)}
                title={
                  pencilMode
                    ? `${pencilLifted ? 'Pencil lifted (release Shift to draw)' : 'Pencil down (hold Shift to lift)'} · Click or press P to turn off`
                    : 'Pencil mode (P) · Turn fingertip lasers into drawing pencils'
                }
                className={`studio-control relative w-8 h-8 rounded-[2px] border flex items-center justify-center transition-colors cursor-pointer ${
                  pencilMode
                    ? 'bg-[#2C143B] border-[#4ADE80]/80 text-[#FAF6FF]'
                    : 'bg-[#1D1026]/90 border-[#EBE0F5]/18 text-[#EFEAF4] hover:text-white hover:bg-[#2A1D36]'
                }`}
              >
                <Pencil className={`w-4 h-4 ${pencilMode ? 'text-[#4ADE80]' : ''}`} />
                {pencilMode && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
                      pencilLifted ? 'bg-[#F59E0B]' : 'bg-[#4ADE80]'
                    }`}
                  />
                )}
              </button>
              {pencilStrokes.length > 0 && (
                <button
                  type="button"
                  data-testid="button-clear-pencil"
                  aria-label={`Clear ${pencilStrokes.length} saved pencil stroke${pencilStrokes.length === 1 ? '' : 's'}`}
                  onClick={() => setPencilStrokes([])}
                  title={`Clear ${pencilStrokes.length} saved pencil stroke${pencilStrokes.length === 1 ? '' : 's'}`}
                  className="studio-control h-8 px-2 font-typewriter text-[10px] font-bold rounded-[2px] border bg-[#1D1026]/90 border-[#EBE0F5]/18 text-[#D9CBE8] hover:text-white hover:bg-[#2C143B] flex items-center gap-1 cursor-pointer"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{pencilStrokes.length}</span>
                </button>
              )}
            </div>

            {/* Finger Guns Module */}
            <div
              data-canvas-module="finger-guns"
              className="studio-menu-surface pointer-events-auto flex items-center gap-1 p-0.5 rounded-[2px] border border-[#EBE0F5]/22 bg-[#14091C]/88 shadow-md backdrop-blur-sm"
            >
              <button
                type="button"
                aria-pressed={fingerGunsMode}
                aria-label="Toggle Finger Guns mode"
                data-testid="button-toggle-finger-guns"
                onClick={() => setFingerGunsMode((prev) => !prev)}
                title="Finger Guns · Pull back thumb to cock, click canvas to shoot"
                className={`studio-control relative w-8 h-8 rounded-[2px] border flex items-center justify-center transition-colors cursor-pointer ${
                  fingerGunsMode
                    ? 'bg-[#2C143B] border-[#F59E0B]/80 text-[#FAF6FF]'
                    : 'bg-[#1D1026]/90 border-[#EBE0F5]/18 text-[#EFEAF4] hover:text-white hover:bg-[#2A1D36]'
                }`}
              >
                <Crosshair className={`w-4 h-4 ${fingerGunsMode ? 'text-[#F59E0B]' : ''}`} />
              </button>
              {fingerGunsMode && (
                <button
                  type="button"
                  data-testid="button-reload-finger-guns"
                  aria-label="Reload ink bullets"
                  onClick={() => setInkBullets((prev) => reloadInkBullets(prev))}
                  title="Reload ink bullets (R)"
                  className={`studio-control h-8 px-2 font-typewriter text-[10px] font-bold rounded-[2px] border flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                    inkBullets.remaining <= 0
                      ? 'bg-[#450A0A] border-[#F87171]/80 text-[#FEE2E2] animate-pulse'
                      : 'bg-[#1D1026]/90 border-[#F59E0B]/45 text-[#FDE68A] hover:bg-[#2C143B]'
                  }`}
                >
                  <span className="tabular-nums">
                    {Number.isFinite(inkBullets.remaining)
                      ? `${inkBullets.remaining}/${inkBullets.capacity}`
                      : 'INF'}
                  </span>
                  {inkBullets.remaining <= 0 && <span>RELOAD</span>}
                </button>
              )}
            </div>
          </div>
        )}



        {showChrome && showHelp && (
          <aside
            ref={helpPanelRef}
            data-testid="help-panel"
            aria-label="Pose Studio Help"
            className="studio-menu-surface absolute top-2 right-3 sm:right-6 z-30 w-[min(360px,calc(100vw-24px))] rounded-[2px] border border-[#EBE0F5]/30 bg-[#14091C]/95 text-[#FAF6FF] shadow-lg backdrop-blur-sm"
          >
            <div className="px-3.5 py-2.5 border-b border-[#EBE0F5]/18 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-[#6EE7B7] shrink-0" />
                <h2 className="font-typewriter text-sm font-bold text-[#FAF6FF]">
                  Pose Studio Guide
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close help guide"
                data-testid="button-close-help"
                onClick={() => setShowHelp(false)}
                className="p-1 rounded-[2px] text-[#D9CBE8] hover:text-white hover:bg-[#2A1D36] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <dl className="px-3.5 py-3 space-y-2.5 font-vera text-[11.5px] leading-relaxed">
              <div>
                <dt className="font-bold text-[#6EE7B7]">Hands, Fingers &amp; Thumbs</dt>
                <dd className="text-[#E9DFF3]">
                  Drag a wrist dot for arm IK, the palm to rotate the whole hand, the finger blade to rotate independently, or the thumb (couples partner past 90°).
                </dd>
              </div>
              <div>
                <dt className="font-bold text-[#6EE7B7]">Faceplate Cannon</dt>
                <dd className="text-[#E9DFF3]">
                  Hold and drag the faceplate to lock in and charge; releasing fires the faceplate itself, which bounces off the stage boundary and snaps back to the head.
                </dd>
              </div>
              <div>
                <dt className="font-bold text-[#6EE7B7]">Snapback &amp; T-Pose</dt>
                <dd className="text-[#E9DFF3]">
                  Snapback defaults on in the top bar. Toggle it off to hold any pose, or double-click Snapback whenever the rig differs from T-Pose to make the current pose your snapback target until you click T-Pose.
                </dd>
              </div>
              <div>
                <dt className="font-bold text-[#6EE7B7]">Ground &amp; Weight Absorption</dt>
                <dd className="text-[#E9DFF3]">
                  Drag the green ground line vertically: ankle anchors shift first with level feet, and toes absorb weight once ankles leave the ground.
                </dd>
              </div>
              <div>
                <dt className="font-bold text-[#6EE7B7]">Pencil Mode (P), Finger Guns &amp; Color System</dt>
                <dd className="text-[#E9DFF3]">
                  Use the modular Pencil and Finger Guns icons on the canvas. Press P to turn extended fingertip lasers into drawing pencils with saved lines (hold Shift to lift). In Finger Guns mode, pull back a thumb to cock it at 11 o’clock, then click the canvas to fire (press R to reload). Cycle the 3-setting color button between Greyscale, True Greyscale, and Color.
                </dd>
              </div>
              <div>
                <dt className="font-bold text-[#6EE7B7]">Limits &amp; Undo</dt>
                <dd className="text-[#E9DFF3]">
                  Hold Shift while dragging for FK. Press Cmd/Ctrl+Z to undo, or drag the green ground line vertically.
                </dd>
              </div>
            </dl>
          </aside>
        )}

      </main>

      {/* Bottom Coordinate & Camera Bar — Hidden during initial intro, slides in when welcomed */}
      {table.controls}
      <footer
        data-chrome-visible={showChrome ? 'true' : 'false'}
        aria-hidden={!showChrome}
        className={`studio-footer px-3 sm:px-6 border-t flex flex-wrap items-center justify-between gap-x-3 gap-y-1 shrink-0 z-20 text-[11px] overflow-hidden transition-all duration-500 ease-out ${
          showChrome
            ? 'min-h-9 py-1 border-t opacity-100 translate-y-0'
            : 'h-0 border-t-0 opacity-0 translate-y-full pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 overflow-hidden whitespace-nowrap font-vera tabular-nums">
          <span data-testid="text-cursor-x">
            <span className="text-[#9E8EB3] mr-1">X</span>
            <span ref={cursorXRef} className="font-typewriter font-bold text-[#FAF6FF]">
              +0.00 pyx
            </span>
          </span>
          <span data-testid="text-cursor-y">
            <span className="text-[#9E8EB3] mr-1">Y</span>
            <span ref={cursorYRef} className="font-typewriter font-bold text-[#FAF6FF]">
              +0.00 pyx
            </span>
          </span>
          <span className="hidden sm:inline text-[#9E8EB3]">·</span>
          <span data-testid="text-selected-joint" className="hidden sm:inline text-[#C8B2E0]">
            {selectedSpec ? `${selectedSpec.label} (${selectedSpec.shortCode})` : selectedJointId}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0 tabular-nums">
          <button
            type="button"
            onClick={() => handleZoomDelta(-0.05)}
            data-testid="button-zoom-out-5"
            aria-label="Zoom out 5%"
            title="Zoom out 5%"
            className="px-1.5 py-0.5 font-typewriter font-bold text-[10.5px] text-[#E6DCF0] hover:bg-[#2A1D36] rounded-[2px] cursor-pointer"
          >
            --
          </button>
          <button
            type="button"
            onClick={() => handleZoomDelta(-0.01)}
            data-testid="button-zoom-out"
            aria-label="Zoom out 1%"
            title="Zoom out 1%"
            className="p-1.5 text-[#E6DCF0] hover:bg-[#2A1D36] rounded-[2px] cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSetExactZoom(1.0)}
            data-testid="button-zoom-exact"
            title="Set 100% scale"
            className="px-2 py-0.5 font-typewriter font-bold text-[11px] text-[#FAF6FF] hover:bg-[#2A1D36] rounded-[2px] cursor-pointer min-w-[44px] text-center whitespace-nowrap"
          >
            {(camera.zoom * 100).toFixed(0)}%
          </button>
          <button
            type="button"
            onClick={() => handleZoomDelta(0.01)}
            data-testid="button-zoom-in"
            aria-label="Zoom in 1%"
            title="Zoom in 1%"
            className="p-1.5 text-[#E6DCF0] hover:bg-[#2A1D36] rounded-[2px] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomDelta(0.05)}
            data-testid="button-zoom-in-5"
            aria-label="Zoom in 5%"
            title="Zoom in 5%"
            className="px-1.5 py-0.5 font-typewriter font-bold text-[10.5px] text-[#E6DCF0] hover:bg-[#2A1D36] rounded-[2px] cursor-pointer"
          >
            ++
          </button>
          <button
            type="button"
            onClick={() => fitSymmetricalView()}
            data-testid="button-fit-canvas"
            title="Fit symmetrically to window"
            className="px-2 py-0.5 font-vera font-bold text-[10.5px] text-[#D8B4FE] hover:bg-[#2A1D36] rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit</span>
          </button>
        </div>
        <div aria-label="Pose JSON controls" role="group" className="studio-menu-surface min-w-0 flex-[1_1_22rem] flex flex-nowrap overflow-x-auto items-center gap-1 rounded-sm px-2 py-1 text-[11px] text-[#FAF6FF]">
          <label htmlFor="pose-json">JSON</label>
          <textarea id="pose-json" ref={jsonField} rows={1} wrap="off" spellCheck={false}
            className="h-6 min-w-20 flex-1 resize-none overflow-hidden whitespace-nowrap rounded-sm bg-[#302238] px-1.5 py-0.5 font-mono text-[11px] leading-5 text-[#FAF6FF]"
            value={liveJSON}
            onFocus={e => {
              jsonFocusSnapshotRef.current = e.currentTarget.value;
              setJsonDraft(e.currentTarget.value);
              e.currentTarget.select();
            }}
            onBlur={() => {
              if (
                jsonDraft !== null &&
                jsonFocusSnapshotRef.current !== null &&
                jsonDraft === jsonFocusSnapshotRef.current
              ) {
                setJsonDraft(null);
              }
              jsonFocusSnapshotRef.current = null;
            }}
            onChange={e => { setJsonDraft(e.target.value); setJsonNotice(''); }}
          />
          <button type="button" className="shrink-0 cursor-pointer px-1 hover:text-[#6EE7B7]" onClick={async () => {
            try { await navigator.clipboard.writeText(liveJSON); setJsonNotice('Copied'); }
            catch { jsonField.current?.focus(); jsonField.current?.select(); setJsonNotice('Use Ctrl/Cmd+C'); }
          }}>Copy</button>
          <button type="button" className="shrink-0 cursor-pointer px-1 hover:text-[#6EE7B7]" onClick={async () => {
            try { setJsonDraft(await navigator.clipboard.readText()); setJsonNotice('Ready to apply'); }
            catch { jsonField.current?.focus(); jsonField.current?.select(); setJsonNotice('Paste into the field'); }
          }}>Paste</button>
          {jsonDraft !== null && <>
            <button type="button" className="shrink-0 cursor-pointer px-1 text-[#6EE7B7] hover:underline" onClick={() => {
              try { applyPoseText(jsonDraft); setJsonDraft(null); setJsonNotice('Applied'); }
              catch { setJsonNotice('Invalid pose JSON'); }
            }}>Apply</button>
            <button type="button" className="shrink-0 cursor-pointer px-1 hover:text-[#D8B4FE]" onClick={() => { setJsonDraft(null); setJsonNotice(''); }}>Live</button>
          </>}
          <button
            type="button"
            onClick={() => downloadText('bitruvius-pose.json', serializePose(engine.getArmature()))}
            title="Export versioned Bitruvius JSON pose"
            className="studio-control px-2 py-1 font-vera text-[10px] font-bold rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white hover:bg-[#2C143B] shrink-0 cursor-pointer"
          >Save</button>
          <button
            type="button"
            onClick={() => downloadText('bitruvius-pose.lottie.json', serializeLottiePose(engine.getArmature()))}
            title="Export Lottie-compatible pose timeline"
            className="studio-control px-2 py-1 font-vera text-[10px] font-bold rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white hover:bg-[#2C143B] shrink-0 cursor-pointer"
          >Lottie</button>
          <button
            type="button"
            onClick={() => poseFileInputRef.current?.click()}
            title="Import a Bitruvius JSON pose"
            className="studio-control px-2 py-1 font-vera text-[10px] font-bold rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white hover:bg-[#2C143B] shrink-0 cursor-pointer"
          >Load</button>
          <TaffyEngine readPose={readTaffyPose} onStart={() => { setPencilMode(false); session.stopDrawing(); }} />
          <input ref={poseFileInputRef} type="file" accept="application/json,.json" className="hidden" onChange={handleImportPose} />
          <span role="status">{jsonNotice}</span>
        </div>
      </footer>
    </div>
  );
}
