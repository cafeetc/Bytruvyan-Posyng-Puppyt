import { DEFAULT_CANVAS_ORIGIN } from '../engine/PoseEngine';
import { ArmatureState, Point2D, RigSystemsConfig } from '../types/rig';
import { createPosePreset, hasArmaturePoseDelta } from './kinematics';

export interface CustomSnapbackTarget {
  armature: ArmatureState;
  pressurePlateY?: number;
}

export function createCanonicalRestTPose(
  canvasOrigin: Point2D = DEFAULT_CANVAS_ORIGIN
): ArmatureState {
  return {
    ...createPosePreset('tpose'),
    rootX: canvasOrigin.x,
    rootY: canvasOrigin.y,
    isAnchorPinned: true,
    hipToggleSign: 1,
  };
}

export function isTPoseActiveOnScreen(
  armature: ArmatureState,
  constraints: Pick<RigSystemsConfig, 'groundY' | 'pressurePlateY'>,
  canvasOrigin: Point2D = DEFAULT_CANVAS_ORIGIN
): boolean {
  const canonical = createCanonicalRestTPose(canvasOrigin);
  if (hasArmaturePoseDelta(armature, canonical, 1e-3)) {
    return false;
  }
  if (
    constraints.pressurePlateY !== undefined &&
    Math.abs(constraints.pressurePlateY - constraints.groundY) > 1e-2
  ) {
    return false;
  }
  return true;
}

export function captureSnapbackTarget(
  armature: ArmatureState,
  constraints: Pick<RigSystemsConfig, 'groundY' | 'pressurePlateY'>,
  canvasOrigin: Point2D = DEFAULT_CANVAS_ORIGIN
): { activated: boolean; target: CustomSnapbackTarget | null } {
  if (isTPoseActiveOnScreen(armature, constraints, canvasOrigin)) {
    return { activated: false, target: null };
  }
  return {
    activated: true,
    target: {
      armature: structuredClone(armature),
      pressurePlateY: constraints.pressurePlateY,
    },
  };
}

export function resolveSnapbackDestination(options: {
  snapbackEnabled: boolean;
  customTarget: CustomSnapbackTarget | null;
  currentArmature: ArmatureState;
  canvasOrigin?: Point2D;
}): {
  shouldSnapBack: boolean;
  shouldResetToTPose: boolean;
  targetArmature: ArmatureState;
  targetPressurePlateY: number | undefined;
} {
  const canvasOrigin = options.canvasOrigin ?? DEFAULT_CANVAS_ORIGIN;
  if (!options.snapbackEnabled) {
    return {
      shouldSnapBack: false,
      shouldResetToTPose: false,
      targetArmature: options.currentArmature,
      targetPressurePlateY: undefined,
    };
  }

  if (options.customTarget) {
    return {
      shouldSnapBack: true,
      shouldResetToTPose: false,
      targetArmature: structuredClone(options.customTarget.armature),
      targetPressurePlateY: options.customTarget.pressurePlateY,
    };
  }

  const canonicalTPose = createPosePreset('tpose', {
    ...options.currentArmature,
    rootX: canvasOrigin.x,
    rootY: canvasOrigin.y,
    isAnchorPinned: true,
    hipToggleSign: 1,
  });

  return {
    shouldSnapBack: true,
    shouldResetToTPose: true,
    targetArmature: canonicalTPose,
    targetPressurePlateY: undefined,
  };
}
