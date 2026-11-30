import test from 'node:test';
import assert from 'node:assert/strict';
import {
  desaturateHex,
  hexToHsl,
  measureSaturation,
  resolveMannequinPalette,
  type PaletteResolveInput,
} from './colorPalette';

function baseInput(overrides: Partial<PaletteResolveInput> = {}): PaletteResolveInput {
  return {
    darkMode: false,
    greyscaleMode: false,
    isModelActive: false,
    isModelHovered: false,
    hoveredJointId: null,
    selectedJointId: 'pelvis',
    isFaceplateActive: false,
    isFaceplateChargingOrShooting: false,
    hasFireball: false,
    activeLaserSide: null,
    pencilMode: false,
    isPoseActive: false,
    ...overrides,
  };
}

test('Dark mode uses light green body with distinct high-contrast purple joints and legible ground', () => {
  const dark = resolveMannequinPalette(baseInput({ darkMode: true }));
  const [, bodyS, bodyL] = hexToHsl(dark.bodyStops[1]);
  assert.ok(bodyL > 0.65, `expected light-green dark mode body luminance > 0.65, got ${bodyL}`);
  assert.ok(bodyS > 0.5, `expected saturated light-green dark mode body, got ${bodyS}`);
  assert.notEqual(dark.bodyStops[1], dark.jointFillHex, 'joints must not match body fill');
  assert.notEqual(dark.bodyStops[1], dark.thumbBaseHex, 'thumb fill must differ from body fill');
  assert.ok(dark.bodyBaseOutlineHex, 'dark mode figure needs dark outline separation');
  const [, , groundL] = hexToHsl(dark.groundHex);
  assert.ok(groundL > 0.6, `expected legible light-green ground line in dark mode, got ${groundL}`);
});

test('Greyscale idle keeps figure and joints almost greyscale, canvas strictly greyscale, and faceplate high-contrast purple', () => {
  const gsIdle = resolveMannequinPalette(baseInput({ greyscaleMode: true }));
  const bodySat = measureSaturation(gsIdle.bodyStops[1]);
  const jointSat = measureSaturation(gsIdle.jointFillHex);
  const [faceHue, faceSat, faceL] = hexToHsl(gsIdle.faceplateStops[1]);
  const [, , bodyL] = hexToHsl(gsIdle.bodyStops[1]);
  const [, , jointL] = hexToHsl(gsIdle.jointFillHex);

  assert.ok(bodySat > 0.02 && bodySat < 0.2, `idle greyscale body sat ${bodySat} should be subtly saturated`);
  assert.ok(jointSat > 0.02 && jointSat < 0.25, `idle greyscale joint sat ${jointSat} should be subtly saturated`);
  assert.ok(faceHue > 0.68 && faceHue < 0.85, `greyscale faceplate hue ${faceHue} must be purple`);
  assert.ok(faceSat > 0.05 && faceSat < 0.3, `idle greyscale faceplate sat ${faceSat} should stay muted`);
  assert.equal(gsIdle.faceplateIsFullSat, false);
  // Upped contrast checks for joints & faceplate vs body in light greyscale
  assert.ok(Math.abs(jointL - bodyL) > 0.45, `greyscale joint luminance contrast too low: ${jointL} vs ${bodyL}`);
  assert.ok(Math.abs(faceL - bodyL) > 0.45, `greyscale faceplate luminance contrast too low: ${faceL} vs ${bodyL}`);
  assert.ok(gsIdle.jointOuterStrokeHex, 'greyscale joints need crisp outer stroke contrast');
  assert.ok(gsIdle.faceplateRimHex, 'greyscale faceplate needs crisp rim stroke contrast');
  // Canvas strictly greyscale
  assert.equal(measureSaturation(gsIdle.stageBgHex), 0);
  assert.equal(measureSaturation(gsIdle.groundHex), 0);
});

test('Greyscale active/hovering boosts joint saturation while faceplate & fingertips hit full saturation when active', () => {
  const gsHoverJoint = resolveMannequinPalette(
    baseInput({ greyscaleMode: true, isModelHovered: true, hoveredJointId: 'elbowR' as never })
  );
  assert.ok(
    measureSaturation(gsHoverJoint.jointFillHex) > 0.35,
    'hovering model in greyscale must keep joints somewhat saturated'
  );
  assert.ok(
    measureSaturation(gsHoverJoint.bodyStops[1]) < 0.2,
    'figure body remains almost greyscale even when hovering'
  );

  const gsFaceActive = resolveMannequinPalette(
    baseInput({ greyscaleMode: true, isModelActive: true, isFaceplateActive: true })
  );
  assert.equal(gsFaceActive.faceplateIsFullSat, true);
  assert.ok(
    measureSaturation(gsFaceActive.faceplateStops[1]) > 0.7,
    `active greyscale faceplate must reach full saturation, got ${measureSaturation(gsFaceActive.faceplateStops[1])}`
  );
  const [activeFaceHue] = hexToHsl(gsFaceActive.faceplateStops[1]);
  assert.ok(activeFaceHue > 0.68 && activeFaceHue < 0.85, 'active greyscale faceplate stays purple');

  const gsTipActive = resolveMannequinPalette(
    baseInput({ greyscaleMode: true, isModelActive: true, activeLaserSide: 'R' })
  );
  assert.equal(gsTipActive.fingertipRFullSat, true);
  assert.equal(gsTipActive.fingertipLFullSat, false);
  assert.ok(
    measureSaturation(gsTipActive.fingertipRCapHex) > 0.7,
    'active R fingertip must reach full saturation in greyscale'
  );
  assert.ok(
    measureSaturation(gsTipActive.fingertipLCapHex) < 0.25,
    'inactive L fingertip stays muted in greyscale'
  );
});

test('Color mode desaturates and lightens canvas end state during laser or face-cannon activation while keeping beams/cannon saturated', () => {
  const idleLight = resolveMannequinPalette(baseInput({ darkMode: false, greyscaleMode: false }));
  const activeLight = resolveMannequinPalette(
    baseInput({ darkMode: false, greyscaleMode: false, activeLaserSide: 'R', isModelActive: true })
  );
  const [, , idleBgL] = hexToHsl(idleLight.stageBgHex);
  const [, , activeBgL] = hexToHsl(activeLight.stageBgHex);
  assert.ok(activeBgL > idleBgL, `expected lighter end-state canvas bg when laser active: ${activeBgL} > ${idleBgL}`);
  assert.ok(measureSaturation(activeLight.fingertipRCapHex) > 0.7, 'active fingertip/laser stays saturated');
  assert.ok(measureSaturation(activeLight.faceplateStops[1]) > 0.7, 'face cannon/plate stays saturated');

  const idleDark = resolveMannequinPalette(baseInput({ darkMode: true, greyscaleMode: false }));
  const activeDark = resolveMannequinPalette(
    baseInput({ darkMode: true, greyscaleMode: false, isFaceplateChargingOrShooting: true, isModelActive: true })
  );
  const [, , idleDarkBgL] = hexToHsl(idleDark.stageBgHex);
  const [, , activeDarkBgL] = hexToHsl(activeDark.stageBgHex);
  assert.ok(
    activeDarkBgL > idleDarkBgL,
    `expected lighter end-state dark canvas bg when cannon active: ${activeDarkBgL} > ${idleDarkBgL}`
  );
});

test('desaturateHex preserves near-zero saturation at 0 and identity at 1', () => {
  assert.equal(desaturateHex('#9333EA', 1), '#9333EA');
  assert.ok(measureSaturation(desaturateHex('#9333EA', 0)) < 0.01);
});
