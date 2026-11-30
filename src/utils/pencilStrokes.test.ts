import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTRO_STAGE_OBJECTS,
  createStageObjectRegistry,
  getIntroStageObjects,
  getStageObjectByKind,
} from '../data/stageObjects';
import {
  appendPencilPoint,
  buildStrokePathD,
  getPencilPaletteForSide,
  hasLaserLeftHand,
  loadPencilStrokes,
  parsePencilStrokes,
  resolvePlacedStrokeColor,
  savePencilStrokes,
  shouldRenderPencilLines,
  type PencilStroke,
} from './pencilStrokes';

test('Pencil palettes match left (R: purple -> green -> dark purple) and complementary right (L: green -> purple -> dark green)', () => {
  const leftStops = getPencilPaletteForSide('R');
  const rightStops = getPencilPaletteForSide('L');
  assert.deepEqual(leftStops, ['#A855F7', '#22C55E', '#3B0764']);
  assert.deepEqual(rightStops, ['#22C55E', '#A855F7', '#14532D']);
});

test('hasLaserLeftHand only triggers once laser leaves the hand threshold or exits the circle', () => {
  const tip = { x: 400, y: 688 };
  assert.equal(hasLaserLeftHand(tip, { x: 405, y: 690 }, false, 14), false);
  assert.equal(hasLaserLeftHand(tip, { x: 416, y: 688 }, false, 14), true);
  assert.equal(hasLaserLeftHand(tip, { x: 402, y: 688 }, true, 14), true);
});

test('appendPencilPoint creates, deduplicates sub-step points, and formats SVG path strings', () => {
  let strokes: PencilStroke[] = [];
  strokes = appendPencilPoint(strokes, 'stroke-1', 'R', { x: 100, y: 200 }, 3, 1000);
  assert.equal(strokes.length, 1);
  assert.equal(strokes[0].side, 'R');
  assert.equal(strokes[0].points.length, 1);

  // Within minStepPx -> no-op
  strokes = appendPencilPoint(strokes, 'stroke-1', 'R', { x: 101, y: 201 }, 3, 1005);
  assert.equal(strokes[0].points.length, 1);

  // Beyond minStepPx -> appends point
  strokes = appendPencilPoint(strokes, 'stroke-1', 'R', { x: 120, y: 220 }, 3, 1010);
  assert.equal(strokes[0].points.length, 2);
  assert.equal(buildStrokePathD(strokes[0].points), 'M 100.00 200.00 L 120.00 220.00');

  // Face laser vision / Brush creates bold stroke (3.6px = 2x standard 1.8px)
  let faceStrokes: PencilStroke[] = [];
  faceStrokes = appendPencilPoint(faceStrokes, 'face-1', 'face', { x: 50, y: 50 }, 3, 1020);
  assert.equal(faceStrokes[0].side, 'face');
  assert.equal(faceStrokes[0].isBold, true);
  assert.equal(faceStrokes[0].strokeWidth, 3.6);
});

test('pencil lines visibility gates to pencilMode active unless pinned with shift', () => {
  assert.equal(shouldRenderPencilLines({ pencilMode: true }), true);
  assert.equal(shouldRenderPencilLines({ pencilMode: false }), false);
  assert.equal(shouldRenderPencilLines({ pencilMode: false, pinnedLinesVisible: false }), false);
  // Shift+off workaround keeps lines visible on screen
  assert.equal(shouldRenderPencilLines({ pencilMode: false, pinnedLinesVisible: true }), true);
});

test('standard pencil lines are 1.8px while bold Brush face lines are twice as thick (3.6px)', () => {
  const std = appendPencilPoint([], 's1', 'R', { x: 0, y: 0 });
  assert.equal(std[0].strokeWidth, 1.8);
  const bold = appendPencilPoint([], 'b1', 'face', { x: 0, y: 0 });
  assert.equal(bold[0].strokeWidth, 3.6);
});

test('placed pencil lines settle into purple (Left R / face) and green (Right L) instead of gradient', () => {
  assert.equal(resolvePlacedStrokeColor('R', false), '#3B0764');
  assert.equal(resolvePlacedStrokeColor('L', false), '#14532D');
  assert.equal(resolvePlacedStrokeColor('face', false), '#3B0764');
  assert.equal(resolvePlacedStrokeColor('R', true), '#3B0764');
  assert.equal(resolvePlacedStrokeColor('L', true), '#14532D');
});


test('Pencil strokes persist across save/load roundtrips and reject corrupt payloads', () => {
  const memory = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memory.set(k, v);
    },
  };

  let strokes: PencilStroke[] = [];
  strokes = appendPencilPoint(strokes, 's-left', 'R', { x: 300, y: 400 }, 3, 1);
  strokes = appendPencilPoint(strokes, 's-left', 'R', { x: 340, y: 420 }, 3, 2);
  strokes = appendPencilPoint(strokes, 's-right', 'L', { x: 1200, y: 400 }, 3, 3);
  savePencilStrokes(strokes, mockStorage);

  const restored = loadPencilStrokes(mockStorage);
  assert.equal(restored.length, 2);
  assert.deepEqual(restored[0].stops, ['#A855F7', '#22C55E', '#3B0764']);
  assert.deepEqual(restored[1].stops, ['#22C55E', '#A855F7', '#14532D']);
  assert.deepEqual(parsePencilStrokes('not-json'), []);
});

test('Stage objects registry holds intro/future objects in code with menu visibility disabled', () => {
  const registry = createStageObjectRegistry();
  assert.equal(Object.keys(registry).length, INTRO_STAGE_OBJECTS.length);
  for (const obj of Object.values(registry)) {
    assert.equal(obj.exposedInMenu, false, `${obj.id} must not be exposed in Studio UI menu`);
  }
  const introObjs = getIntroStageObjects(registry);
  assert.ok(introObjs.some((o) => o.kind === 'planquette_arc'));
  assert.ok(introObjs.some((o) => o.kind === 'sense_orb'));
  assert.ok(getStageObjectByKind('pencil_surface', registry));
});
