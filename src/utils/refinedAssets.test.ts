import test from 'node:test';
import assert from 'node:assert/strict';
import parts from '../data/refinedCutout.json';
import { readFileSync } from 'node:fs';

test('refined artwork uses finite similarity registrations and vector geometry', () => {
  for (const part of parts) {
    const [a,b,c,d] = part.registration;
    assert.ok(part.registration.every(Number.isFinite));
    assert.ok(a*a+b*b>0);
    assert.equal(a,d);
    assert.ok(b === -c);
    assert.ok(part.shapes.length>0);
    assert.ok(part.shapes.every(s => ['path','circle'].includes(s.tag)));
  }
  for (const n of [2,19]) assert.ok(parts.some(p => p.sourcePart===n));
  for (let n=1;n<=24;n++) {
    const svg=readFileSync(`public/assets/puppyt/part-${String(n).padStart(2,'0')}.svg`,'utf8');
    assert.ok(!svg.includes('<image'));
    assert.ok(svg.includes('viewBox="0 0 2000 2740"'));
  }
});

test('unverified plates and wrist rods are kept out of the composed model', () => {
  assert.ok(parts.every(part => ![5,20,21].includes(part.sourcePart)));
});
