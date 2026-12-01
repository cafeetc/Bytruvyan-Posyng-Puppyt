import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoseEngine } from '../engine/PoseEngine';
import { awakening, elastisnap, parseFilm } from './project';

test('opening round-trips edited text, choice parts and camera', () => {
  const film = structuredClone(awakening);
  const choice = film.shots[3];
  choice.marks[1] = { ...choice.marks[1], text: 'Yes', parts: ['feet'], next: '00' };
  choice.camera = { zoom: 2, pan: { x: 30, y: 24 } };
  const baseline = createPoseEngine().getArmature();
  assert.deepEqual(parseFilm(JSON.stringify(film), baseline), film);
  choice.marks[1].next = 'missing';
  assert.throws(() => parseFilm(JSON.stringify(film), baseline), /Invalid shot 02/);
});

test('Elastisnap overshoots on four and five and lands exactly on six', () => {
  const from = { zoom: 2, pan: { x: 0, y: 0 } };
  const to = { zoom: 2, pan: { x: 60, y: 40 } };
  for (const frame of [4, 5]) assert.ok(elastisnap(from, to, frame).zoom < to.zoom);
  assert.deepEqual(elastisnap(from, to, 6), to);
});
