import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultConstraints, createPoseEngine, DEFAULT_CANVAS_ORIGIN } from '../engine/PoseEngine';
import {
  captureSnapbackTarget,
  createCanonicalRestTPose,
  isTPoseActiveOnScreen,
  resolveSnapbackDestination,
} from './snapback';

test('canonical rest T-pose is recognized as active and blocks custom snapback capture', () => {
  const engine = createPoseEngine();
  const { pose, constraints } = engine.getSnapshot();

  assert.equal(
    isTPoseActiveOnScreen(pose.armature, constraints, DEFAULT_CANVAS_ORIGIN),
    true
  );
  const attempt = captureSnapbackTarget(pose.armature, constraints, DEFAULT_CANVAS_ORIGIN);
  assert.equal(attempt.activated, false);
  assert.equal(attempt.target, null);
});

test('any slight change from T-pose deactivates T-pose state and allows double-click snapback capture', () => {
  const engine = createPoseEngine();
  const base = engine.getArmature();
  const constraints = createDefaultConstraints(DEFAULT_CANVAS_ORIGIN);

  const slightlyMoved = {
    ...base,
    joints: {
      ...base.joints,
      humerusR: {
        ...base.joints.humerusR,
        localAngle: base.joints.humerusR.localAngle + 0.25,
      },
    },
  };

  assert.equal(
    isTPoseActiveOnScreen(slightlyMoved, constraints, DEFAULT_CANVAS_ORIGIN),
    false
  );
  const captured = captureSnapbackTarget(slightlyMoved, constraints, DEFAULT_CANVAS_ORIGIN);
  assert.equal(captured.activated, true);
  assert.ok(captured.target);
  assert.equal(
    captured.target.armature.joints.humerusR.localAngle,
    slightlyMoved.joints.humerusR.localAngle
  );
});

test('shifting ground pressure plate also counts as leaving T-pose for snapback capture', () => {
  const engine = createPoseEngine();
  const { pose, constraints } = engine.getSnapshot();
  const shiftedConstraints = {
    ...constraints,
    pressurePlateY: constraints.groundY - 12,
  };

  assert.equal(
    isTPoseActiveOnScreen(pose.armature, shiftedConstraints, DEFAULT_CANVAS_ORIGIN),
    false
  );
  const captured = captureSnapbackTarget(
    pose.armature,
    shiftedConstraints,
    DEFAULT_CANVAS_ORIGIN
  );
  assert.equal(captured.activated, true);
  assert.equal(captured.target?.pressurePlateY, constraints.groundY - 12);
});

test('resolveSnapbackDestination snaps to captured pose when custom target is active and preserves non-tpose preset', () => {
  const canonical = createCanonicalRestTPose(DEFAULT_CANVAS_ORIGIN);
  const customPose = {
    ...canonical,
    joints: {
      ...canonical.joints,
      forearmL: {
        ...canonical.joints.forearmL,
        localAngle: canonical.joints.forearmL.localAngle + 42,
      },
    },
  };
  const draggedPose = {
    ...customPose,
    joints: {
      ...customPose.joints,
      humerusR: {
        ...customPose.joints.humerusR,
        localAngle: customPose.joints.humerusR.localAngle - 50,
      },
    },
  };

  const customDest = resolveSnapbackDestination({
    snapbackEnabled: true,
    customTarget: { armature: customPose, pressurePlateY: 612 },
    currentArmature: draggedPose,
    canvasOrigin: DEFAULT_CANVAS_ORIGIN,
  });
  assert.equal(customDest.shouldSnapBack, true);
  assert.equal(customDest.shouldResetToTPose, false);
  assert.equal(
    customDest.targetArmature.joints.forearmL.localAngle,
    customPose.joints.forearmL.localAngle
  );
  assert.equal(customDest.targetPressurePlateY, 612);

  const defaultDest = resolveSnapbackDestination({
    snapbackEnabled: true,
    customTarget: null,
    currentArmature: draggedPose,
    canvasOrigin: DEFAULT_CANVAS_ORIGIN,
  });
  assert.equal(defaultDest.shouldSnapBack, true);
  assert.equal(defaultDest.shouldResetToTPose, true);
  assert.equal(defaultDest.targetPressurePlateY, undefined);
});

test('floorSnap is incorporated into default ground constraints', () => {
  const defaults = createDefaultConstraints(DEFAULT_CANVAS_ORIGIN);
  assert.equal(defaults.floorSnap, true);
});
