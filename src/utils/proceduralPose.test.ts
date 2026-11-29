import assert from 'node:assert/strict';
import test from 'node:test';
import { computeArmature, createPosePreset, solveFaceplateLookIK, solveFingerLaserPointIK } from './kinematics';

test('seeded pointer sweeps produce finite faceplate and laser poses', () => {
  let seed = 1731;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const baseline = createPosePreset('tpose');
  const origin = { x: 700, y: 700 };
  for (let gesture = 0; gesture < 24; gesture++) {
    const startAngle = random() * Math.PI * 2;
    const radius = 120 + random() * 700;
    for (let frame = 0; frame < 12; frame++) {
      const angle = startAngle + frame * 0.08;
      const x = origin.x + Math.cos(angle) * radius;
      const y = origin.y + Math.sin(angle) * radius;
      const pose = gesture % 3 === 0
        ? solveFaceplateLookIK(baseline, x, y, origin)
        : solveFingerLaserPointIK(baseline, gesture % 2 ? 'fingerTipR' : 'fingerTipL', x, y, origin);
      assert.equal(pose.rootX, baseline.rootX);
      assert.equal(pose.rootY, baseline.rootY);
      for (const joint of Object.values(computeArmature(pose, origin))) {
        assert.ok(Number.isFinite(joint.x) && Number.isFinite(joint.y));
      }
    }
  }
});
