import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOLEAN_PALETTE, normalizeBooleanColor, resolveBooleanTone } from './booleanPalette';
import parts from '../data/refinedCutout.json';

test('canonical palette preserves 16 unique identities and independent shade tiers', () => {
  assert.equal(BOOLEAN_PALETTE.length, 16);
  assert.equal(new Set(BOOLEAN_PALETTE.map(t => t.hex)).size, 16);
  assert.equal(resolveBooleanTone('purple.primary'), '#600087');
  assert.equal(resolveBooleanTone('green.secondary'), '#36FF00');
  assert.equal(resolveBooleanTone('neutral.black'), '#0C080D');
  assert.equal(BOOLEAN_PALETTE.filter(t => t.family === 'purple').length, 4);
  assert.equal(BOOLEAN_PALETTE.filter(t => t.family === 'green').length, 4);
});

test('normalization permission preserves human variation and reserves emergency red', () => {
  assert.equal(normalizeBooleanColor('#200722', 'purple.deep', false), '#200722');
  assert.equal(normalizeBooleanColor('#200722', 'purple.deep', true), '#220227');
  assert.equal(normalizeBooleanColor('#CC3333', 'red.emergency', true), '#CC3333');
  assert.notEqual(resolveBooleanTone('red.emergency'), '#D34B4B');
  assert.equal(resolveBooleanTone('red.emergency', { emergency: true }), '#D34B4B');
  assert.ok(BOOLEAN_PALETTE.every(t => t.locked && !t.replaceable));
});

test('SVG regions reference canonical identities, with chromatic and grey rendering', () => {
  for (const part of parts) for (const shape of part.shapes) {
    const id = shape.attrs['data-tone'];
    assert.equal(resolveBooleanTone(id), shape.attrs.fill);
    assert.notEqual(id, 'red.emergency');
    const grey = resolveBooleanTone(id, { greyscaleMode: true });
    assert.equal(grey.slice(1,3), grey.slice(3,5));
    assert.equal(grey.slice(3,5), grey.slice(5,7));
  }
  assert.notEqual(resolveBooleanTone('purple.deep', { darkMode: true }), resolveBooleanTone('purple.deep'));
});
