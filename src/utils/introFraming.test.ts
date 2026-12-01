import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CALIBRATING_HANDS_DURATION_MS,
  CALIBRATING_HANDS_LABEL,
  DWELL_BURN_FRAME_MS,
  FACEPLATE_ZOOM_SPAN_PX,
  GREETING_1_LINGER_MS,
  INTRO_ANSWERS_REVEALED_PROMPT,
  INTRO_GREETING_LINE_1_SETTLED,
  INTRO_GREETING_PART_2,
  INTRO_SPOTLIGHT_REVEAL_PROMPT,
  PLANQUETTE_ARC_FONT_SIZE,
  PLANQUETTE_CALIBRATION_KICKER,
  PLANQUETTE_CHOOSE_HAND_LABEL,
  SPOTLIGHT_ABSORB_DURATION_MS,
  SPOTLIGHT_RELEASE_DURATION_MS,
  SPOTLIGHT_SHOOT_DURATION_MS,
  WELCOME_CAMERA_ZOOM,
  canSelectIntroChoice,
  computeCalibratingHandsDots,
  computeCalibratingHandsPanCamera,
  computeDwellBurnFrame,
  computeFaceOuterPoint,
  computeFaceplateBounceFrame,
  computeFaceplateGreenCharge,
  computeFaceplateZoomCamera,
  computeHaloAbsorptionState,
  computeHandCalibrationTargets,
  computePlanquetteArc,
  computeSenseOrbFrame,
  computeSpotlightBeamState,
  computeVitruvianCircleBoundaryPin,
  computeWelcomeCamera,
  computeWelcomeTitleLayout,
  evaluateSenseSpotlightTargets,
  getSpotlightPhaseLabel,
  hitTestPlanquetteArc,
  stepSpotlightTransition,
} from './introFraming.ts';

