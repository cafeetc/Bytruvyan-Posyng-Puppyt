import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CANVAS_ORIGIN } from '../engine/PoseEngine.ts';
import {
  applyDigitSeparationCoupling,
  computeArmature,
  createPosePreset,
  shortestAngleDelta,
} from './kinematics.ts';

describe('Digit Separation Coupling & Hand Rotation (replacing thumb lock)', () => {
  it('allows independent thumb rotation within 90 degrees of finger', () => {
    const base = {
      ...createPosePreset('tpose'),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
    };
    const fingerInit = base.joints.fingerR.localAngle;

    // Rotate thumb by 30 degrees (well within 90 degree separation)
    const result = applyDigitSeparationCoupling(base, 'thumbR', 30);
    assert.equal(result.joints.thumbR.localAngle, 30);
    assert.equal(result.joints.fingerR.localAngle, fingerInit, 'Finger should remain unchanged within 90 deg');
  });

  it('causes thumb to drive finger when rotated more than 90 degrees away from finger', () => {
    const base = {
      ...createPosePreset('tpose'),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
    };

    // Drive thumb to 120 degrees with finger at 0
    const result = applyDigitSeparationCoupling(base, 'thumbR', 120);
    assert.equal(result.joints.thumbR.localAngle, 120);
    const separation = Math.abs(shortestAngleDelta(result.joints.fingerR.localAngle, 120));
    assert.ok(separation <= 90.001, `Finger should be dragged along within 90 degrees (actual ${separation})`);
    assert.ok(result.joints.fingerR.localAngle !== base.joints.fingerR.localAngle, 'Finger local angle must have shifted');
  });

  it('causes finger to drive thumb when finger is independently rotated more than 90 degrees away from thumb', () => {
    const base = {
      ...createPosePreset('tpose'),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
    };

    // Drive finger to 130 degrees with thumb at -22.5
    const result = applyDigitSeparationCoupling(base, 'fingerR', 130);
    assert.equal(result.joints.fingerR.localAngle, 130);
    const separation = Math.abs(shortestAngleDelta(result.joints.thumbR.localAngle, 130));
    assert.ok(separation <= 90.001, `Thumb should be dragged along within 90 degrees (actual ${separation})`);
    assert.ok(result.joints.thumbR.localAngle !== base.joints.thumbR.localAngle, 'Thumb local angle must have shifted');
  });

  it('applies symmetrically to the left hand digits (thumbL and fingerL)', () => {
    const base = {
      ...createPosePreset('tpose'),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
    };

    const resultThumb = applyDigitSeparationCoupling(base, 'thumbL', -120);
    assert.equal(resultThumb.joints.thumbL.localAngle, -120);
    const sepThumb = Math.abs(shortestAngleDelta(resultThumb.joints.fingerL.localAngle, -120));
    assert.ok(sepThumb <= 90.001, 'Left finger should couple with left thumb');

    const resultFinger = applyDigitSeparationCoupling(base, 'fingerL', 125);
    assert.equal(resultFinger.joints.fingerL.localAngle, 125);
    const sepFinger = Math.abs(shortestAngleDelta(resultFinger.joints.thumbL.localAngle, 125));
    assert.ok(sepFinger <= 90.001, 'Left thumb should couple with left finger');
  });

  it('maintains continuous concentric knuckle placement between wrist and rotated finger without shearing', () => {
    const base = {
      ...createPosePreset('tpose'),
      rootX: DEFAULT_CANVAS_ORIGIN.x,
      rootY: DEFAULT_CANVAS_ORIGIN.y,
    };
    const coupled = applyDigitSeparationCoupling(base, 'thumbR', 110);
    const comp = computeArmature(coupled, DEFAULT_CANVAS_ORIGIN);

    // Both handR and fingerR share the exact same wrist pivot origin
    assert.equal(comp.fingerR.x, comp.handR.x, 'Finger knuckle origin X must match wrist');
    assert.equal(comp.fingerR.y, comp.handR.y, 'Finger knuckle origin Y must match wrist');
    assert.equal(comp.thumbR.x, comp.handR.x, 'Thumb knuckle origin X must match wrist');
    assert.equal(comp.thumbR.y, comp.handR.y, 'Thumb knuckle origin Y must match wrist');
  });
});
