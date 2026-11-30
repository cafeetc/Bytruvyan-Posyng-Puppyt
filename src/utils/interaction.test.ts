import assert from 'node:assert/strict';
import test from 'node:test';
import { createPoseEngine } from '../engine/PoseEngine';
import {
  computeAnatomicalZoomTarget,
  erasePencilStrokesNearPoint,
} from './interaction';
import { appendPencilPoint, PencilStroke } from './pencilStrokes';

test('anatomical zoom anchors correctly above, below, and directly on waist', () => {
  const engine = createPoseEngine();
  const joints = engine.getComputedJoints();
  const waist = joints.lumbar;

  // 1. Directly hovering on waist (within 45px) -> target is the pivot between upper and lower
  const hoverWaist = computeAnatomicalZoomTarget({
    cursorWorld: { x: waist.x + 5, y: waist.y - 10 },
    computedJoints: joints,
    waistHoverThresholdPx: 45,
  });
  assert.equal(hoverWaist.region, 'waist-pivot');
  assert.equal(hoverWaist.target.x, waist.x);
  assert.equal(hoverWaist.target.y, waist.y);

  // 2. Above waist near head -> targets faceplate (lip)
  const hoverHead = computeAnatomicalZoomTarget({
    cursorWorld: { x: joints.lip.x, y: joints.lip.y - 40 },
    computedJoints: joints,
  });
  assert.equal(hoverHead.region, 'faceplate');
  assert.equal(hoverHead.target.x, joints.lip.x);
  assert.equal(hoverHead.target.y, joints.lip.y);

  // 3. Above waist near screen-left hand (handR) -> targets handR
  const hoverHandR = computeAnatomicalZoomTarget({
    cursorWorld: { x: joints.handR.x - 20, y: joints.handR.y + 10 },
    computedJoints: joints,
  });
  assert.equal(hoverHandR.region, 'handR');
  assert.equal(hoverHandR.target.x, joints.handR.x);

  // 4. Above waist near screen-right hand (handL) -> targets handL
  const hoverHandL = computeAnatomicalZoomTarget({
    cursorWorld: { x: joints.handL.x + 20, y: joints.handL.y + 10 },
    computedJoints: joints,
  });
  assert.equal(hoverHandL.region, 'handL');
  assert.equal(hoverHandL.target.x, joints.handL.x);

  // 5. Below waist -> targets feet
  const hoverFeet = computeAnatomicalZoomTarget({
    cursorWorld: { x: joints.footR.x, y: joints.footR.y - 30 },
    computedJoints: joints,
  });
  assert.equal(hoverFeet.region, 'feet');
  assert.equal(hoverFeet.target.x, joints.footR.x);
});

test('erasePencilStrokesNearPoint erases pencil stroke points within radius', () => {
  let strokes: PencilStroke[] = [];
  strokes = appendPencilPoint(strokes, 's1', 'R', { x: 100, y: 100 });
  strokes = appendPencilPoint(strokes, 's1', 'R', { x: 105, y: 105 });
  strokes = appendPencilPoint(strokes, 's1', 'R', { x: 200, y: 200 });
  strokes = appendPencilPoint(strokes, 's1', 'R', { x: 205, y: 205 });

  assert.equal(strokes[0].points.length, 4);

  // Erasing around (100, 100) removes nearby points but preserves distant (200, 200) points
  const erased = erasePencilStrokesNearPoint(strokes, { x: 100, y: 100 }, 24);
  assert.equal(erased.length, 1);
  assert.equal(erased[0].points.length, 2);
  assert.equal(erased[0].points[0].x, 200);

  // Erasing all remaining points removes the stroke
  const cleared = erasePencilStrokesNearPoint(erased, { x: 200, y: 200 }, 24);
  assert.equal(cleared.length, 0);
});