describe('introFraming spotlight transition', () => {
  it('absorbs halo completely before emitting spotlight cone', () => {
    let state = { absorbProgress: 0, shootProgress: 0 };
    assert.equal(getSpotlightPhaseLabel(state), 'idle');

    // Midway through absorption, shootProgress must still be 0
    state = stepSpotlightTransition(state, true, SPOTLIGHT_ABSORB_DURATION_MS * 0.5);
    assert.ok(state.absorbProgress > 0.45 && state.absorbProgress < 0.55);
    assert.equal(state.shootProgress, 0);
    assert.equal(getSpotlightPhaseLabel(state), 'absorbing');

    // Finish absorption
    state = stepSpotlightTransition(state, true, SPOTLIGHT_ABSORB_DURATION_MS * 0.5);
    assert.ok(state.absorbProgress >= 0.99);
    assert.equal(getSpotlightPhaseLabel(state), 'emitting');

    // Complete emission
    state = stepSpotlightTransition(state, true, SPOTLIGHT_SHOOT_DURATION_MS);
    assert.equal(state.absorbProgress, 1);
    assert.equal(state.shootProgress, 1);
  });

  it('retracts beam cleanly before releasing halo', () => {
    let state = { absorbProgress: 1, shootProgress: 1 };
    state = stepSpotlightTransition(state, false, SPOTLIGHT_RELEASE_DURATION_MS * 0.4);
    assert.ok(state.shootProgress < 0.7 && state.shootProgress > 0.4);
    assert.equal(state.absorbProgress, 1);

    state = stepSpotlightTransition(state, false, SPOTLIGHT_RELEASE_DURATION_MS * 2.5);
    assert.equal(state.shootProgress, 0);
    assert.equal(state.absorbProgress, 0);
    assert.equal(getSpotlightPhaseLabel(state), 'idle');
  });

  it('shrinks halo into exact faceplate radius and fades out cleanly', () => {
    const navel = { x: 681.5, y: 800 };
    const faceplate = { x: 681.5, y: 547 };
    const start = computeHaloAbsorptionState(navel, faceplate, 25.5, 420, 0);
    assert.equal(start.scale, 1);
    assert.equal(start.opacity, 1);
    assert.deepEqual(start.center, navel);

    const end = computeHaloAbsorptionState(navel, faceplate, 25.5, 420, 1);
    assert.ok(Math.abs(end.scale - 25.5 / 420) < 0.01);
    assert.equal(end.opacity, 0);
    assert.ok(Math.hypot(end.center.x - faceplate.x, end.center.y - faceplate.y) < 0.1);
  });

  it('keeps faceplate default complementary (purple dark, green light) and shifts into luminous emerald', () => {
    const restLight = computeFaceplateGreenCharge(0, 0, false);
    const restDark = computeFaceplateGreenCharge(0, 0, true);
    assert.equal(restLight.fillHex.toLowerCase(), '#16a34a');
    assert.equal(restDark.fillHex.toLowerCase(), '#9333ea');

    const midAbsorb = computeFaceplateGreenCharge(0.5, 0, true);
    const fullAbsorb = computeFaceplateGreenCharge(1, 0, true);
    const fullEmit = computeFaceplateGreenCharge(1, 1, true);

    assert.equal(restDark.chargeIntensity, 0);
    assert.ok(midAbsorb.chargeIntensity > 0.4 && midAbsorb.chargeIntensity < 0.6);
    assert.equal(fullAbsorb.chargeIntensity, 1);
    assert.notEqual(restDark.fillHex, fullAbsorb.fillHex);
    assert.notEqual(fullAbsorb.fillHex, fullEmit.fillHex);
  });

  it('shoots crisp 2D spotlight tangent cone with uncut complementary origin & green destination circles', () => {
    const beamIdle = computeSpotlightBeamState(
      { x: 681.5, y: 521 },
      { x: 541.5, y: 463 },
      { x: 681.5, y: 760 },
      0,
      25.5,
      360,
      false
    );
    assert.equal(beamIdle.pathD, '');
    assert.equal(beamIdle.stageDimOpacity, 0);

    const beamFull = computeSpotlightBeamState(
      { x: 681.5, y: 521 },
      { x: 541.5, y: 463 },
      { x: 681.5, y: 760 },
      1,
      25.5,
      360,
      false
    );
    assert.ok(beamFull.pathD.startsWith('M '));
    assert.ok(beamFull.pathD.includes(' L '));
    assert.ok(beamFull.stageDimOpacity >= 0.7);
    assert.ok(beamFull.originRadiusPx > 12);
    assert.ok(beamFull.destinationRadiusPx > beamFull.originRadiusPx);
    assert.equal(beamFull.originComplementaryHex.toLowerCase(), '#9333ea');
    assert.ok(beamFull.target.x < 681.5);
  });
});

