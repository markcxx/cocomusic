import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameThrottle } from './frame-throttle';

function countPaints(refreshHz: number, seconds: number, targetHz = 60) {
  const paint = createFrameThrottle(targetHz);
  let count = 0;
  for (let frame = 0; frame < refreshHz * seconds; frame += 1) {
    if (paint(frame * 1000 / refreshHz)) count += 1;
  }
  return count;
}

test('a 60 Hz display keeps its native cadence', () => {
  assert.equal(countPaints(60, 10), 600);
});

test('a 120 Hz display paints at about 60 Hz and does not lower 60 Hz display cadence', () => {
  assert.equal(countPaints(120, 10), 600);
  assert.equal(countPaints(60, 10), 600);
});

test('a paused roaming scene caps background draws at 2 Hz', () => {
  assert.equal(countPaints(60, 10, 2), 20);
  assert.equal(countPaints(120, 10, 2), 20);
});

test('a delayed callback skips missed slots without a burst of catch-up paints', () => {
  const paint = createFrameThrottle();
  assert.equal(paint(0), true);
  assert.equal(paint(16), false);
  assert.equal(paint(36), true);
  assert.equal(paint(37), false);
  assert.equal(paint(53), true);
});
