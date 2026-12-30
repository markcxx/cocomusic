import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePositionSave } from './position-save-cadence';

test('position saving starts immediately and ignores ordinary frame-sized movement', () => {
  const initial = samplePositionSave(1000, 12, null);
  assert.equal(initial.save, true);
  const next = samplePositionSave(1250, 12.25, initial.next);
  assert.equal(next.save, false);
  assert.equal(next.next.savedAt, 1000);
});

test('position saving samples every two seconds and persists seek jumps immediately', () => {
  const initial = samplePositionSave(1000, 12, null);
  const beforeInterval = samplePositionSave(2750, 13.75, initial.next);
  assert.equal(beforeInterval.save, false);
  const interval = samplePositionSave(3000, 14, beforeInterval.next);
  assert.equal(interval.save, true);
  const seek = samplePositionSave(3250, 40, interval.next);
  assert.equal(seek.save, true);
  assert.equal(seek.next.lastSaved, 40);
});

test('does not save a zero playhead before a real position is available', () => {
  const zero = samplePositionSave(1000, 0, null);
  assert.equal(zero.save, false);
  const firstPosition = samplePositionSave(1250, 0.25, zero.next);
  assert.equal(firstPosition.save, false);
});

test('persists an explicit seek to zero after a non-zero playhead was saved', () => {
  const playing = samplePositionSave(1000, 120, null);
  const seekToStart = samplePositionSave(1250, 0, playing.next);
  assert.equal(seekToStart.save, true);
  assert.equal(seekToStart.next.lastSaved, 0);

  const pausedAtStart = samplePositionSave(1500, 0, seekToStart.next);
  assert.equal(pausedAtStart.save, false);
  assert.equal(pausedAtStart.next.lastSaved, 0);
});
