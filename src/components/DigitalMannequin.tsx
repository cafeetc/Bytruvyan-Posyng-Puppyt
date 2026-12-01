// Static cutout geometry from the audited Bytruvyus FK HTML, in shared rig rest coordinates.
import fkCutout from '../data/refinedCutout.json';
import { settleJointMagnets, type JointMagnetPart, type JointMagnetOffsets } from '../utils/jointMagnet';
import { resolveBooleanTone } from '../utils/booleanPalette';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  COLLAR_LINK_SCALE,
  TORSO_HANDLE_CENTER_SVG,
} from '../data/digitalRig';
import { ArmatureState, ComputedJoint, JointId, Point2D } from '../types/rig';
import {
  applyAffine,
  computeSvgBoneMatrix,
  getShoulderSwivelMaxSeparationPx,
  HIP_BRIDGE_LINK_STAGE_PX,
  solveToggleHinge2Link,
} from '../utils/kinematics';
import {
  FACEPLATE_SPOTLIGHT_REACH_MULTIPLIER,
  SenseOrbVisualFrame,
  computeFaceOuterPoint,
  computeFaceplateGreenCharge,
  computeFaceplateSpotlightMetrics,
  computeOrbSmearTransform,
  smoothstep01,
} from '../utils/introFraming';
import { HIGH_ENERGY_POSE_THRESHOLD } from '../utils/frameProjection';
import { PUPPYT_TO_EVOLVED_SCALE } from '../utils/proportions';
import {
  blendHexColors,
  desaturateHex,
  resolveMannequinPalette,
} from '../utils/colorPalette';
import { getPencilPaletteForSide } from '../utils/pencilStrokes';

interface DigitalMannequinProps {
  armature: ArmatureState;
  computedJoints: Record<JointId, ComputedJoint>;
  selectedJointId: JointId;
  zoom: number;
  darkMode: boolean;
  greyscaleMode?: boolean;
  pencilMode?: boolean;
  isPanning: boolean;
  isMotionActive?: boolean;
  isPosing?: boolean;
  suppressHeavyFilter?: boolean;
  poseEnergy?: number;
  poseEnergyCentroid?: Point2D;
  isCursorStopped?: boolean;
  isFaceplateActive?: boolean;
  activeLaserSide?: 'R' | 'L' | 'both' | null;
  showDorsalSpines?: boolean;
  hasFireball?: boolean;
  recoilFrame?: number;
  faceplateGazeTarget?: Point2D | null;
  faceplateLightProgress?: number;
  faceplateAbsorbProgress?: number;
  faceplateShootProgress?: number;
  faceplateProjectile?: SenseOrbVisualFrame | null;
  faceplateChargeLock?: number;
  faceplateScreenDim?: number;
  onPointerDownJoint: (e: React.PointerEvent<SVGGElement>, jointId: JointId) => void;
  onPointerDownBone: (e: React.PointerEvent<SVGElement>, jointId: JointId) => void;
  onPointerDownHipToggle?: (e: React.PointerEvent<SVGElement>) => void;
  onPointerDownArmSwivel?: (e: React.PointerEvent<SVGGElement>, side: 'R' | 'L') => void;
  onPointerDownNeckCollarMagnet: (e: React.PointerEvent<SVGGElement>) => void;
  onResetNeckCollarMagnet: () => void;
  onPointerDownShoulderSwivelMagnet?: (e: React.PointerEvent<SVGGElement>) => void;
  onResetShoulderSwivelMagnet?: () => void;
  onPointerDownTorso: (e: React.PointerEvent<SVGGElement>, center: Point2D) => void;
  onHoverJoint?: (id: JointId | null) => void;
  legacyModel?: boolean;
  hitRadiusMultiplier?: number;
  isLowPerformance?: boolean;
}

function toMatrixAttr(m: readonly [number, number, number, number, number, number]): string {
  return `matrix(${m[0].toFixed(5)} ${m[1].toFixed(5)} ${m[2].toFixed(5)} ${m[3].toFixed(5)} ${m[4].toFixed(2)} ${m[5].toFixed(2)})`;
}

function makeBridgePoints(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfWidth: number
): string {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) {
    return `${ax - halfWidth},${ay - halfWidth} ${ax + halfWidth},${ay - halfWidth} ${ax + halfWidth},${ay + halfWidth} ${ax - halfWidth},${ay + halfWidth}`;
  }
  const nx = (-dy / len) * halfWidth;
  const ny = (dx / len) * halfWidth;
  return `${(ax + nx).toFixed(2)},${(ay + ny).toFixed(2)} ${(ax - nx).toFixed(2)},${(ay - ny).toFixed(2)} ${(bx - nx).toFixed(2)},${(by - ny).toFixed(2)} ${(bx + nx).toFixed(2)},${(by + ny).toFixed(2)}`;
}

