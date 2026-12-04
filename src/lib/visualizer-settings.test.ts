import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsSamples, stripTemplate } from './settings';

test('the bottom strip comes from the look itself or from 经典唱片 pairing', () => {
  assert.equal(stripTemplate('lines', 'none'), 'lines');
  assert.equal(stripTemplate('glow', 'lines'), 'glow');
  assert.equal(stripTemplate('vinyl', 'none'), null);
  assert.equal(stripTemplate('vinyl', 'glow'), 'glow');
  assert.equal(stripTemplate('scale', 'glow'), null, 'pairing only applies to 经典唱片');
  assert.equal(stripTemplate('off', 'lines'), null);
});

test('audio is read only when something actually reacts to it', () => {
  assert.equal(needsSamples('off', 'lines'), false);
  assert.equal(needsSamples('vinyl', 'none'), false);
  assert.equal(needsSamples('vinyl', 'lines'), true);
  assert.equal(needsSamples('melody', 'none'), true);
});

test('空间漫游 reads audio for particle response without a bottom strip', () => {
  assert.equal(needsSamples('roaming', 'none'), true);
  assert.equal(needsSamples('roaming', 'glow'), true);
  assert.equal(stripTemplate('roaming', 'glow'), null);
});

test('沉浸封面 is a visual-only full-bleed cover mode without audio sampling or bottom strip', () => {
  assert.equal(needsSamples('backdrop', 'none'), false);
  assert.equal(needsSamples('backdrop', 'lines'), false);
  assert.equal(stripTemplate('backdrop', 'lines'), null);
});
