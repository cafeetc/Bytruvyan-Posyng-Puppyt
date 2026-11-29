import assert from 'node:assert/strict';
import test from 'node:test';
import { createPosePreset } from './kinematics';
import { deserializePose, serializeLottiePose, serializePose } from './poseSerialization';

test('pose JSON export imports the same armature', () => {
  const pose = createPosePreset('tpose');
  const roundTrip = deserializePose(serializePose(pose));
  assert.deepEqual(roundTrip, pose);
});

test('Lottie export is versioned and contains every joint channel', () => {
  const pose = createPosePreset('tpose');
  const exported = JSON.parse(serializeLottiePose(pose)) as {
    fr: number;
    meta: { source: string; version: number };
    joints: Record<string, unknown>;
  };
  assert.equal(exported.fr, 24);
  assert.equal(exported.meta.source, 'bitruvius-pose');
  assert.equal(exported.meta.version, 1);
  assert.equal(Object.keys(exported.joints).length, Object.keys(pose.joints).length);
});

test('foreign pose files are rejected without a partial armature', () => {
  assert.throws(() => deserializePose('{"format":"other","version":1}'));
});
