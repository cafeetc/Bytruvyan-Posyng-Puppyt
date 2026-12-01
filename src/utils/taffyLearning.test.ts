import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseTaffyPath, initialTaffyExperience, learnTaffyGesture, sampleTaffyPath } from './taffyLearning';

test('TAFFY backs off after a failure and explores after a clean gesture', () => {
  const failed = learnTaffyGesture(initialTaffyExperience, false);
  assert.equal(chooseTaffyPath(failed), 'direct');
  assert.ok(failed.scale < initialTaffyExperience.scale);
  const clean = learnTaffyGesture(failed, true);
  assert.equal(chooseTaffyPath(clean), 'return');
  assert.ok(clean.scale > failed.scale);
  const many = Array.from({ length: 30 }).reduce<typeof clean>(state => learnTaffyGesture(state, false), clean);
  assert.equal(many.scale, 0.35);
});

test('TAFFY paths start at pickup, and return gestures ease through the turn', () => {
  assert.deepEqual(sampleTaffyPath('arc', 0, 80, 0), { x: 0, y: 0, reach: 0 });
  assert.ok(sampleTaffyPath('arc', 0.5, 80, 0).y > 0);
  assert.deepEqual(sampleTaffyPath('return', 1, 80, 0), { x: 0, y: 0, reach: 0 });
  assert.equal(sampleTaffyPath('return', 0.5, 80, 0).x, 80);
  assert.ok(80 - sampleTaffyPath('return', 0.49, 80, 0).x < 0.02);
});
