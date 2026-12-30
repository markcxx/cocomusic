import assert from 'node:assert/strict';
import test from 'node:test';
import { captureQueueAnchor, getQueueWindow, QUEUE_OVERSCAN_ROWS, QUEUE_ROW_PITCH, queueIndexAtPointer, QUEUE_VIRTUALIZE_AT, resolveQueueAnchor, shouldAutoCenterQueue } from './queue-window';

test('keeps short queues mounted and exposes the full logical spacer height', () => {
  const result = getQueueWindow(QUEUE_VIRTUALIZE_AT, 800, 260);
  assert.deepEqual(result, { start: 0, end: QUEUE_VIRTUALIZE_AT, totalHeight: QUEUE_VIRTUALIZE_AT * QUEUE_ROW_PITCH });
});

test('mounts only the visible range plus overscan for long queues', () => {
  const result = getQueueWindow(2000, 1000 * QUEUE_ROW_PITCH, 520);
  assert.equal(result.start, 1000 - QUEUE_OVERSCAN_ROWS);
  assert.equal(result.end, 1000 + 10 + QUEUE_OVERSCAN_ROWS);
  assert.ok(result.end - result.start < 40);
  assert.equal(result.totalHeight, 2000 * QUEUE_ROW_PITCH);
});

test('clamps overscan and scroll positions at list edges', () => {
  assert.deepEqual(getQueueWindow(100, -100, 0), { start: 0, end: QUEUE_OVERSCAN_ROWS + 1, totalHeight: 100 * QUEUE_ROW_PITCH });
  const last = getQueueWindow(100, 100_000, QUEUE_ROW_PITCH);
  assert.equal(last.start, 100 - QUEUE_OVERSCAN_ROWS - 1);
  assert.equal(last.end, 100);
});

test('maps drag positions to full-queue indices, not mounted-subset indices', () => {
  assert.equal(queueIndexAtPointer(500, 100, 2_000, 2000), 44);
  assert.equal(queueIndexAtPointer(-100, 100, 0, 2000), 0);
  assert.equal(queueIndexAtPointer(1_000_000, 100, 0, 2000), 1999);
  assert.equal(queueIndexAtPointer(100, 100, 0, 0), 0);
});

test('maps pointer coordinates through CSS zoom before applying the unscaled scroll offset', () => {
  const contentY = 20 * QUEUE_ROW_PITCH + QUEUE_ROW_PITCH / 2;
  const scrollTop = 540;
  for (const scale of [0.8, 1.3]) {
    const contentTop = 120;
    const clientY = contentTop + (contentY - scrollTop) * scale;
    assert.equal(queueIndexAtPointer(clientY, contentTop, scrollTop, 2000, QUEUE_ROW_PITCH, scale), 20);
  }
  assert.equal(queueIndexAtPointer(300, 120, 0, 2000, QUEUE_ROW_PITCH, 0), 3);
});

test('auto-centers only on open, track changes, or empty-to-nonempty transitions', () => {
  const open = { open: true, trackId: 'current', hasQueue: true };
  assert.equal(shouldAutoCenterQueue({ ...open, open: false }, open), true);
  assert.equal(shouldAutoCenterQueue(open, { ...open, trackId: 'next' }), true);
  assert.equal(shouldAutoCenterQueue({ ...open, hasQueue: false }, open), true);
  assert.equal(shouldAutoCenterQueue(open, { ...open, hasQueue: false }), false);
  assert.equal(shouldAutoCenterQueue(open, open), false);
});

test('preserves the first visible queue row across deletion and selects the next surviving neighbour', () => {
  const ids = Array.from({ length: 2000 }, (_, index) => `track-${index}`);
  const anchor = captureQueueAnchor(ids, 1000 * QUEUE_ROW_PITCH + 7);
  assert.deepEqual(anchor, { id: 'track-1000', offset: 7 });
  const afterMiddleDelete = ids.filter(id => id !== 'track-1000');
  assert.equal(resolveQueueAnchor(ids, afterMiddleDelete, anchor!.id), 'track-1001');
  assert.equal(resolveQueueAnchor(ids, ids.filter(id => id !== ids[0]), ids[0]), ids[1]);
  assert.equal(resolveQueueAnchor(ids, ids.slice(0, -1), ids.at(-1)!), ids.at(-2));
  assert.equal(resolveQueueAnchor(ids, ids, 'track-1000'), 'track-1000');
});