describe('introFraming unbroken greeting, hand calibration, zoom, dual-cursor & sense orb', () => {
  it('provides clean prompt strings, 3000ms calibration, 1.5x arc font, and 37% welcome zoom', () => {
    assert.equal(INTRO_GREETING_LINE_1_SETTLED, 'Greetings, pyrson.');
    assert.equal(INTRO_GREETING_PART_2, 'Have you no name?');
    assert.equal(CALIBRATING_HANDS_LABEL, 'CALIBRATING HANDS');
    assert.equal(CALIBRATING_HANDS_DURATION_MS, 3000);
    assert.equal(GREETING_1_LINGER_MS, 2000);
    assert.equal(WELCOME_CAMERA_ZOOM, 0.37);
    assert.equal(PLANQUETTE_ARC_FONT_SIZE, 60);
    assert.equal(INTRO_SPOTLIGHT_REVEAL_PROMPT, 'Grab faceplate to reveal answers.');
    assert.equal(INTRO_ANSWERS_REVEALED_PROMPT, 'Touch Y or N with fingers or faceplate.');
    assert.equal(PLANQUETTE_CALIBRATION_KICKER, 'HAND CALIBRATION');
    assert.equal(PLANQUETTE_CHOOSE_HAND_LABEL, 'Choose a hand.');

    assert.equal(canSelectIntroChoice('handR', false), false);
    assert.equal(canSelectIntroChoice('faceplate', false), true);
    assert.equal(canSelectIntroChoice('handR', true), true);

    const arc = computePlanquetteArc(681.5, 900);
    const { rightHandTarget, leftHandTarget } = computeHandCalibrationTargets(681.5, 900);
    assert.equal(hitTestPlanquetteArc(rightHandTarget.x, rightHandTarget.y, arc)?.char, 'A');
    assert.equal(hitTestPlanquetteArc(leftHandTarget.x, leftHandTarget.y, arc)?.char, 'Z');
    assert.ok(rightHandTarget.x < 681.5 && leftHandTarget.x > 681.5);
  });

  it('cycles calibrating hands ellipsis (. .. ...) and pans from left fingertip to right across 3000ms', () => {
    assert.equal(computeCalibratingHandsDots(0), '.');
    assert.equal(computeCalibratingHandsDots(400), '..');
    assert.equal(computeCalibratingHandsDots(750), '...');
    assert.equal(computeCalibratingHandsDots(1100), '.');
    assert.equal(computeCalibratingHandsDots(2900), '...');

    const leftTip = { x: 80, y: 650 };
    const rightTip = { x: 1280, y: 650 };
    const startCam = computeCalibratingHandsPanCamera(1200, 800, leftTip, rightTip, 0);
    const endCam = computeCalibratingHandsPanCamera(1200, 800, leftTip, rightTip, 1);
    assert.ok(Math.abs(leftTip.x * startCam.zoom + startCam.pan.x - 600) < 1e-2);
    assert.ok(Math.abs(rightTip.x * endCam.zoom + endCam.pan.x - 600) < 1e-2);
  });

  it('pins primary cursor on Vitruvian circle exit and frees secondary aiming cursor on extremes', () => {
    const origin = { x: 681.5, y: 900 };
    const radius = 635;

    const inside = computeVitruvianCircleBoundaryPin(origin, radius, { x: 681.5, y: 500 }, null);
    assert.equal(inside.isPinned, false);
    assert.equal(inside.pinnedPoint, null);
    assert.equal(inside.secondaryCursor, null);

    const exited = computeVitruvianCircleBoundaryPin(origin, radius, { x: 681.5, y: 100 }, null);
    assert.equal(exited.isPinned, true);
    assert.ok(exited.pinnedPoint);
    assert.ok(Math.abs(Math.hypot(exited.pinnedPoint.x - origin.x, exited.pinnedPoint.y - origin.y) - radius) < 1e-3);
    assert.deepEqual(exited.secondaryCursor, { x: 681.5, y: 100 });

    const extremeAim = computeVitruvianCircleBoundaryPin(
      origin,
      radius,
      { x: 2400, y: -600 },
      exited.pinnedPoint
    );
    assert.deepEqual(extremeAim.pinnedPoint, exited.pinnedPoint);
    assert.deepEqual(extremeAim.secondaryCursor, { x: 2400, y: -600 });
  });

  it('computes outer face point perimeter facing aim target rather than center lip joint', () => {
    const lip = { x: 681.5, y: 547.25 };
    const outerRight = computeFaceOuterPoint(lip, { x: 1000, y: 547.25 }, 25.5);
    assert.ok(Math.abs(outerRight.x - (lip.x + 25.5)) < 1e-4);
    assert.ok(Math.abs(outerRight.y - lip.y) < 1e-4);
  });

  it('runs 8 FPS dwell burn alternating oversaturate and divide from green to purple', () => {
    const step0 = computeDwellBurnFrame(0, 1000);
    const step1 = computeDwellBurnFrame(DWELL_BURN_FRAME_MS, 1000);
    const stepEnd = computeDwellBurnFrame(1000, 1000);
    assert.equal(step0.mode, 'oversaturate');
    assert.equal(step0.centerColorHex.toLowerCase(), '#22c55e');
    assert.equal(step1.mode, 'divide');
    assert.equal(stepEnd.centerColorHex.toLowerCase(), '#9333ea');
  });

  it('detects spotlight spotting Y and N targets cleanly', () => {
    const restLip = { x: 681.5, y: 547.25 };
    const yHit = evaluateSenseSpotlightTargets(
      { x: 660, y: 530 },
      { x: restLip.x - 140, y: restLip.y - 84 },
      restLip,
      1
    );
    assert.equal(yHit.hitsY, true);
    assert.equal(yHit.hitsN, false);
  });

  it('centers faceplate zoom strictly on shorter dimension and keeps Welcome banner at 37% above square & raised poses', () => {
    const restLip = { x: 681.5, y: 547.25 };
    const landscape = computeFaceplateZoomCamera(1440, 780, restLip);
    assert.equal(landscape.minViewportSide, 780);
    assert.ok(Math.abs(landscape.zoom - 780 / FACEPLATE_ZOOM_SPAN_PX) < 1e-3);

    const welcomeCam = computeWelcomeCamera(1280, 800);
    assert.equal(welcomeCam.zoom, 0.37);
    const titleLowPose = computeWelcomeTitleLayout(1280, 800, welcomeCam, 265, 340);
    const titleRaisedPose = computeWelcomeTitleLayout(1280, 800, welcomeCam, 265, 110);
    assert.equal(titleLowPose.widthPx, 1280);
    assert.ok(titleLowPose.topPx + titleLowPose.heightPx <= titleLowPose.ceilingScreenY);
    assert.ok(titleRaisedPose.topPx + titleRaisedPose.heightPx <= titleRaisedPose.ceilingScreenY);
  });

  it('shatters once on every wall and corner with four visible fragment frames', () => {
    const origin = { x: 0, y: 0 };
    const bounds = { minX: -100, maxX: 100, minY: -100, maxY: 100 };
    for (const x of [-100, 0, 100]) for (const y of [-100, 0, 100]) {
      if (!x && !y) continue;
      const aim = { x, y };
      const frames = Array.from({ length: 15 }, (_, i) => computeSenseOrbFrame(origin, aim, i / 14, 1, bounds));
      assert.ok(frames[9].coreRadiusPx > 0);
      for (const frame of frames.slice(10, 14)) {
        assert.ok(frame.active && frame.coreRadiusPx === 0);
        assert.ok(Math.hypot(frame.head.x - x, frame.head.y - y) < 1e-6);
        assert.ok(frame.embers.some(e => e.opacity > 0 && Math.abs(e.x) <= 100 && Math.abs(e.y) <= 100));
      }
      assert.equal(frames[14].active, false);
    }
  });

  it('launches faceplate to the boundary and bounces back to the live socket', () => {
    const origin = { x: 0, y: 0 };
    const aim = { x: 80, y: 0 };
    const bounds = { minX: -100, maxX: 100, minY: -100, maxY: 100 };
    const returnSocket = { x: 4, y: -2 };
    const out = computeFaceplateBounceFrame(origin, aim, 0.25, 1, bounds, returnSocket);
    const bounce = computeFaceplateBounceFrame(origin, aim, 0.46, 1, bounds, returnSocket);
    const returning = computeFaceplateBounceFrame(origin, aim, 0.75, 1, bounds, returnSocket);
    const landed = computeFaceplateBounceFrame(origin, aim, 1, 1, bounds, returnSocket);
    assert.ok(out.active && out.head.x > 0 && out.head.x < 100);
    assert.ok(Math.abs(bounce.head.x - 100) < 1e-6);
    assert.ok(returning.active && returning.head.x < 100 && returning.head.x > returnSocket.x);
    assert.equal(landed.active, false);
    assert.ok(Math.hypot(landed.head.x - returnSocket.x, landed.head.y - returnSocket.y) < 1e-6);
  });
});