export const DigitalMannequin: React.FC<DigitalMannequinProps> = React.memo(({
  armature,
  computedJoints,
  selectedJointId,
  zoom,
  darkMode,
  greyscaleMode = false,
  pencilMode = false,
  isPanning,
  isMotionActive = false,
  isPosing = false,
  suppressHeavyFilter = false,
  poseEnergy = 0,
  poseEnergyCentroid,
  isCursorStopped = false,
  isFaceplateActive = false,
  activeLaserSide = null,
  showDorsalSpines = false,
  hasFireball = false,
  recoilFrame = 0,
  faceplateGazeTarget = null,
  faceplateLightProgress = 0,
  faceplateAbsorbProgress = 0,
  faceplateShootProgress = 0,
  faceplateProjectile = null,
  faceplateChargeLock = 0,
  faceplateScreenDim,
  onPointerDownJoint,
  onPointerDownBone,
  onPointerDownHipToggle,
  onPointerDownArmSwivel,
  onPointerDownNeckCollarMagnet,
  onResetNeckCollarMagnet,
  onPointerDownShoulderSwivelMagnet,
  onResetShoulderSwivelMagnet,
  onPointerDownTorso,
  onHoverJoint,
  legacyModel = true,
  hitRadiusMultiplier = 1,
  isLowPerformance = false,
}) => {
  const highEnergyCharge =
    poseEnergy >= HIGH_ENERGY_POSE_THRESHOLD
      ? Math.min(1, (poseEnergy - HIGH_ENERGY_POSE_THRESHOLD) / (1 - HIGH_ENERGY_POSE_THRESHOLD) * 0.7 + 0.3)
      : 0;
  const [hoveredJointId, setHoveredJointId] = useState<JointId | null>(null);
  const [isTorsoHovered, setIsTorsoHovered] = useState(false);
  const [isWaistHovered, setIsWaistHovered] = useState(false);
  const isModelHovered = hoveredJointId !== null || isTorsoHovered || isWaistHovered;
  const isModelEngaged = isPosing || isMotionActive;

  const hoverStackRef = useRef<{
    stackIds: JointId[];
    currentIndex: number;
    timerId: number | null;
  }>({
    stackIds: [],
    currentIndex: 0,
    timerId: null,
  });
  const selectedJoint = computedJoints[selectedJointId];
  const faceplateScale = Math.max(0.5, armature.joints.lip?.scaleWidth ?? 1);
  const faceplateRadiusPx = 30 * 0.85 * faceplateScale;
  const spotlightMetrics = computeFaceplateSpotlightMetrics(
    faceplateRadiusPx,
    isCursorStopped
  );
  const absorbEased = smoothstep01(faceplateAbsorbProgress);
  const shootEased = smoothstep01(faceplateShootProgress);
  const dimMix = Math.max(0, Math.min(1, faceplateScreenDim ?? shootEased));
  const legacyPalette = resolveMannequinPalette({
    darkMode,
    greyscaleMode,
    isModelActive: isModelEngaged,
    isModelHovered,
    hoveredJointId,
    selectedJointId,
    isFaceplateActive,
    isFaceplateChargingOrShooting: absorbEased > 0.02 || shootEased > 0.02,
    hasFireball,
    activeLaserSide,
    pencilMode,
    isPoseActive: isPosing || isMotionActive,
  });
  const tone = (id: string) => resolveBooleanTone(id, { darkMode, greyscaleMode });
  const palette = legacyModel ? legacyPalette : {
    ...legacyPalette,
    jointFillHex: tone('green.joint'), jointRingHex: tone('green.secondary'),
    jointIKFillHex: tone('purple.primary'), jointIKRingHex: tone('purple.cool'),
    jointFKFillHex: tone('green.joint'), jointFKRingHex: tone('green.secondary'),
    jointPinFillHex: tone('yellow.warm'), jointPinRingHex: tone('yellow.green'),
    jointSwivelAccentHex: tone('green.joint'),
    activeJointHighlightHex: tone('green.secondary'),
    backFillHex: tone('green.deep'), thumbBaseHex: tone('purple.medium'),
    // Ordinary strain stays within the purple family. Red is reserved for emergencies.
    strainCrimsonHex: tone('purple.cool'),
    fingertipRCapHex: tone('purple.primary'), fingertipRRingHex: tone('green.secondary'),
    fingertipLCapHex: tone('green.secondary'), fingertipLRingHex: tone('purple.primary'),
  };
  const faceplateCharge = computeFaceplateGreenCharge(
    faceplateAbsorbProgress,
    faceplateShootProgress,
    darkMode || greyscaleMode
  );
  const blendMode = darkMode ? 'normal' : 'multiply';
  const inkOpacity = 0.94;
  const edgeThreshold = 38;
  const paperGrain = 0.35;
  const bleedDispScale = Number((1.0 + paperGrain * 3.4).toFixed(2));
  const haloStdDev = Number((Math.max(0.4, 2.4 - (edgeThreshold / 100) * 1.8)).toFixed(2));
  const coreStdDev = Number((Math.max(0.15, 0.75 - (edgeThreshold / 100) * 0.55)).toFixed(2));
  const alphaSlope = Number((1.0 + (edgeThreshold / 100) * 0.65).toFixed(2));
  const bodyFill = 'url(#bitruvius-ink-body-grad)';
  const faceFill = 'url(#bitruvius-face-grad)';
  const greenJoint = palette.jointFillHex;
  const greenGlow = palette.jointRingHex;
  const hoverAccent = palette.activeJointHighlightHex;
  const activeAccent = palette.activeJointHighlightHex;
  const darkGreenFill = palette.backFillHex;
  const strainRed = palette.strainCrimsonHex;
  const thumbBaseHex = palette.thumbBaseHex;
  const getSwivelFill = (id: JointId) => (hoveredJointId === id ? faceFill : darkGreenFill);
  const getSpineFill = () => (hoveredJointId === 'lumbar' || hoveredJointId === 'thorax' ? faceFill : darkGreenFill);
  const getHipFill = (id: JointId) => (hoveredJointId === id ? faceFill : darkGreenFill);

  const isTorsoRevealed = isTorsoHovered || Boolean(isPosing);

  const thumbStrainR = computedJoints.thumbR.thumbLockStrainRatio ?? 0;
  const thumbStrainL = computedJoints.thumbL.thumbLockStrainRatio ?? 0;
  const thumbFillR =
    thumbStrainR > 0
      ? blendHexColors(thumbBaseHex, strainRed, Math.min(1, thumbStrainR * 0.92))
      : thumbBaseHex;
  const thumbFillL =
    thumbStrainL > 0
      ? blendHexColors(thumbBaseHex, strainRed, Math.min(1, thumbStrainL * 0.92))
      : thumbBaseHex;
  const armFillR =
    thumbStrainR > 0.08
      ? blendHexColors(palette.bodyStops[1], strainRed, Math.min(0.8, thumbStrainR * 0.72))
      : bodyFill;
  const armFillL =
    thumbStrainL > 0.08
      ? blendHexColors(palette.bodyStops[1], strainRed, Math.min(0.8, thumbStrainL * 0.72))
      : bodyFill;

  const svgMatrices = useMemo(() => {
    const m = (id: JointId, mirrorX = false) =>
      computeSvgBoneMatrix(computedJoints[id].boneMatrix, mirrorX);

    return {
      pelvis: m('pelvis'),
      lumbar: m('lumbar'),
      thorax: m('thorax'),
      neck: m('neck'),
      head: m('head'),
      lip: m('lip'),
      swivelR: m('swivelR', true),
      swivelL: m('swivelL', false),
      braceR: m('braceR', true),
      clavOuterR: m('clavOuterR', true),
      braceL: m('braceL', false),
      clavOuterL: m('clavOuterL', false),
      humerusR: m('humerusR', true),
      humerusL: m('humerusL', false),
      forearmR: m('forearmR', true),
      forearmL: m('forearmL', false),
      handR: m('handR', true),
      fingerR: m('fingerR', true),
      thumbR: m('thumbR', true),
      handL: m('handL', false),
      fingerL: m('fingerL', false),
      thumbL: m('thumbL', false),
      hipR: m('hipR', false),
      hipL: m('hipL', true),
      femurR: m('femurR', false),
      femurL: m('femurL', true),
      shinR: m('shinR', false),
      shinL: m('shinL', true),
      footR: m('footR', false),
      footL: m('footL', true),
    };
  }, [computedJoints]);
  const torsoCenter = useMemo(
    () =>
      applyAffine(
        svgMatrices.lumbar,
        TORSO_HANDLE_CENTER_SVG[0],
        TORSO_HANDLE_CENTER_SVG[1]
      ),
    [svgMatrices.lumbar]
  );

  const hipToggle = useMemo(
    () =>
      solveToggleHinge2Link(
        computedJoints.femurR,
        computedJoints.femurL,
        HIP_BRIDGE_LINK_STAGE_PX * (armature.joints.pelvis?.scaleWidth ?? 1),
        armature.hipToggleSign ?? 1,
        computedJoints.pelvis
      ),
    [
      armature.hipToggleSign,
      armature.joints.pelvis?.scaleWidth,
      computedJoints.femurL,
      computedJoints.femurR,
      computedJoints.pelvis,
    ]
  );

  // 25 interactive green joints centered squarely over each joint radius, swivels & body centers
  const jointHandles = useMemo(() => {
    const pelvisCenter = applyAffine(svgMatrices.pelvis, 824, 996);
    const spineSwivelCenter = applyAffine(svgMatrices.lumbar, 824, 860);
    const shoulderSwivelRCenter = applyAffine(svgMatrices.swivelR, 873.5, 821.5);
    const shoulderSwivelLCenter = applyAffine(svgMatrices.swivelL, 873.5, 821.5);
    const clavMidRCenter = applyAffine(svgMatrices.clavOuterR, 873.5, 685.5);
    const clavMidLCenter = applyAffine(svgMatrices.clavOuterL, 873.5, 685.5);
    const hipSwivelRCenter = applyAffine(svgMatrices.hipR, 808.5, 1015.9);
    const hipSwivelLCenter = applyAffine(svgMatrices.hipL, 808.5, 1015.9);

    const list: Array<{ id: JointId; x: number; y: number; radiusName: string }> = [
      { id: 'lip', x: computedJoints.lip.x, y: computedJoints.lip.y, radiusName: 'face' },
      { id: 'neck', x: computedJoints.neck.x, y: computedJoints.neck.y, radiusName: 'neck-collar' },
      { id: 'thorax', x: computedJoints.thorax.x, y: computedJoints.thorax.y, radiusName: 'clavicle' },
      { id: 'lumbar', x: spineSwivelCenter.x, y: spineSwivelCenter.y, radiusName: 'spine-swivel' },
      { id: 'swivelR', x: shoulderSwivelRCenter.x, y: shoulderSwivelRCenter.y, radiusName: 'shoulder-swivel-r' },
      { id: 'swivelL', x: shoulderSwivelLCenter.x, y: shoulderSwivelLCenter.y, radiusName: 'shoulder-swivel-l' },
      { id: 'clavOuterR', x: clavMidRCenter.x, y: clavMidRCenter.y, radiusName: 'clavicle-mid-r' },
      { id: 'clavOuterL', x: clavMidLCenter.x, y: clavMidLCenter.y, radiusName: 'clavicle-mid-l' },
      { id: 'pelvis', x: pelvisCenter.x, y: pelvisCenter.y, radiusName: 'waist' },
      { id: 'hipR', x: hipSwivelRCenter.x, y: hipSwivelRCenter.y, radiusName: 'hip-swivel-r' },
      { id: 'hipL', x: hipSwivelLCenter.x, y: hipSwivelLCenter.y, radiusName: 'hip-swivel-l' },
      { id: 'humerusR', x: computedJoints.humerusR.x, y: computedJoints.humerusR.y, radiusName: 'shoulder-r' },
      { id: 'forearmR', x: computedJoints.forearmR.x, y: computedJoints.forearmR.y, radiusName: 'elbow-r' },
      { id: 'handR', x: computedJoints.handR.x, y: computedJoints.handR.y, radiusName: 'wrist-r' },
      { id: 'thumbTipR', x: computedJoints.thumbTipR.x, y: computedJoints.thumbTipR.y, radiusName: 'thumb-tip-r' },
      { id: 'fingerTipR', x: computedJoints.fingerTipR.x, y: computedJoints.fingerTipR.y, radiusName: 'finger-tip-r' },
      { id: 'humerusL', x: computedJoints.humerusL.x, y: computedJoints.humerusL.y, radiusName: 'shoulder-l' },
      { id: 'forearmL', x: computedJoints.forearmL.x, y: computedJoints.forearmL.y, radiusName: 'elbow-l' },
      { id: 'handL', x: computedJoints.handL.x, y: computedJoints.handL.y, radiusName: 'wrist-l' },
      { id: 'thumbTipL', x: computedJoints.thumbTipL.x, y: computedJoints.thumbTipL.y, radiusName: 'thumb-tip-l' },
      { id: 'fingerTipL', x: computedJoints.fingerTipL.x, y: computedJoints.fingerTipL.y, radiusName: 'finger-tip-l' },
      { id: 'femurR', x: computedJoints.femurR.x, y: computedJoints.femurR.y, radiusName: 'hip-r' },
      { id: 'shinR', x: computedJoints.shinR.x, y: computedJoints.shinR.y, radiusName: 'knee-r' },
      { id: 'footR', x: computedJoints.footR.x, y: computedJoints.footR.y, radiusName: 'ankle-r' },
      { id: 'toeR', x: computedJoints.toeR.x, y: computedJoints.toeR.y, radiusName: 'toe-r' },
      { id: 'femurL', x: computedJoints.femurL.x, y: computedJoints.femurL.y, radiusName: 'hip-l' },
      { id: 'shinL', x: computedJoints.shinL.x, y: computedJoints.shinL.y, radiusName: 'knee-l' },
      { id: 'footL', x: computedJoints.footL.x, y: computedJoints.footL.y, radiusName: 'ankle-l' },
      { id: 'toeL', x: computedJoints.toeL.x, y: computedJoints.toeL.y, radiusName: 'toe-l' },
      { id: 'head', x: computedJoints.head.x, y: computedJoints.head.y, radiusName: 'crown' },
    ];
    return list;
  }, [
    computedJoints,
    svgMatrices.clavOuterL,
    svgMatrices.clavOuterR,
    svgMatrices.hipL,
    svgMatrices.hipR,
    svgMatrices.lumbar,
    svgMatrices.pelvis,
    svgMatrices.swivelL,
    svgMatrices.swivelR,
  ]);

  const armSwivelHandles = useMemo(() => {
    const midR = applyAffine(svgMatrices.humerusR, 1018, 688);
    const midL = applyAffine(svgMatrices.humerusL, 1018, 688);
    return [
      {
        side: 'R' as const,
        x: midR.x,
        y: midR.y,
        deg: armature.armSwivelR ?? 0,
        reverseFactor: computedJoints.humerusR.armReverseFactor ?? 1,
      },
      {
        side: 'L' as const,
        x: midL.x,
        y: midL.y,
        deg: armature.armSwivelL ?? 0,
        reverseFactor: computedJoints.humerusL.armReverseFactor ?? 1,
      },
    ];
  }, [
    armature.armSwivelL,
    armature.armSwivelR,
    computedJoints.humerusL.armReverseFactor,
    computedJoints.humerusR.armReverseFactor,
    svgMatrices.humerusL,
    svgMatrices.humerusR,
  ]);

  const segStroke = (jointId: JointId) => {
    if (jointId === 'fingerR' || jointId === 'fingerL') {
      if (hoveredJointId === jointId) return hoverAccent;
      return palette.bodyBaseOutlineHex ?? 'none';
    }
    if (selectedJointId === jointId) return activeAccent;
    if (hoveredJointId === jointId) return hoverAccent;
    return palette.bodyBaseOutlineHex ?? 'none';
  };

  const segStrokeWidth = (jointId: JointId) => {
    if (jointId === 'fingerR' || jointId === 'fingerL') {
      if (hoveredJointId === jointId) return 1.5;
      return palette.bodyBaseOutlineWidth;
    }
    if (selectedJointId === jointId) return 1.8;
    if (hoveredJointId === jointId) return 1.5;
    return palette.bodyBaseOutlineWidth;
  };

  const segStrokeOpacity = (jointId: JointId) => {
    if (jointId === 'fingerR' || jointId === 'fingerL') {
      if (hoveredJointId === jointId) return darkMode ? 0.65 : 0.4;
      return palette.bodyBaseOutlineHex ? 0.68 : 0;
    }
    if (selectedJointId === jointId) return darkMode ? 0.78 : 0.56;
    if (hoveredJointId === jointId) return darkMode ? 0.65 : 0.4;
    return palette.bodyBaseOutlineHex ? 0.68 : 0;
  };

  const [jointMagnetOffsets, setJointMagnetOffsets] = useState<JointMagnetOffsets>({});
  const magnetOffsetsRef = useRef<JointMagnetOffsets>({});
  const magnetParts = useMemo(() => {
    if (legacyModel || isPosing || isMotionActive) return [];
    const visible = fkCutout.filter(part => showDorsalSpines || ![6,7,8,14,15].includes(part.sourcePart));
    const layers = visible.map((part) => {
      const id = part.id as keyof typeof svgMatrices;
      const registration = part.registration as [number,number,number,number,number,number];
      const world = (x: number,y: number) => {
        const local = applyAffine(registration,x,y);
        return applyAffine(svgMatrices[id],local.x,local.y);
      };
      const markers = part.shapes.filter(shape => shape.attrs['data-asset-joint'] === 'true').map(shape => {
        const x=Number(shape.attrs['data-center-x']), y=Number(shape.attrs['data-center-y']);
        const center=world(x,y), radius=Number(shape.attrs['data-joint-radius']);
        const edgeX=world(x+radius,y), edgeY=world(x,y+radius);
        return { center, radius: Math.max(Math.hypot(edgeX.x-center.x,edgeX.y-center.y),
          Math.hypot(edgeY.x-center.x,edgeY.y-center.y)) };
      });
      const pivot = computedJoints[id];
      const nearest = [...markers].sort((a,b) => Math.hypot(a.center.x-pivot.x,a.center.y-pivot.y)
        - Math.hypot(b.center.x-pivot.x,b.center.y-pivot.y))[0];
      return { key:`${part.id}-${part.sourcePart}`, id, markers, nearest };
    });
    return layers.map(layer => {
      const primary = layers.find(candidate => candidate.id === layer.id);
      // Decorative plates follow their anatomical owner without an independent attraction.
      if (primary && primary !== layer) return { key:layer.key,parentKey:primary.key,
        center:layer.nearest?.center ?? computedJoints[layer.id],radius:0 };
      let parentId = computedJoints[layer.id].spec.parentId;
      let parent: typeof layer | undefined;
      const visited = new Set<JointId>([layer.id]);
      while (parentId && !visited.has(parentId)) {
        visited.add(parentId);
        parent=layers.find(candidate => candidate.id===parentId);
        if (parent) break;
        parentId=computedJoints[parentId].spec.parentId;
      }
      const anchor=layer.nearest;
      const target=anchor && parent ? [...parent.markers].sort((a,b) =>
        Math.hypot(a.center.x-anchor.center.x,a.center.y-anchor.center.y)
        - Math.hypot(b.center.x-anchor.center.x,b.center.y-anchor.center.y))[0] : undefined;
      return { key:layer.key,parentKey:parent?.key,center:anchor?.center ?? computedJoints[layer.id],
        radius:anchor?.radius ?? 0, parentCenter:target?.center,parentRadius:target?.radius };
    }) satisfies JointMagnetPart[];
  }, [computedJoints, svgMatrices, legacyModel, showDorsalSpines, isPosing, isMotionActive]);

  const magnetSignature = JSON.stringify(magnetParts);
  useEffect(() => {
    // Pause all attraction during active manipulation or playback. Never write to the rig.
    if (legacyModel || isPosing || isMotionActive) return;
    let frame=0, previousTime: number | null=null;
    const tick=(time: number) => {
      const before=magnetOffsetsRef.current;
      const next=settleJointMagnets(magnetParts,before,previousTime === null ? 1/60 : (time-previousTime)/1000);
      previousTime=time;
      const changed=Object.entries(next).some(([key,value]) =>
        Math.abs(value.x-(before[key]?.x ?? 0))>.0001 || Math.abs(value.y-(before[key]?.y ?? 0))>.0001);
      if (changed) { magnetOffsetsRef.current=next; setJointMagnetOffsets(next); frame=requestAnimationFrame(tick); }
    };
    frame=requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [magnetSignature, legacyModel, isPosing, isMotionActive]);

  const bindSegment = (jointId: JointId) => ({
    'data-joint-id': jointId,
    strokeOpacity: segStrokeOpacity(jointId),
    style: { cursor: isPanning ? 'grabbing' : 'pointer' } as React.CSSProperties,
    onPointerEnter: () => {
      setHoveredJointId(jointId);
      onHoverJoint?.(jointId);
    },
    onPointerLeave: () => {
      setHoveredJointId(null);
      onHoverJoint?.(null);
    },
    onPointerDown: (e: React.PointerEvent<SVGElement>) => onPointerDownBone(e, jointId),
  });

  return (
    <g
      data-digital-bones="true"
      data-model-style={legacyModel ? 'svg-pose-full' : 'fk-cutout'}
      data-model-color={palette.bodyStops[1]}
      data-joint-color={palette.jointFillHex}
      data-faceplate-color={palette.faceplateStops[1]}
      data-faceplate-mode={greyscaleMode || darkMode ? 'purple' : 'green'}
      data-faceplate-full-sat={palette.faceplateIsFullSat ? 'true' : 'false'}
      data-fingertip-r-full-sat={palette.fingertipRFullSat ? 'true' : 'false'}
      data-fingertip-l-full-sat={palette.fingertipLFullSat ? 'true' : 'false'}
      data-greyscale-mode={greyscaleMode ? 'true' : 'false'}
      data-model-hovered={isModelHovered ? 'true' : 'false'}
      data-selection-glow={greenGlow}
      data-prometheus-wings="removed"
      style={
        legacyModel && darkMode && !isMotionActive
          ? {
              filter: greyscaleMode
                ? 'drop-shadow(0 0 1.4px rgba(220, 220, 224, 0.35))'
                : 'drop-shadow(0 0 1.4px rgba(187, 247, 208, 0.35))',
            }
          : undefined
      }
    >
      <defs>
        {/* Natural iron-gall plum (light) / luminous light-green (dark) / subtle greyscale ink gradients */}
        <linearGradient id="bitruvius-ink-body-grad" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor={palette.bodyStops[0]} stopOpacity={darkMode ? 0.96 : 0.87} />
          <stop offset="52%" stopColor={palette.bodyStops[1]} stopOpacity={darkMode ? 0.97 : 0.90} />
          <stop offset="100%" stopColor={palette.bodyStops[2]} stopOpacity={darkMode ? 0.96 : 0.89} />
        </linearGradient>

        <radialGradient id="bitruvius-face-grad" cx="42%" cy="38%" r="65%">
          <stop offset="0%" stopColor={palette.faceplateStops[0]} stopOpacity={0.96} />
          <stop offset="60%" stopColor={palette.faceplateStops[1]} stopOpacity={0.98} />
          <stop offset="100%" stopColor={palette.faceplateStops[2]} stopOpacity={1} />
        </radialGradient>

        {/* Subtle Leonardo pen cross-hatching texture */}
        <pattern
          id="bitruvius-hatch-pattern"
          width="8"
          height="8"
          patternTransform="rotate(32)"
          patternUnits="userSpaceOnUse"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke={darkMode ? palette.jointRingHex : '#180222'}
            strokeWidth="0.65"
            strokeOpacity={darkMode ? 0.09 : 0.14}
          />
        </pattern>

        <filter
          id="bitruvius-ink-bleed"
          x="-6%"
          y="-6%"
          width="112%"
          height="112%"
          colorInterpolationFilters="sRGB"
        >
          {/* Organic capillary edge feathering & plate grain driven by CompositeFilter */}
          <feTurbulence
            type="fractalNoise"
            baseFrequency={0.05 + paperGrain * 0.04}
            numOctaves="1"
            seed="7"
            result="paperNoise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="paperNoise"
            scale={bleedDispScale}
            xChannelSelector="R"
            yChannelSelector="G"
            result="bleedDisplaced"
          />
          <feGaussianBlur
            in="bleedDisplaced"
            stdDeviation={haloStdDev}
            result="bleedHalo"
          />
          <feComponentTransfer in="bleedHalo" result="bleedSoft">
            <feFuncA type="linear" slope={darkMode ? 0.38 : Math.max(0.12, 0.32 - edgeThreshold * 0.002)} />
          </feComponentTransfer>
          <feGaussianBlur
            in="bleedDisplaced"
            stdDeviation={coreStdDev}
            result="featheredCore"
          />
          <feComponentTransfer in="featheredCore" result="thresholdCore">
            <feFuncA type="linear" slope={alphaSlope} intercept={-(edgeThreshold * 0.0018)} />
          </feComponentTransfer>
          <feMerge>
            <feMergeNode in="bleedSoft" />
            <feMergeNode in="thresholdCore" />
          </feMerge>
        </filter>

        {/* Division-style translucent shadow-in-light spotlight feathered at the same halo rate */}
        <filter
          id="bitruvius-division-spotlight-filter"
          x="-40%"
          y="-40%"
          width="180%"
          height="180%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation={haloStdDev} result="spotlightFeather" />
          <feComponentTransfer in="spotlightFeather" result="spotlightShadowDivision">
            <feFuncA type="linear" slope={darkMode ? 0.54 : 0.72} />
          </feComponentTransfer>
        </filter>

        <radialGradient id="bitruvius-faceplate-spotlight-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={darkMode ? '#1A0B24' : '#16001E'} stopOpacity={0} />
          <stop offset="32%" stopColor={darkMode ? '#221030' : '#16001E'} stopOpacity={darkMode ? 0.06 : 0.08} />
          <stop offset="48%" stopColor={darkMode ? '#2B153D' : '#1A0624'} stopOpacity={darkMode ? 0.24 : 0.28} />
          <stop offset="60%" stopColor={darkMode ? '#241133' : '#16001E'} stopOpacity={darkMode ? 0.2 : 0.22} />
          <stop offset="80%" stopColor={darkMode ? '#1E0D2B' : '#16001E'} stopOpacity={darkMode ? 0.08 : 0.09} />
          <stop offset="93%" stopColor={darkMode ? '#1A0B24' : '#16001E'} stopOpacity={darkMode ? 0.02 : 0.025} />
          <stop offset="100%" stopColor={darkMode ? '#1A0B24' : '#16001E'} stopOpacity={0} />
        </radialGradient>
        <radialGradient id="bitruvius-faceplate-emission-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#86EFAC" stopOpacity="0.94" />
          <stop offset="30%" stopColor="#22C55E" stopOpacity="0.72" />
          <stop offset="65%" stopColor="#16A34A" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#15803D" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="bitruvius-faceplate-charge-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#BBF7D0" stopOpacity="0.98" />
          <stop offset="45%" stopColor="#22C55E" stopOpacity="0.90" />
          <stop offset="85%" stopColor="#16A34A" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#15803D" stopOpacity="0.28" />
        </radialGradient>
        <radialGradient id="bitruvius-pose-energy-aura-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#D1FAE5" stopOpacity="0.46" />
          <stop offset="38%" stopColor="#4ADE80" stopOpacity="0.34" />
          <stop offset="72%" stopColor="#10B981" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#059669" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="bitruvius-faceplate-fireball-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFBEB" stopOpacity="1" />
          <stop offset="25%" stopColor="#FDE047" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#FB923C" stopOpacity="0.9" />
          <stop offset="75%" stopColor="#EF4444" stopOpacity="0.8" />
          <stop offset="90%" stopColor="#9333EA" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#3B0764" stopOpacity="0" />
        </radialGradient>
      </defs>

      {legacyModel && <>
      {/* Crisp 2D sense spotlight ring around faceplate — never cut off by filter bbox bounds */}
      <g
        data-faceplate-spotlight="true"
        data-spotlight-state={
          shootEased > 0.02
            ? 'emitting'
            : absorbEased > 0.02 || isFaceplateActive
            ? 'absorbing'
            : isCursorStopped
            ? 'max'
            : 'moving'
        }
        data-spotlight-scale={(spotlightMetrics.scale * (1 - 0.82 * absorbEased)).toFixed(2)}
        transform={`translate(${computedJoints.lip.x.toFixed(2)}, ${computedJoints.lip.y.toFixed(2)})`}
        pointerEvents="none"
        style={{
          opacity: Math.max(0.08, 1 - 0.92 * absorbEased),
        }}
      >
        <g
          style={{
            transform: `scale(${spotlightMetrics.scale * (1 - 0.82 * absorbEased)})`,
            transformOrigin: '0px 0px',
            transition:
              isFaceplateActive || isMotionActive || absorbEased > 0.01
                ? undefined
                : 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <circle
            r={spotlightMetrics.baseRadiusPx}
            fill={palette.faceplateSpotlightFillHex}
            fillOpacity={darkMode ? 0.14 : 0.12}
            stroke={blendHexColors(palette.faceplateSpotlightStrokeHex, '#FFFFFF', dimMix)}
            strokeOpacity={0.34 + 0.56 * dimMix}
            strokeWidth={1.25 + 0.55 * dimMix}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </g>
      {/* Selected joint parent reference axis ray */}
      {selectedJoint && selectedJoint.parentX !== null && selectedJoint.parentY !== null && (
        <line
          x1={selectedJoint.parentX}
          y1={selectedJoint.parentY}
          x2={
            selectedJoint.parentX +
            Math.cos(((selectedJoint.worldAngle - selectedJoint.localAngle) * Math.PI) / 180) * 68
          }
          y2={
            selectedJoint.parentY +
            Math.sin(((selectedJoint.worldAngle - selectedJoint.localAngle) * Math.PI) / 180) * 68
          }
          stroke={greenGlow}
          strokeOpacity={0.48}
          strokeWidth={1.1}
          strokeDasharray="4 3"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}

      {/* High-energy green pose aura around kinetic center while held */}
      {highEnergyCharge > 0.01 && !isFaceplateActive && poseEnergyCentroid && (
        <g
          data-pose-energy-aura="true"
          data-pose-energy-charge={highEnergyCharge.toFixed(2)}
          transform={`translate(${poseEnergyCentroid.x.toFixed(2)}, ${poseEnergyCentroid.y.toFixed(2)})`}
          pointerEvents="none"
          style={{ mixBlendMode: darkMode ? 'screen' : 'multiply' }}
        >
          <circle
            r={64 + highEnergyCharge * 84}
            fill="url(#bitruvius-pose-energy-aura-grad)"
            opacity={0.38 + highEnergyCharge * 0.44}
          />
          <circle
            r={28 + highEnergyCharge * 38}
            fill="none"
            stroke="#34D399"
            strokeOpacity={0.28 + highEnergyCharge * 0.52}
            strokeWidth={1.6}
            strokeDasharray="6 4"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}

      </>}
      {/* Body silhouette with natural ink-on-paper multiply wash & subtle capillary edge feathering (live filter bypassed during active transitions/drags/intro) */}
      <g
        data-ink-bleed-body="true"
        data-show-spines={showDorsalSpines ? 'true' : 'false'}
        data-recoil-frame={recoilFrame > 0 ? String(recoilFrame) : undefined}
        data-is-posing={isPosing ? 'true' : 'false'}
        data-has-fireball={hasFireball ? 'true' : undefined}
        filter={!legacyModel || isMotionActive || suppressHeavyFilter ? undefined : 'url(#bitruvius-ink-bleed)'}
        opacity={legacyModel ? inkOpacity : 1}
        style={legacyModel ? { mixBlendMode: blendMode } : undefined}
      >
      {legacyModel ? <>
      {/* Pelvis / Waist Core matching body_pose_full_b3b6bf24.svg silhouette */}
      <g
        transform={toMatrixAttr(svgMatrices.pelvis)}
        fill={bodyFill}
        stroke={segStroke('pelvis')}
        strokeWidth={segStrokeWidth('pelvis')}
        {...bindSegment('pelvis')}
      >
        <path
          data-shape-id="waist"
          d="M824,953 C808,958 790,968 770,985 C745,1008 735,1032 735,1058 C736,1090 752,1118 780,1132 C800,1140 812,1140 825,1140 C842,1140 862,1138 880,1126 C905,1110 918,1085 918,1058 C918,1030 905,1005 880,980 C862,964 842,956 824,953 Z"
          vectorEffect="non-scaling-stroke"
        />
      </g>

      {/* Right Leg (Anatomical R -> screen left) */}
      <g>
        <g
          transform={toMatrixAttr(svgMatrices.femurR)}
          fill={bodyFill}
          stroke={segStroke('femurR')}
          strokeWidth={segStrokeWidth('femurR')}
          {...bindSegment('femurR')}
        >
          {/* Shifted upper thigh ball from body_pose_full_b3b6bf24.svg, joint pivot at (787, 1100) */}
          <circle cx="780" cy="1100" r="38" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="femur-r"
            points="814.4,1116.2 671.8,1357.1 650.2,1346.9 745.6,1083.8"
            vectorEffect="non-scaling-stroke"
          />
          <circle cx="661" cy="1352" r="12" vectorEffect="non-scaling-stroke" />
          {showDorsalSpines && (
            <g data-dorsal-spine="femur-r" pointerEvents="none">
              <line x1="765" y1="1120" x2="675" y2="1335" stroke={faceFill} strokeWidth={4.2} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="755" y1="1150" x2="775" y2="1145" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="735" y1="1195" x2="755" y2="1190" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="715" y1="1240" x2="735" y2="1235" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="695" y1="1285" x2="715" y2="1280" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.shinR)}
          fill={bodyFill}
          stroke={segStroke('shinR')}
          strokeWidth={segStrokeWidth('shinR')}
          {...bindSegment('shinR')}
        >
          {/* Knee circle radius centered squarely on shinR pivot (661, 1352) */}
          <circle cx="661" cy="1352" r="24" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="shin-r"
            points="683.4,1360.5 557.4,1651.2 540.6,1644.8 638.6,1343.5"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="shin-r" pointerEvents="none">
              <line x1="650" y1="1375" x2="560" y2="1625" stroke={faceFill} strokeWidth={3.8} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="630" y1="1420" x2="650" y2="1415" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="610" y1="1475" x2="630" y2="1470" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="590" y1="1530" x2="610" y2="1525" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="570" y1="1585" x2="590" y2="1580" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.footR)}
          fill={bodyFill}
          stroke={segStroke('footR')}
          strokeWidth={segStrokeWidth('footR')}
          {...bindSegment('footR')}
        >
          {/* Ankle ball radius centered squarely on footR pivot (548, 1650) */}
          <circle cx="548" cy="1650" r="22" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="foot-r"
            points="367.9,1629.9 545.0,1671.8 551.0,1628.2 370.1,1614.1"
            vectorEffect="non-scaling-stroke"
          />
          <circle cx="369" cy="1622" r="8" vectorEffect="non-scaling-stroke" />
          {showDorsalSpines && (
            <g data-dorsal-spine="foot-r" pointerEvents="none">
              <line x1="535" y1="1646" x2="385" y2="1624" stroke={faceFill} strokeWidth={3.5} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="495" y1="1635" x2="495" y2="1655" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="455" y1="1630" x2="455" y2="1650" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="415" y1="1625" x2="415" y2="1645" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
      </g>

      {/* Left Leg (Anatomical L -> screen right, mirrored around x = 824) */}
      <g>
        <g
          transform={toMatrixAttr(svgMatrices.femurL)}
          fill={bodyFill}
          stroke={segStroke('femurL')}
          strokeWidth={segStrokeWidth('femurL')}
          {...bindSegment('femurL')}
        >
          <circle cx="780" cy="1100" r="38" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="femur-l"
            points="814.4,1116.2 671.8,1357.1 650.2,1346.9 745.6,1083.8"
            vectorEffect="non-scaling-stroke"
          />
          <circle cx="661" cy="1352" r="12" vectorEffect="non-scaling-stroke" />
          {showDorsalSpines && (
            <g data-dorsal-spine="femur-l" pointerEvents="none">
              <line x1="765" y1="1120" x2="675" y2="1335" stroke={faceFill} strokeWidth={4.2} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="755" y1="1150" x2="775" y2="1145" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="735" y1="1195" x2="755" y2="1190" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="715" y1="1240" x2="735" y2="1235" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="695" y1="1285" x2="715" y2="1280" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.shinL)}
          fill={bodyFill}
          stroke={segStroke('shinL')}
          strokeWidth={segStrokeWidth('shinL')}
          {...bindSegment('shinL')}
        >
          <circle cx="661" cy="1352" r="24" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="shin-l"
            points="683.4,1360.5 557.4,1651.2 540.6,1644.8 638.6,1343.5"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="shin-l" pointerEvents="none">
              <line x1="650" y1="1375" x2="560" y2="1625" stroke={faceFill} strokeWidth={3.8} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="630" y1="1420" x2="650" y2="1415" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="610" y1="1475" x2="630" y2="1470" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="590" y1="1530" x2="610" y2="1525" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="570" y1="1585" x2="590" y2="1580" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.footL)}
          fill={bodyFill}
          stroke={segStroke('footL')}
          strokeWidth={segStrokeWidth('footL')}
          {...bindSegment('footL')}
        >
          <circle cx="548" cy="1650" r="22" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="foot-l"
            points="367.9,1629.9 545.0,1671.8 551.0,1628.2 370.1,1614.1"
            vectorEffect="non-scaling-stroke"
          />
          <circle cx="369" cy="1622" r="8" vectorEffect="non-scaling-stroke" />
          {showDorsalSpines && (
            <g data-dorsal-spine="foot-l" pointerEvents="none">
              <line x1="535" y1="1646" x2="385" y2="1624" stroke={faceFill} strokeWidth={3.5} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="495" y1="1635" x2="495" y2="1655" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="455" y1="1630" x2="455" y2="1650" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="415" y1="1625" x2="415" y2="1645" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
      </g>

      {/* Back-mode hip bones: hidden in the clean front-facing cardboard view. */}
      {showDorsalSpines && (
        <>
      {/* Active Hip-Thigh Extension Silhouettes (bodyFill upper-thigh flare + faceFill inner swivel) */}
      <g
        transform={toMatrixAttr(svgMatrices.hipR)}
        fill={bodyFill}
        stroke={segStroke('hipR')}
        strokeWidth={segStrokeWidth('hipR')}
        {...bindSegment('hipR')}
      >
        <path
          data-shape-id="hip-thigh-flare-r"
          d="M824,953 C803,959 778,982 762,1014 C746,1045 741,1078 743,1102 C746,1124 762,1138 782,1138 C802,1138 818,1120 822,1096 C825,1056 826,994 824,953 Z"
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g
        transform={toMatrixAttr(svgMatrices.hipL)}
        fill={bodyFill}
        stroke={segStroke('hipL')}
        strokeWidth={segStrokeWidth('hipL')}
        {...bindSegment('hipL')}
      >
        <path
          data-shape-id="hip-thigh-flare-l"
          d="M824,953 C803,959 778,982 762,1014 C746,1045 741,1078 743,1102 C746,1124 762,1138 782,1138 C802,1138 818,1120 822,1096 C825,1056 826,994 824,953 Z"
          vectorEffect="non-scaling-stroke"
        />
      </g>
      {/* Two-Bone Rigid Toggle-Hinge Hip Bridge (Left Anchor -> Center Knee P_mid -> Right Anchor) */}
      <g
        fill={faceFill}
        stroke={segStroke('pelvis')}
        strokeWidth={segStrokeWidth('pelvis')}
        data-hip-bridge-control="true"
        data-hip-toggle-state={hipToggle.state}
        style={{ cursor: isPanning ? 'grabbing' : 'ns-resize' }}
        onPointerDown={(e) => {
          if (onPointerDownHipToggle) {
            onPointerDownHipToggle(e);
          } else {
            onPointerDownBone(e, 'pelvis');
          }
        }}
      >
        <polygon
          data-shape-id="hip-bridge-left"
          points={makeBridgePoints(
            hipToggle.pLeft.x,
            hipToggle.pLeft.y,
            hipToggle.pMid.x,
            hipToggle.pMid.y,
            5.0
          )}
          vectorEffect="non-scaling-stroke"
        />
        <polygon
          data-shape-id="hip-bridge-right"
          points={makeBridgePoints(
            hipToggle.pMid.x,
            hipToggle.pMid.y,
            hipToggle.pRight.x,
            hipToggle.pRight.y,
            5.0
          )}
          vectorEffect="non-scaling-stroke"
        />
        <circle
          data-shape-id="hip-toggle-left-pin"
          cx={hipToggle.pLeft.x}
          cy={hipToggle.pLeft.y}
          r={6.5}
          vectorEffect="non-scaling-stroke"
        />
        <circle
          data-shape-id="hip-toggle-knee"
          cx={hipToggle.pMid.x}
          cy={hipToggle.pMid.y}
          r={7.5}
          vectorEffect="non-scaling-stroke"
        />
        <circle
          data-shape-id="hip-toggle-right-pin"
          cx={hipToggle.pRight.x}
          cy={hipToggle.pRight.y}
          r={6.5}
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g
        transform={toMatrixAttr(svgMatrices.hipR)}
        fill={faceFill}
        stroke={segStroke('hipR')}
        strokeWidth={segStrokeWidth('hipR')}
        {...bindSegment('hipR')}
      >
        <circle cx="824" cy="955" r="10" vectorEffect="non-scaling-stroke" />
        <polygon
          data-shape-id="hip-r"
          points="833.7,957.3 795.7,1102.3 778.3,1097.7 816.3,952.7"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="787" cy="1100" r="14" vectorEffect="non-scaling-stroke" />
      </g>
      <g
        transform={toMatrixAttr(svgMatrices.hipL)}
        fill={faceFill}
        stroke={segStroke('hipL')}
        strokeWidth={segStrokeWidth('hipL')}
        {...bindSegment('hipL')}
      >
        <circle cx="824" cy="955" r="10" vectorEffect="non-scaling-stroke" />
        <polygon
          data-shape-id="hip-l"
          points="833.7,957.3 795.7,1102.3 778.3,1097.7 816.3,952.7"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="787" cy="1100" r="14" vectorEffect="non-scaling-stroke" />
      </g>

        </>
      )}

      {/* Torso Shield (solid bodyFill matching other bones, layered behind active swivels) */}
      <g
        transform={toMatrixAttr(svgMatrices.lumbar)}
        fill={bodyFill}
        stroke={segStroke('lumbar')}
        strokeWidth={segStrokeWidth('lumbar')}
        {...bindSegment('lumbar')}
      >
        <path
          data-shape-id="torso"
          d="M824,652 L844,654 C880,664 912,700 916,760 C919,800 905,860 880,910 C858,945 840,968 824,968 C808,968 790,945 768,910 C743,860 729,800 732,760 C736,700 768,664 804,654 Z"
          vectorEffect="non-scaling-stroke"
        />
      </g>

      {/* Active Spine Swivel Column & Clavicle Hub (faceFill accent) */}
      <g
        transform={toMatrixAttr(svgMatrices.lumbar)}
        fill={faceFill}
        stroke={segStroke('lumbar')}
        strokeWidth={segStrokeWidth('lumbar')}
        {...bindSegment('lumbar')}
      >
        <circle cx="824" cy="955" r="14" vectorEffect="non-scaling-stroke" />
        <rect
          data-shape-id="spine-swivel"
          x="816"
          y="668"
          width="16"
          height="290"
          rx="8"
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g
        transform={toMatrixAttr(svgMatrices.thorax)}
        fill={faceFill}
        stroke={segStroke('thorax')}
        strokeWidth={segStrokeWidth('thorax')}
        {...bindSegment('thorax')}
      >
        <circle data-shape-id="clavicle-hub" cx="824" cy="683" r="13" vectorEffect="non-scaling-stroke" />
      </g>

      {/* Active Shoulder Swivel Braces (faceFill accent layered on top of solid torso) */}
      <g
        transform={toMatrixAttr(svgMatrices.swivelR)}
        fill={faceFill}
        stroke={segStroke('swivelR')}
        strokeWidth={segStrokeWidth('swivelR')}
        {...bindSegment('swivelR')}
      >
        <circle cx="824" cy="955" r="11" vectorEffect="non-scaling-stroke" />
        <polygon
          data-shape-id="swivel-r"
          points="815.5,953.2 830.5,958.8 930.5,690.8 915.5,685.2"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="923" cy="688" r="14" vectorEffect="non-scaling-stroke" />
      </g>
      <g
        transform={toMatrixAttr(svgMatrices.swivelL)}
        fill={faceFill}
        stroke={segStroke('swivelL')}
        strokeWidth={segStrokeWidth('swivelL')}
        {...bindSegment('swivelL')}
      >
        <circle cx="824" cy="955" r="11" vectorEffect="non-scaling-stroke" />
        <polygon
          data-shape-id="swivel-l"
          points="815.5,953.2 830.5,958.8 930.5,690.8 915.5,685.2"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="923" cy="688" r="14" vectorEffect="non-scaling-stroke" />
      </g>

      {/* Right Arm (Anatomical R -> screen left, mirrored from SVG armR) */}
      <g>
        <g
          transform={toMatrixAttr(svgMatrices.braceR)}
          fill={faceFill}
          stroke={segStroke('braceR')}
          strokeWidth={segStrokeWidth('braceR')}
          {...bindSegment('braceR')}
        >
          <ellipse cx="824" cy="683" rx={(11.5 / COLLAR_LINK_SCALE).toFixed(2)} ry="11.5" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="clav-inner-r"
            points={makeBridgePoints(824, 683, 873.5, 685.5, 11.5)}
            vectorEffect="non-scaling-stroke"
          />
          <ellipse cx="873.5" cy="685.5" rx={(11.5 / COLLAR_LINK_SCALE).toFixed(2)} ry="11.5" vectorEffect="non-scaling-stroke" />
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.clavOuterR)}
          fill={faceFill}
          stroke={segStroke('clavOuterR')}
          strokeWidth={segStrokeWidth('clavOuterR')}
          {...bindSegment('clavOuterR')}
        >
          <ellipse cx="873.5" cy="685.5" rx={(11.5 / COLLAR_LINK_SCALE).toFixed(2)} ry="11.5" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="clav-outer-r"
            points={makeBridgePoints(873.5, 685.5, 923, 688, 11.5)}
            vectorEffect="non-scaling-stroke"
          />
          <ellipse cx="923" cy="688" rx={(12 / COLLAR_LINK_SCALE).toFixed(2)} ry="12" vectorEffect="non-scaling-stroke" />
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.humerusR)}
          fill={armFillR}
          stroke={segStroke('humerusR')}
          strokeWidth={segStrokeWidth('humerusR')}
          {...bindSegment('humerusR')}
        >
          <circle cx="923" cy="688" r="24" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="upper-r"
            d="M916,686 C940,664 1000,655 1060,658 C1090,660 1110,672 1118,688 C1110,704 1090,716 1060,718 C1000,721 940,712 916,686 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="humerus-r" pointerEvents="none">
              <line x1="935" y1="688" x2="1105" y2="688" stroke={faceFill} strokeWidth={4.2} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="970" y1="677" x2="970" y2="699" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1010" y1="675" x2="1010" y2="701" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1050" y1="676" x2="1050" y2="700" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1085" y1="678" x2="1085" y2="698" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
          {false && (activeLaserSide === 'R' || activeLaserSide === 'both') && (
            <g data-shoulder-spool-wheel="true" pointerEvents="none">
              <circle
                cx="923"
                cy="688"
                r="18"
                fill="url(#bitruvius-faceplate-charge-grad)"
                fillOpacity={0.65}
                stroke="#22C55E"
                strokeWidth={1.8}
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx="923"
                cy="688"
                r="8"
                fill="#065F46"
                stroke="#34D399"
                strokeWidth={1.2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.forearmR)}
          fill={armFillR}
          stroke={segStroke('forearmR')}
          strokeWidth={segStrokeWidth('forearmR')}
          {...bindSegment('forearmR')}
        >
          <circle cx="1113" cy="688" r="14" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="fore-r"
            d="M1100,688 C1104,678 1112,672 1126,670 L1262,676 C1278,680 1288,684 1290,688 C1288,692 1278,696 1262,700 L1126,706 C1112,704 1104,698 1100,688 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="forearm-r" pointerEvents="none">
              <line x1="1125" y1="688" x2="1272" y2="688" stroke={faceFill} strokeWidth={3.8} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="1160" y1="679" x2="1160" y2="697" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1200" y1="680" x2="1200" y2="696" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1240" y1="681" x2="1240" y2="695" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.handR)}
          fill={bodyFill}
          stroke={segStroke('handR')}
          strokeWidth={segStrokeWidth('handR')}
          {...bindSegment('handR')}
        >
          <title>Whole Hand (Wrist): drag to rotate wrist, finger, and thumb together</title>
          <circle cx="1283" cy="688" r="15" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="wrist-r"
            d="M1272,688 C1274,672 1282,668 1296,668 C1312,668 1322,676 1322,688 C1322,700 1312,708 1296,708 C1282,708 1274,704 1272,688 Z"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1="1312"
            y1="676"
            x2="1312"
            y2="700"
            stroke={darkMode ? '#D8B4FE' : '#FAF5FF'}
            strokeOpacity={0.28}
            strokeWidth={1.1}
            pointerEvents="none"
            vectorEffect="non-scaling-stroke"
          />
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.fingerR)}
          fill={
            activeLaserSide === 'R' || activeLaserSide === 'both'
              ? pencilMode
                ? getPencilPaletteForSide('R')[0]
                : palette.fingertipRCapHex
              : bodyFill
          }
          stroke={
            activeLaserSide === 'R' || activeLaserSide === 'both'
              ? palette.fingertipRRingHex
              : segStroke('fingerR')
          }
          strokeWidth={
            activeLaserSide === 'R' || activeLaserSide === 'both' ? 2.1 : segStrokeWidth('fingerR')
          }
          data-finger-laser-active={activeLaserSide === 'R' || activeLaserSide === 'both' ? 'true' : undefined}
          {...bindSegment('fingerR')}
        >
          <title>Finger Blade: drag to rotate finger independently (couples thumb past 90°)</title>
          <circle cx="1283" cy="688" r="14" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="hand-r-fingers"
            d="M1283,674 C1305,674 1360,678 1392,681 L1405,688 L1392,695 C1360,698 1305,702 1283,702 C1275,702 1269,696 1269,688 C1269,680 1275,674 1283,674 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="finger-r" pointerEvents="none">
              <line x1="1283" y1="688" x2="1395" y2="688" stroke={faceFill} strokeWidth={3.0} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" />
              <line x1="1335" y1="683" x2="1335" y2="693" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="1362" y1="684" x2="1362" y2="692" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="1385" y1="685" x2="1385" y2="691" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
            </g>
          )}
          {(activeLaserSide === 'R' || activeLaserSide === 'both') && (
            <circle
              cx="1405"
              cy="688"
              r="5.5"
              fill={palette.fingertipRCapHex}
              stroke={palette.fingertipRRingHex}
              strokeWidth="2"
              pointerEvents="none"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.thumbR)}
          fill={thumbFillR}
          stroke={segStroke('thumbR')}
          strokeWidth={segStrokeWidth('thumbR')}
          {...bindSegment('thumbR')}
        >
          <title>Thumb: drag to rotate thumb independently (couples finger past 90°)</title>
          <circle cx="1283" cy="688" r="13" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="hand-r-thumb"
            d="M1283,675 C1302,675 1335,679 1356,682 L1368,688 L1356,694 C1335,697 1302,701 1283,701 C1276,701 1270,695 1270,688 C1270,681 1276,675 1283,675 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="thumb-r" pointerEvents="none">
              <line x1="1283" y1="688" x2="1360" y2="688" stroke={faceFill} strokeWidth={2.8} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" />
              <line x1="1315" y1="684" x2="1315" y2="692" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="1345" y1="685" x2="1345" y2="691" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
            </g>
          )}
          <circle
            data-secondary-sensor="thumbTipR"
            cx="1368"
            cy="688"
            r={activeLaserSide === 'R' || activeLaserSide === 'both' ? 3.8 : 2.8}
            fill={activeLaserSide === 'R' || activeLaserSide === 'both' ? '#ECFDF5' : faceFill}
            fillOpacity={activeLaserSide === 'R' || activeLaserSide === 'both' ? 0.92 : 0.65}
            stroke="#4ADE80"
            strokeWidth={activeLaserSide === 'R' || activeLaserSide === 'both' ? 1.4 : 0.8}
            pointerEvents="none"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </g>

      {/* Left Arm (Anatomical L -> screen right) */}
      <g>
        <g
          transform={toMatrixAttr(svgMatrices.braceL)}
          fill={faceFill}
          stroke={segStroke('braceL')}
          strokeWidth={segStrokeWidth('braceL')}
          {...bindSegment('braceL')}
        >
          <ellipse cx="824" cy="683" rx={(11.5 / COLLAR_LINK_SCALE).toFixed(2)} ry="11.5" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="clav-inner-l"
            points={makeBridgePoints(824, 683, 873.5, 685.5, 11.5)}
            vectorEffect="non-scaling-stroke"
          />
          <ellipse cx="873.5" cy="685.5" rx={(11.5 / COLLAR_LINK_SCALE).toFixed(2)} ry="11.5" vectorEffect="non-scaling-stroke" />
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.clavOuterL)}
          fill={faceFill}
          stroke={segStroke('clavOuterL')}
          strokeWidth={segStrokeWidth('clavOuterL')}
          {...bindSegment('clavOuterL')}
        >
          <ellipse cx="873.5" cy="685.5" rx={(11.5 / COLLAR_LINK_SCALE).toFixed(2)} ry="11.5" vectorEffect="non-scaling-stroke" />
          <polygon
            data-shape-id="clav-outer-l"
            points={makeBridgePoints(873.5, 685.5, 923, 688, 11.5)}
            vectorEffect="non-scaling-stroke"
          />
          <ellipse cx="923" cy="688" rx={(12 / COLLAR_LINK_SCALE).toFixed(2)} ry="12" vectorEffect="non-scaling-stroke" />
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.humerusL)}
          fill={armFillL}
          stroke={segStroke('humerusL')}
          strokeWidth={segStrokeWidth('humerusL')}
          {...bindSegment('humerusL')}
        >
          <circle cx="923" cy="688" r="24" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="upper-l"
            d="M916,686 C940,664 1000,655 1060,658 C1090,660 1110,672 1118,688 C1110,704 1090,716 1060,718 C1000,721 940,712 916,686 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="humerus-l" pointerEvents="none">
              <line x1="935" y1="688" x2="1105" y2="688" stroke={faceFill} strokeWidth={4.2} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="970" y1="677" x2="970" y2="699" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1010" y1="675" x2="1010" y2="701" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1050" y1="676" x2="1050" y2="700" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1085" y1="678" x2="1085" y2="698" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
          {false && (activeLaserSide === 'L' || activeLaserSide === 'both') && (
            <g data-shoulder-spool-wheel="true" pointerEvents="none">
              <circle
                cx="923"
                cy="688"
                r="18"
                fill="url(#bitruvius-faceplate-charge-grad)"
                fillOpacity={0.65}
                stroke="#22C55E"
                strokeWidth={1.8}
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx="923"
                cy="688"
                r="8"
                fill="#065F46"
                stroke="#34D399"
                strokeWidth={1.2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.forearmL)}
          fill={armFillL}
          stroke={segStroke('forearmL')}
          strokeWidth={segStrokeWidth('forearmL')}
          {...bindSegment('forearmL')}
        >
          <circle cx="1113" cy="688" r="14" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="fore-l"
            d="M1100,688 C1104,678 1112,672 1126,670 L1262,676 C1278,680 1288,684 1290,688 C1288,692 1278,696 1262,700 L1126,706 C1112,704 1104,698 1100,688 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="forearm-l" pointerEvents="none">
              <line x1="1125" y1="688" x2="1272" y2="688" stroke={faceFill} strokeWidth={3.8} strokeOpacity={0.98} vectorEffect="non-scaling-stroke" />
              <line x1="1160" y1="679" x2="1160" y2="697" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1200" y1="680" x2="1200" y2="696" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
              <line x1="1240" y1="681" x2="1240" y2="695" stroke={faceFill} strokeWidth={2.2} strokeOpacity={0.92} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.handL)}
          fill={bodyFill}
          stroke={segStroke('handL')}
          strokeWidth={segStrokeWidth('handL')}
          {...bindSegment('handL')}
        >
          <title>Whole Hand (Wrist): drag to rotate wrist, finger, and thumb together</title>
          <circle cx="1283" cy="688" r="15" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="wrist-l"
            d="M1272,688 C1274,672 1282,668 1296,668 C1312,668 1322,676 1322,688 C1322,700 1312,708 1296,708 C1282,708 1274,704 1272,688 Z"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1="1312"
            y1="676"
            x2="1312"
            y2="700"
            stroke={darkMode ? '#D8B4FE' : '#FAF5FF'}
            strokeOpacity={0.28}
            strokeWidth={1.1}
            pointerEvents="none"
            vectorEffect="non-scaling-stroke"
          />
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.fingerL)}
          fill={
            activeLaserSide === 'L' || activeLaserSide === 'both'
              ? pencilMode
                ? getPencilPaletteForSide('L')[0]
                : palette.fingertipLCapHex
              : bodyFill
          }
          stroke={
            activeLaserSide === 'L' || activeLaserSide === 'both'
              ? palette.fingertipLRingHex
              : segStroke('fingerL')
          }
          strokeWidth={
            activeLaserSide === 'L' || activeLaserSide === 'both' ? 2.1 : segStrokeWidth('fingerL')
          }
          data-finger-laser-active={activeLaserSide === 'L' || activeLaserSide === 'both' ? 'true' : undefined}
          {...bindSegment('fingerL')}
        >
          <title>Finger Blade: drag to rotate finger independently (couples thumb past 90°)</title>
          <circle cx="1283" cy="688" r="14" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="hand-l-fingers"
            d="M1283,674 C1305,674 1360,678 1392,681 L1405,688 L1392,695 C1360,698 1305,702 1283,702 C1275,702 1269,696 1269,688 C1269,680 1275,674 1283,674 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="finger-l" pointerEvents="none">
              <line x1="1283" y1="688" x2="1395" y2="688" stroke={faceFill} strokeWidth={3.0} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" />
              <line x1="1335" y1="683" x2="1335" y2="693" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="1362" y1="684" x2="1362" y2="692" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="1385" y1="685" x2="1385" y2="691" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
            </g>
          )}
          {(activeLaserSide === 'L' || activeLaserSide === 'both') && (
            <circle
              cx="1405"
              cy="688"
              r="5.5"
              fill={palette.fingertipLCapHex}
              stroke={palette.fingertipLRingHex}
              strokeWidth="2"
              pointerEvents="none"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.thumbL)}
          fill={thumbFillL}
          stroke={segStroke('thumbL')}
          strokeWidth={segStrokeWidth('thumbL')}
          {...bindSegment('thumbL')}
        >
          <title>Thumb: drag to rotate thumb independently (couples finger past 90°)</title>
          <circle cx="1283" cy="688" r="13" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="hand-l-thumb"
            d="M1283,675 C1302,675 1335,679 1356,682 L1368,688 L1356,694 C1335,697 1302,701 1283,701 C1276,701 1270,695 1270,688 C1270,681 1276,675 1283,675 Z"
            vectorEffect="non-scaling-stroke"
          />
          {showDorsalSpines && (
            <g data-dorsal-spine="thumb-l" pointerEvents="none">
              <line x1="1283" y1="688" x2="1360" y2="688" stroke={faceFill} strokeWidth={2.8} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" />
              <line x1="1315" y1="684" x2="1315" y2="692" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="1345" y1="685" x2="1345" y2="691" stroke={faceFill} strokeWidth={1.8} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
            </g>
          )}
          <circle
            data-secondary-sensor="thumbTipL"
            cx="1368"
            cy="688"
            r={activeLaserSide === 'L' || activeLaserSide === 'both' ? 3.8 : 2.8}
            fill={activeLaserSide === 'L' || activeLaserSide === 'both' ? '#ECFDF5' : faceFill}
            fillOpacity={activeLaserSide === 'L' || activeLaserSide === 'both' ? 0.92 : 0.65}
            stroke="#4ADE80"
            strokeWidth={activeLaserSide === 'L' || activeLaserSide === 'both' ? 1.4 : 0.8}
            pointerEvents="none"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </g>

      {/* In Front mode the cardboard torso sits above the shoulder, spine, and
          swivel bones. Back mode leaves those bone layers visible. */}
      {legacyModel && !showDorsalSpines && (
        <g
          transform={toMatrixAttr(svgMatrices.lumbar)}
          fill={bodyFill}
          stroke={segStroke('lumbar')}
          strokeWidth={segStrokeWidth('lumbar')}
          {...bindSegment('lumbar')}
        >
          <path
            data-shape-id="front-torso-overlay"
            d="M824,652 L844,654 C880,664 912,700 916,760 C919,800 905,860 880,910 C858,945 840,968 824,968 C808,968 790,945 768,910 C743,860 729,800 732,760 C736,700 768,664 804,654 Z"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}

      {legacyModel && !showDorsalSpines && (
        <g
          data-front-clavicle-layer="true"
          transform={toMatrixAttr(svgMatrices.thorax)}
          fill="none"
          stroke={faceFill}
          strokeOpacity={0.55}
          strokeWidth={3}
          pointerEvents="none"
          vectorEffect="non-scaling-stroke"
        >
          <path d="M824,683 C850,681 878,683 923,688" />
          <path d="M824,683 C798,681 770,683 725,688" />
        </g>
      )}

      {/* Neck & Head Stack */}
      <g>
        <g
          transform={toMatrixAttr(svgMatrices.neck)}
          fill={bodyFill}
          stroke={segStroke('neck')}
          strokeWidth={segStrokeWidth('neck')}
          {...bindSegment('neck')}
        >
          <rect x="800" y="618" width="48" height="62" rx="20" vectorEffect="non-scaling-stroke" />
          {showDorsalSpines && (
            <g data-dorsal-spine="neck-vertebrae" pointerEvents="none">
              <line x1="824" y1="622" x2="824" y2="676" stroke={faceFill} strokeWidth={2.4} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="812" y1="632" x2="836" y2="632" stroke={faceFill} strokeWidth={1.4} strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
              <line x1="810" y1="644" x2="838" y2="644" stroke={faceFill} strokeWidth={1.4} strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
              <line x1="810" y1="656" x2="838" y2="656" stroke={faceFill} strokeWidth={1.4} strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
              <line x1="812" y1="668" x2="836" y2="668" stroke={faceFill} strokeWidth={1.4} strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          transform={toMatrixAttr(svgMatrices.head)}
          fill={bodyFill}
          stroke={segStroke('head')}
          strokeWidth={segStrokeWidth('head')}
          {...bindSegment('head')}
        >
          <rect x="789" y="565" width="70" height="45" rx="22" vectorEffect="non-scaling-stroke" />
          <path
            data-shape-id="skull"
            d="M824,468 C870,468 878,520 878,545 C878,590 866,612 850,620 C840,625 832,626 824,626 C816,626 808,625 798,620 C782,612 770,590 770,545 C770,520 778,468 824,468 Z"
            vectorEffect="non-scaling-stroke"
          />
          <rect x="818" y="540" width="12" height="82" rx="6" vectorEffect="non-scaling-stroke" />
          {showDorsalSpines && (
            <g data-dorsal-spine="skull-dorsal" pointerEvents="none">
              {/* Back-of-cutout skull bones stay inside the skull silhouette. */}
              <polygon
                data-dorsal-triangle="true"
                points="792,480 856,480 824,620"
                fill={faceFill}
                fillOpacity={0.08}
                stroke={faceFill}
                strokeWidth={3}
                strokeDasharray="4 2"
                vectorEffect="non-scaling-stroke"
              />
              {/* Upper horizontal skull bone, inset from both corners. */}
              <line x1="792" y1="480" x2="856" y2="480" stroke={faceFill} strokeWidth={3} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" />
              {/* Bones going up to the top line and convergent bone striation lines meeting at chin (824, 626) */}
              <line x1="792" y1="480" x2="824" y2="620" stroke={faceFill} strokeWidth={3} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="808" y1="480" x2="824" y2="620" stroke={faceFill} strokeWidth={3} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="824" y1="480" x2="824" y2="620" stroke={faceFill} strokeWidth={3} strokeOpacity={0.95} vectorEffect="non-scaling-stroke" />
              <line x1="840" y1="480" x2="824" y2="620" stroke={faceFill} strokeWidth={3} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              <line x1="856" y1="480" x2="824" y2="620" stroke={faceFill} strokeWidth={3} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
              {/* Horizontal bone arches */}
              <line x1="796" y1="514" x2="852" y2="514" stroke={faceFill} strokeWidth={3} strokeOpacity={0.86} vectorEffect="non-scaling-stroke" />
              <line x1="804" y1="544" x2="844" y2="544" stroke={faceFill} strokeWidth={3} strokeOpacity={0.86} vectorEffect="non-scaling-stroke" />
              <line x1="812" y1="574" x2="836" y2="574" stroke={faceFill} strokeWidth={3} strokeOpacity={0.86} vectorEffect="non-scaling-stroke" />
              <line x1="818" y1="602" x2="830" y2="602" stroke={faceFill} strokeWidth={3} strokeOpacity={0.86} vectorEffect="non-scaling-stroke" />
            </g>
          )}
        </g>
        <g
          data-faceplate-projectile={faceplateProjectile?.active ? 'true' : undefined}
          transform={
            faceplateProjectile?.active
              ? [
                  computeOrbSmearTransform(faceplateProjectile),
                  `translate(${(faceplateProjectile.head.x - computedJoints.lip.x).toFixed(2)} ${(faceplateProjectile.head.y - computedJoints.lip.y).toFixed(2)})`,
                  toMatrixAttr(svgMatrices.lip),
                ]
                  .filter(Boolean)
                  .join(' ')
              : faceplateChargeLock > 0.01
              ? (() => {
                  const lockScale = 1 - 0.09 * smoothstep01(faceplateChargeLock);
                  return `translate(${computedJoints.lip.x.toFixed(2)} ${computedJoints.lip.y.toFixed(2)}) scale(${lockScale.toFixed(4)}) translate(${(-computedJoints.lip.x).toFixed(2)} ${(-computedJoints.lip.y).toFixed(2)}) ${toMatrixAttr(svgMatrices.lip)}`;
                })()
              : toMatrixAttr(svgMatrices.lip)
          }
          fill={
            hasFireball && !greyscaleMode
              ? 'url(#bitruvius-faceplate-fireball-grad)'
              : greyscaleMode
              ? faceFill
              : faceplateCharge.chargeIntensity > 0.005
              ? faceplateCharge.fillHex
              : faceFill
          }
          {...(() => {
            const baseLipStroke =
              hasFireball && !greyscaleMode
                ? '#F97316'
                : greyscaleMode
                ? palette.faceplateRimHex ?? segStroke('lip')
                : faceplateCharge.chargeIntensity > 0.005
                ? faceplateCharge.rimHex
                : segStroke('lip');
            const baseLipStrokeWidth = hasFireball
              ? 2.6
              : greyscaleMode
              ? Math.max(segStrokeWidth('lip'), palette.faceplateIsFullSat ? 2.4 : 1.7)
              : faceplateCharge.chargeIntensity > 0.005
              ? Math.max(segStrokeWidth('lip'), 1.5 + faceplateCharge.chargeIntensity * 1.6)
              : segStrokeWidth('lip');
            const resolvedLipStroke =
              dimMix > 0.005
                ? baseLipStroke && baseLipStroke !== 'none'
                  ? blendHexColors(baseLipStroke, '#FFFFFF', dimMix)
                  : '#FFFFFF'
                : baseLipStroke;
            return {
              stroke: resolvedLipStroke,
              strokeWidth:
                dimMix > 0.005
                  ? Math.max(baseLipStrokeWidth, 2.2 * dimMix)
                  : baseLipStrokeWidth,
            };
          })()}
          {...bindSegment('lip')}
        >
          {/* Slight complementary back-glow shining through the back of the skull bones */}
          <circle
            cx="824"
            cy="540"
            r={38}
            fill={palette.faceplateBackGlowHex}
            fillOpacity={darkMode ? 0.34 : 0.40}
            filter={isMotionActive || suppressHeavyFilter ? undefined : 'url(#bitruvius-ink-bleed)'}
            pointerEvents="none"
            vectorEffect="non-scaling-stroke"
          />
          <circle
            data-shape-id="face-medallion"
            data-faceplate-charge-intensity={faceplateCharge.chargeIntensity.toFixed(3)}
            data-faceplate-fill-hex={greyscaleMode ? palette.faceplateStops[1] : faceplateCharge.fillHex}
            data-faceplate-has-fireball={hasFireball ? 'true' : undefined}
            cx="824"
            cy="540"
            r="30"
            vectorEffect="non-scaling-stroke"
          />
          {/* Fireball plasma aura at the faceplate */}
          {hasFireball && (
            <g data-faceplate-fireball="true" pointerEvents="none">
              <circle
                cx="824"
                cy="540"
                r={38}
                fill="url(#bitruvius-faceplate-fireball-grad)"
                fillOpacity={0.72}
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx="824"
                cy="540"
                r={46}
                fill="none"
                stroke="#FB923C"
                strokeWidth={1.8}
                strokeDasharray="5 3"
                strokeOpacity={0.88}
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx="824"
                cy="540"
                r={20}
                fill="#FFFBEB"
                fillOpacity={0.95}
                stroke="#FDE047"
                strokeWidth={1.2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
          {faceplateCharge.coreGlowOpacity > 0.01 && !hasFireball && (
            <circle
              data-faceplate-inner-charge="true"
              cx="824"
              cy="540"
              r={16 + faceplateCharge.chargeIntensity * 13.5}
              fill="url(#bitruvius-faceplate-charge-grad)"
              stroke={blendHexColors(faceplateCharge.rimHex, '#FFFFFF', dimMix)}
              strokeWidth={1.3}
              opacity={faceplateCharge.coreGlowOpacity}
              pointerEvents="none"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {faceplateGazeTarget &&
            Math.hypot(
              faceplateGazeTarget.x - computedJoints.lip.x,
              faceplateGazeTarget.y - computedJoints.lip.y
            ) > 8 && (() => {
              const gazeWorldDeg =
                (Math.atan2(
                  faceplateGazeTarget.y - computedJoints.lip.y,
                  faceplateGazeTarget.x - computedJoints.lip.x
                ) *
                  180) /
                Math.PI;
              const localGazeDeg = gazeWorldDeg - computedJoints.head.worldAngle;
              const rad = (localGazeDeg * Math.PI) / 180;
              const innerX = 824 + Math.cos(rad) * 14;
              const innerY = 540 + Math.sin(rad) * 14;
              const outerX = 824 + Math.cos(rad) * 30;
              const outerY = 540 + Math.sin(rad) * 30;
              return (
                <g data-faceplate-sensory-aim="true" pointerEvents="none">
                  <line
                    x1={innerX.toFixed(2)}
                    y1={innerY.toFixed(2)}
                    x2={outerX.toFixed(2)}
                    y2={outerY.toFixed(2)}
                    stroke={blendHexColors(faceplateCharge.rimHex, '#FFFFFF', dimMix)}
                    strokeWidth={1.8}
                    strokeOpacity={0.92}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle
                    cx={outerX.toFixed(2)}
                    cy={outerY.toFixed(2)}
                    r={4.8}
                    fill="#9333EA"
                    fillOpacity={0.92}
                    stroke="#22C55E"
                    strokeWidth={1.4}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })()}
        </g>
      </g>
      </> : fkCutout.map(({ id, shapes, registration, sourcePart }, index) => {
        const jointId = id as keyof typeof svgMatrices;
        if (!showDorsalSpines && [6, 7, 8, 14, 15].includes(sourcePart)) return null;
        const offset = jointMagnetOffsets[`${id}-${sourcePart}`] ?? { x:0,y:0 };
        const dockedMatrix = [...svgMatrices[jointId]] as [number,number,number,number,number,number];
        dockedMatrix[4] += offset.x; dockedMatrix[5] += offset.y;
        const isFlyingFaceplate = id === 'lip' && Boolean(faceplateProjectile?.active);
        const isChargingFaceplate = id === 'lip' && !isFlyingFaceplate && faceplateChargeLock > 0.01;
        if (isFlyingFaceplate && faceplateProjectile) {
          dockedMatrix[4] += faceplateProjectile.head.x - computedJoints.lip.x;
          dockedMatrix[5] += faceplateProjectile.head.y - computedJoints.lip.y;
        }
        const cutoutGroup = (
          <g key={`${id}-${index}`} transform={toMatrixAttr(dockedMatrix)}
            data-joint-magnet-x={offset.x.toFixed(3)} data-joint-magnet-y={offset.y.toFixed(3)}
            data-refined-part={sourcePart}
            data-quarter={sourcePart === 19 ? 'face' : sourcePart === 2 ? 'navel' : undefined}
            data-faceplate-projectile={isFlyingFaceplate ? 'true' : undefined}
            data-faceplate-lock-progress={isChargingFaceplate ? faceplateChargeLock.toFixed(2) : undefined}
            {...(isFlyingFaceplate ? { pointerEvents: 'none' as const } : bindSegment(jointId))}>
            <g transform={`matrix(${registration.join(' ')})`}>
            {shapes.map(({ tag, attrs }, shapeIndex) => {
              const marker = attrs['data-asset-joint'] === 'true';
              const local = marker ? applyAffine(
                registration as [number, number, number, number, number, number],
                Number(attrs['data-center-x']), Number(attrs['data-center-y'])
              ) : null;
              const center = local ? applyAffine(svgMatrices[jointId], local.x, local.y) : null;
              // Associate authored markers with nearby mechanical pivots without moving either.
              const closest = center ? jointHandles.reduce((best, handle) =>
                Math.hypot(handle.x - center.x, handle.y - center.y) <
                Math.hypot(best.x - center.x, best.y - center.y) ? handle : best
              ) : null;
              const owner = center && closest && Math.hypot(closest.x - center.x, closest.y - center.y) <= 24
                ? closest.id : null;
              const pinned = owner && (armature.pinnedTargets?.[owner] ||
                (computedJoints[owner].mode === 'PIN' && !computedJoints[owner].spec.locked));
              const engaged = owner && (hoveredJointId === owner || (isPosing && selectedJointId === owner));
              const sourceTone = attrs['data-tone'];
              const purple = sourceTone.startsWith('purple.'), green = sourceTone.startsWith('green.');
              // Keep contrasting regions distinct; do not flood a traced Quarter into one solid disc.
              const feedbackTone = pinned ? (purple ? 'yellow.warm' : green ? 'yellow.green' : sourceTone)
                : engaged ? (purple ? 'purple.cool' : green ? 'green.secondary' : sourceTone) : sourceTone;
              const fill = resolveBooleanTone(feedbackTone, { darkMode, greyscaleMode });
              const isFaceplateLine =
                id === 'lip' &&
                (sourceTone === 'purple.deep' || sourceTone === 'purple.medium');
              const resolvedFill =
                isFaceplateLine && dimMix > 0.005
                  ? blendHexColors(fill, '#FFFFFF', dimMix)
                  : fill;
              const shape = React.createElement(tag, {
                ...attrs,
                fill: resolvedFill,
                ...(isFaceplateLine && dimMix > 0.005
                  ? {
                      stroke: resolvedFill,
                      strokeWidth: (sourceTone === 'purple.deep' ? 1.8 : 1.3) * dimMix,
                      vectorEffect: 'non-scaling-stroke' as const,
                    }
                  : {}),
              } as React.SVGProps<SVGElement>);
              return owner ? <g key={shapeIndex} data-asset-joint-owner={owner}
                onPointerDown={(event) => { event.stopPropagation(); onPointerDownJoint(event, owner); }}
                onPointerEnter={(event) => {
                  event.stopPropagation(); setHoveredJointId(owner); onHoverJoint?.(owner);
                }}
                onPointerLeave={() => { setHoveredJointId(null); onHoverJoint?.(null); }}>
                {shape}
              </g> : React.cloneElement(shape, { key: shapeIndex });
            })}

          </g>
        </g>
        );
        if (isFlyingFaceplate && faceplateProjectile) {
          const smear = computeOrbSmearTransform(faceplateProjectile);
          return smear ? (
            <g key={`${id}-${index}-proj`} transform={smear} pointerEvents="none">
              {cutoutGroup}
            </g>
          ) : cutoutGroup;
        }
        if (isChargingFaceplate) {
          const lockScale = 1 - 0.09 * smoothstep01(faceplateChargeLock);
          return (
            <g
              key={`${id}-${index}-lock`}
              transform={`translate(${computedJoints.lip.x.toFixed(2)} ${computedJoints.lip.y.toFixed(2)}) scale(${lockScale.toFixed(4)}) translate(${(-computedJoints.lip.x).toFixed(2)} ${(-computedJoints.lip.y).toFixed(2)})`}
            >
              {cutoutGroup}
            </g>
          );
        }
        return cutoutGroup;
      })}
      </g>

      {/* Invisible joint hit areas preserve touch targets; authored SVG markers provide FK visuals. */}
      <g data-joint-handles="true">
        {jointHandles.map((handle) => {
          const joint = computedJoints[handle.id];
          const runtime = armature.joints[handle.id];
          const isSelected = selectedJointId === handle.id;
          const isHovered = hoveredJointId === handle.id;
          const isRigid = runtime?.physicsMode === 'rigid';
          const isPinnedTarget = Boolean(armature.pinnedTargets?.[handle.id]);
          const isExplicitPin = isPinnedTarget || (joint.mode === 'PIN' && !joint.spec.locked);
          const isIK =
            joint.mode === 'IK' ||
            handle.id === 'handR' ||
            handle.id === 'handL' ||
            handle.id === 'fingerTipR' ||
            handle.id === 'fingerTipL' ||
            handle.id === 'pelvis' ||
            handle.id === 'footR' ||
            handle.id === 'footL' ||
            handle.id === 'toeR' ||
            handle.id === 'toeL';
          const canDrag =
            !isRigid &&
            (isPinnedTarget ||
              (!isExplicitPin &&
                (!joint.spec.locked ||
                  (joint.spec.isTip &&
                    Boolean(joint.spec.parentId) &&
                    armature.joints[joint.spec.parentId!]?.mode !== 'PIN' &&
                    armature.joints[joint.spec.parentId!]?.physicsMode !== 'rigid'))));

          const collarSnapState = joint.collarSnapState;
          const collarResistanceRatio = joint.collarResistanceRatio;
          const neckCollarPressureRatio =
            handle.id === 'neck' ? (joint.neckCollarPressureRatio ?? 0) : 0;
          const shoulderSwivelPressureRatio =
            handle.id === 'swivelR' || handle.id === 'swivelL'
              ? (joint.shoulderSwivelPressureRatio ?? 0)
              : 0;
          const neckTensionMix =
            neckCollarPressureRatio > 0
              ? Math.min(1, Math.pow(neckCollarPressureRatio, 0.72))
              : 0;
          const swivelTensionMix =
            shoulderSwivelPressureRatio > 0
              ? Math.min(1, Math.pow(shoulderSwivelPressureRatio, 0.72))
              : 0;
          const strainMix = Math.max(neckTensionMix, swivelTensionMix);
          const isCollarResisting = collarSnapState === 'resisting';
          const isCollarSnapped = collarSnapState === 'snapped';

          const baseRingStroke = isExplicitPin
            ? palette.jointPinRingHex
            : isCollarResisting
            ? palette.jointPinRingHex
            : isCollarSnapped
            ? palette.jointSwivelAccentHex
            : isIK
            ? palette.jointIKRingHex
            : palette.jointFKRingHex;

          const ringStroke =
            strainMix > 0
              ? blendHexColors(palette.jointFKRingHex, strainRed, strainMix)
              : handle.id === 'fingerTipR' || handle.id === 'thumbTipR'
              ? (isIK ? palette.jointIKRingHex : palette.fingertipRRingHex)
              : handle.id === 'fingerTipL' || handle.id === 'thumbTipL'
              ? (isIK ? palette.jointIKRingHex : palette.fingertipLRingHex)
              : handle.id === 'lip' && greyscaleMode && palette.faceplateIsFullSat
              ? '#E9D5FF'
              : baseRingStroke;

          const jointDotFill =
            strainMix > 0
              ? blendHexColors(palette.jointFKFillHex, strainRed, strainMix)
              : isExplicitPin
              ? palette.jointPinFillHex
              : isCollarSnapped
              ? palette.jointSwivelAccentHex
              : isCollarResisting
              ? palette.jointPinFillHex
              : handle.id === 'fingerTipR' || handle.id === 'thumbTipR'
              ? (isIK ? palette.jointIKFillHex : palette.fingertipRCapHex)
              : handle.id === 'fingerTipL' || handle.id === 'thumbTipL'
              ? (isIK ? palette.jointIKFillHex : palette.fingertipLCapHex)
              : handle.id === 'lip' && (greyscaleMode || darkMode)
              ? palette.faceplateStops[1]
              : isIK
              ? palette.jointIKFillHex
              : palette.jointFKFillHex;

          return (
            <g
              key={`joint-dot-${handle.id}`}
              data-joint-dot={handle.id}
              data-joint-mode={joint.mode}
              data-radius-center={handle.radiusName}
              data-collar-snap-state={collarSnapState}
              data-collar-resistance={
                collarResistanceRatio !== undefined
                  ? collarResistanceRatio.toFixed(2)
                  : undefined
              }
              data-neck-collar-pressure={neckCollarPressureRatio.toFixed(2)}
              data-shoulder-swivel-pressure={
                handle.id === 'swivelR' || handle.id === 'swivelL'
                  ? shoulderSwivelPressureRatio.toFixed(2)
                  : undefined
              }
              data-loin-stretch={
                handle.id === 'pelvis'
                  ? (joint.loinStretchRatio ?? 0).toFixed(2)
                  : undefined
              }
              transform={`translate(${handle.x}, ${handle.y}) scale(${1 / zoom})`}
              onPointerEnter={() => {
                const stack = jointHandles
                  .filter((h) => Math.hypot(h.x - handle.x, h.y - handle.y) < 20)
                  .map((h) => h.id)
                  .sort();
                if (hoverStackRef.current.timerId !== null) {
                  window.clearInterval(hoverStackRef.current.timerId);
                  hoverStackRef.current.timerId = null;
                }
                if (stack.length > 1) {
                  hoverStackRef.current.stackIds = stack;
                  hoverStackRef.current.currentIndex = 1; // 2nd one!
                  const activeId = stack[1];
                  setHoveredJointId(activeId);
                  onHoverJoint?.(activeId);

                  if (stack.length > 2) {
                    hoverStackRef.current.timerId = window.setInterval(() => {
                      const st = hoverStackRef.current;
                      if (st.stackIds.length > 1) {
                        st.currentIndex = (st.currentIndex + 1) % st.stackIds.length;
                        const nextId = st.stackIds[st.currentIndex];
                        setHoveredJointId(nextId);
                        onHoverJoint?.(nextId);
                      }
                    }, 750);
                  }
                } else {
                  hoverStackRef.current.stackIds = [handle.id];
                  hoverStackRef.current.currentIndex = 0;
                  setHoveredJointId(handle.id);
                  onHoverJoint?.(handle.id);
                }
              }}
              onPointerLeave={() => {
                if (hoverStackRef.current.timerId !== null) {
                  window.clearInterval(hoverStackRef.current.timerId);
                  hoverStackRef.current.timerId = null;
                }
                hoverStackRef.current.stackIds = [];
                setHoveredJointId(null);
                onHoverJoint?.(null);
              }}
              onPointerDown={(e) => onPointerDownJoint(e, handle.id)}
              style={{
                cursor: isPanning
                  ? 'grabbing'
                  : isPinnedTarget
                  ? 'grab'
                  : !canDrag
                  ? 'default'
                  : 'pointer',
              }}
            >
              <circle r={6.5 * hitRadiusMultiplier} fill="transparent" />
              {legacyModel && <>
              {/* Subtle translucent halo on IK/selected/hovered/strained/greyscale joints */}
              {(greyscaleMode ||
                isSelected ||
                isHovered ||
                isIK ||
                isExplicitPin ||
                isCollarResisting ||
                isCollarSnapped ||
                strainMix > 0.05) && (() => {
                const haloR = isSelected
                  ? 5.2
                  : strainMix > 0.05
                  ? 4.7 + strainMix * 1.4
                  : isCollarSnapped
                  ? 4.9
                  : isCollarResisting
                  ? 4.7
                  : isHovered
                  ? 4.6
                  : 3.7;
                const haloOpacity = strainMix > 0.05
                  ? 0.56 + strainMix * 0.42
                  : isSelected
                  ? 0.88
                  : isCollarSnapped
                  ? 0.86
                  : isCollarResisting
                  ? 0.55 + (collarResistanceRatio ?? 0) * 0.35
                  : isHovered
                  ? 0.78
                  : greyscaleMode
                  ? 0.72
                  : 0.52;
                const haloWidth = strainMix > 0.05 || isSelected || isCollarSnapped
                  ? 1.35
                  : isHovered || greyscaleMode
                  ? 1.2
                  : 0.9;
                const strokeDash = isExplicitPin || isCollarResisting ? '1.8 1.5' : undefined;

                return isIK ? (
                  <polygon
                    points={`0,${-haloR} ${haloR},0 0,${haloR} ${-haloR},0`}
                    fill="none"
                    stroke={ringStroke}
                    strokeOpacity={haloOpacity}
                    strokeWidth={haloWidth}
                    strokeDasharray={strokeDash}
                  />
                ) : (
                  <circle
                    r={haloR}
                    fill="none"
                    stroke={ringStroke}
                    strokeOpacity={haloOpacity}
                    strokeWidth={haloWidth}
                    strokeDasharray={strokeDash}
                  />
                );
              })()}
              {(() => {
                const dotR = isSelected
                  ? 2.4 + highEnergyCharge * 0.65
                  : 2.05 + highEnergyCharge * 0.55;
                const fillCol = highEnergyCharge > 0.05 && strainMix <= 0.05 && !isExplicitPin
                  ? blendHexColors(
                      jointDotFill,
                      greyscaleMode ? desaturateHex('#4ADE80', 0.62) : '#4ADE80',
                      highEnergyCharge * 0.65
                    )
                  : jointDotFill;
                const fillOp = strainMix > 0
                  ? 0.54 + strainMix * 0.44
                  : highEnergyCharge > 0.05
                  ? Math.min(0.98, 0.68 + highEnergyCharge * 0.3)
                  : greyscaleMode
                  ? 0.95
                  : isSelected || isHovered || isCollarResisting || isCollarSnapped
                  ? 0.9
                  : darkMode
                  ? 0.84
                  : 0.6;
                const outerStroke = greyscaleMode ? palette.jointOuterStrokeHex ?? undefined : undefined;
                const outerStrokeW = greyscaleMode ? 0.85 : 0;

                return isIK ? (
                  <polygon
                    points={`0,${-dotR} ${dotR},0 0,${dotR} ${-dotR},0`}
                    fill={fillCol}
                    stroke={outerStroke}
                    strokeWidth={outerStrokeW}
                    fillOpacity={fillOp}
                  />
                ) : (
                  <circle
                    r={dotR}
                    fill={fillCol}
                    stroke={outerStroke}
                    strokeWidth={outerStrokeW}
                    fillOpacity={fillOp}
                  />
                );
              })()}
              {isPinnedTarget && (
                <path
                  d="M -2.6 0 H 2.6 M 0 -2.6 V 2.6"
                  fill="none"
                  stroke={darkMode ? '#FDE68A' : '#78350F'}
                  strokeWidth={1.1}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              </>}
            </g>
          );
        })}

        {/* Bottom Shoulder Swivel Magnetic Pressure Engine */}
        {(() => {
          // The magnetic stretch affordance is legacy UI. Keep its callbacks
          // available for compatibility, but do not render a scaling control.
          return null;

          const swivelR = computedJoints.swivelR;
          const swivelL = computedJoints.swivelL;
          const sep = armature.shoulderSwivelSeparation ?? { x: 0, y: 0 };
          const sepDist = Math.hypot(sep.x, sep.y);
          const maxSepPx = Math.max(1e-4, getShoulderSwivelMaxSeparationPx());
          const pressure =
            sepDist > 1e-3 ? Math.max(0, Math.min(1, sepDist / maxSepPx)) : 0;
          const tensionMix = pressure > 0 ? Math.min(1, Math.pow(pressure, 0.72)) : 0;
          const x = (swivelR.x + swivelL.x) / 2;
          const y = (swivelR.y + swivelL.y) / 2;
          return (
            <g
              data-shoulder-swivel-magnet="true"
              data-shoulder-swivel-pressure={pressure.toFixed(2)}
              transform={`translate(${x}, ${y}) scale(${1 / zoom})`}
              onPointerDown={(e) => onPointerDownShoulderSwivelMagnet?.(e)}
              onDoubleClick={(event) => {
                event.stopPropagation();
                onResetShoulderSwivelMagnet?.();
              }}
              style={{ cursor: isPanning ? 'grabbing' : 'move' }}
            >
              <title>Drag to stretch the bottom of the shoulder swivels; double-click to reconnect</title>
              <circle r={8} fill="transparent" />
              <circle
                r={3.5}
                fill="none"
                stroke={blendHexColors(greenGlow, strainRed, tensionMix)}
                strokeOpacity={tensionMix > 0 ? 0.52 + tensionMix * 0.42 : 0.38}
                strokeWidth={1.15}
              />
              <path
                d="M-1.6,-1.7 V1.7 M1.6,-1.7 V1.7"
                fill="none"
                stroke={blendHexColors(greenJoint, strainRed, tensionMix)}
                strokeOpacity={tensionMix > 0 ? 0.75 + tensionMix * 0.25 : 1}
                strokeWidth={1.15}
                strokeLinecap="round"
              />
            </g>
          );
        })()}

        {/* Interactive Center Toggle Hinge ("knee") for the 2-bone hip bridge */}
        <g
          data-hip-toggle-dot="true"
          data-hip-toggle-state={hipToggle.state}
          transform={`translate(${hipToggle.pMid.x}, ${hipToggle.pMid.y}) scale(${1 / zoom})`}
          onPointerDown={(e) => onPointerDownHipToggle?.(e)}
          style={{ cursor: isPanning ? 'grabbing' : 'ns-resize' }}
        >
          <circle r={6.5} fill="transparent" />
          {legacyModel && <>
          <circle
            r={3.9}
            fill="none"
            stroke={greenGlow}
            strokeOpacity={0.56}
            strokeWidth={0.95}
          />
          <circle
            r={2.1}
            fill={greenJoint}
            fillOpacity={0.76}
          />
          </>}
        </g>

        {/* Per-Arm Axial Reverse Swivel Handles (click to flip 180°, drag to swivel smoothly) */}
        {false && armSwivelHandles.map((sw) => {
          const isReversed = sw.reverseFactor < 0;
          const accent = isReversed
            ? palette.jointSwivelAccentHex
            : greenGlow;
          return (
            <g
              key={`arm-swivel-dot-${sw.side}`}
              data-arm-swivel-dot={sw.side}
              data-arm-swivel-deg={sw.deg.toFixed(1)}
              data-arm-reversed={isReversed ? 'true' : 'false'}
              transform={`translate(${sw.x}, ${sw.y}) scale(${1 / zoom})`}
              onPointerDown={(e) => onPointerDownArmSwivel?.(e, sw.side)}
              style={{ cursor: isPanning ? 'grabbing' : 'ns-resize' }}
            >
              <circle r={6.5} fill="transparent" />
              <circle
                r={3.9}
                fill="none"
                stroke={accent}
                strokeOpacity={isReversed ? 0.84 : 0.52}
                strokeWidth={isReversed ? 1.25 : 0.9}
                strokeDasharray={isReversed ? undefined : '2.1 1.4'}
              />
              <circle
                r={1.85}
                fill={isReversed ? accent : greenJoint}
                fillOpacity={isReversed ? 0.86 : 0.62}
              />
            </g>
          );
        })}
        <g
          data-torso-ik-handle="true"
          transform={`translate(${torsoCenter.x}, ${torsoCenter.y}) scale(${1 / zoom})`}
          onPointerEnter={() => setHoveredJointId('lumbar')}
          onPointerLeave={() => setHoveredJointId(null)}
          onPointerDown={(e) => onPointerDownTorso(e, torsoCenter)}
          style={{ cursor: isPanning ? 'grabbing' : 'move' }}
        >
          <title>Drag to balance the torso with the whole figure</title>
          <circle r={8} fill="transparent" />
          {legacyModel && <>
          <circle
            r={4.5}
            fill="none"
            stroke={activeAccent}
            strokeOpacity={selectedJointId === 'lumbar' ? 0.9 : 0.58}
            strokeWidth={selectedJointId === 'lumbar' ? 1.35 : 1}
          />
          <circle r={1.7} fill={greenJoint} fillOpacity={0.78} />
          </>}
        </g>
        {legacyModel && (() => {
          const emissionOrigin = faceplateGazeTarget
            ? computeFaceOuterPoint(computedJoints.lip, faceplateGazeTarget, faceplateRadiusPx)
            : computedJoints.lip;
          return (
            <g
              data-faceplate-green-emission="true"
              data-spotlight-reach={
                (faceplateRadiusPx * FACEPLATE_SPOTLIGHT_REACH_MULTIPLIER).toFixed(1)
              }
              transform={`translate(${emissionOrigin.x.toFixed(2)}, ${emissionOrigin.y.toFixed(2)})`}
              pointerEvents="none"
              style={{
                opacity:
                  shootEased > 0.005
                    ? Math.min(1, shootEased * (0.78 + faceplateLightProgress * 0.22))
                    : 0,
              }}
            >
              <g
                style={{
                  transform: `scale(${0.18 + shootEased * 0.82})`,
                  transformOrigin: '0px 0px',
                }}
              >
                <circle
                  r={faceplateRadiusPx * 2.2}
                  fill="url(#bitruvius-faceplate-emission-grad)"
                />
              </g>
            </g>
          );
        })()}
        {legacyModel && !showDorsalSpines && (
          <g data-front-hand-overlay="true" pointerEvents="none">
            {(['R', 'L'] as const).map((side) => {
              const handId: JointId = side === 'R' ? 'handR' : 'handL';
              const fingerId: JointId = side === 'R' ? 'fingerR' : 'fingerL';
              const handMatrix = svgMatrices[handId];
              const fingerMatrix = svgMatrices[fingerId];
              return (
                <g key={side}>
                  <g
                    transform={toMatrixAttr(handMatrix)}
                    fill={bodyFill}
                    stroke={segStroke(handId)}
                    strokeWidth={segStrokeWidth(handId)}
                    strokeOpacity={segStrokeOpacity(handId)}
                  >
                    <circle cx="1283" cy="688" r="15" vectorEffect="non-scaling-stroke" />
                    <path
                      d="M1272,688 C1274,672 1282,668 1296,668 C1312,668 1322,676 1322,688 C1322,700 1312,708 1296,708 C1282,708 1274,704 1272,688 Z"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                  <g
                    transform={toMatrixAttr(fingerMatrix)}
                    fill={
                      activeLaserSide === side || activeLaserSide === 'both'
                        ? pencilMode
                          ? getPencilPaletteForSide(side)[0]
                          : side === 'R'
                          ? palette.fingertipRCapHex
                          : palette.fingertipLCapHex
                        : bodyFill
                    }
                    stroke={segStroke(fingerId)}
                    strokeWidth={segStrokeWidth(fingerId)}
                    strokeOpacity={segStrokeOpacity(fingerId)}
                  >
                    <circle cx="1283" cy="688" r="14" vectorEffect="non-scaling-stroke" />
                    <path
                      d="M1283,674 C1305,674 1360,678 1392,681 L1405,688 L1392,695 C1360,698 1305,702 1283,702 C1275,702 1269,696 1269,688 C1269,680 1275,674 1283,674 Z"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                </g>
              );
            })}
          </g>
        )}

        {/* Selective full-saturation fingertip beacons (drawn above front hand overlay) */}
        <g data-fingertip-highlights="true" pointerEvents="none" display={legacyModel ? undefined : 'none'}>
          {([
            {
              id: 'fingerTipR' as JointId,
              side: 'R' as const,
              fullSat: palette.fingertipRFullSat,
              capHex: palette.fingertipRCapHex,
              ringHex: palette.fingertipRRingHex,
            },
            {
              id: 'fingerTipL' as JointId,
              side: 'L' as const,
              fullSat: palette.fingertipLFullSat,
              capHex: palette.fingertipLCapHex,
              ringHex: palette.fingertipLRingHex,
            },
          ] as const).map((tip) => {
            const pt = computedJoints[tip.id];
            const showBeacon = tip.fullSat || pencilMode || greyscaleMode;
            if (!showBeacon) return null;
            return (
              <g
                key={tip.id}
                data-fingertip-beacon={tip.side}
                data-fingertip-full-sat={tip.fullSat ? 'true' : 'false'}
                transform={`translate(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}) scale(${1 / zoom})`}
              >
                {tip.fullSat && (
                  <circle
                    r={6.2}
                    fill="none"
                    stroke={tip.ringHex}
                    strokeOpacity={0.85}
                    strokeWidth={1.35}
                  />
                )}
                <circle
                  r={tip.fullSat ? 3.2 : 2.2}
                  fill={tip.capHex}
                  fillOpacity={tip.fullSat ? 0.96 : 0.65}
                  stroke={tip.ringHex}
                  strokeWidth={tip.fullSat ? 1.0 : 0.6}
                  strokeOpacity={tip.fullSat ? 0.9 : 0.45}
                />
              </g>
            );
          })}
        </g>
      </g>
    </g>
  );
});
