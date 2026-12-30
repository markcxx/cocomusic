import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advanceLazyCommentsVisit, shouldMountLazyComments, type LazyCommentsVisit } from './lazy-comments';

function update(state: LazyCommentsVisit | null, identity: string, page: 0 | 1, enabled = true) {
  return advanceLazyCommentsVisit(state, identity, page, enabled);
}

test('comments stay unloaded until the first comments visit and stay mounted for the same track', () => {
  let state = update(null, 'qq:1', 0);
  let requests = 0;
  const render = () => {
    const mounted = shouldMountLazyComments(state, 'qq:1', true);
    if (mounted && requests === 0) requests += 1;
    return mounted;
  };

  assert.equal(render(), false);
  state = update(state, 'qq:1', 1);
  assert.equal(render(), true);
  state = update(state, 'qq:1', 0);
  assert.equal(render(), true);
  state = update(state, 'qq:1', 1);
  assert.equal(render(), true);
  assert.equal(requests, 1);
});

test('a new track cannot load comments from the previous track page before visiting its lyrics', () => {
  let state = update(null, 'qq:1', 0);
  state = update(state, 'qq:1', 1);
  assert.equal(shouldMountLazyComments(state, 'qq:1', true), true);

  // Track changes while usePageSnap still reports the previous page.
  state = update(state, 'qq:2', 1);
  let requests = 0;
  if (shouldMountLazyComments(state, 'qq:2', true)) requests += 1;
  assert.equal(requests, 0);

  state = update(state, 'qq:2', 0);
  assert.equal(shouldMountLazyComments(state, 'qq:2', true), false);
  state = update(state, 'qq:2', 1);
  if (shouldMountLazyComments(state, 'qq:2', true)) requests += 1;
  assert.equal(requests, 1);
});

test('source changes and closing the lyrics drawer each start a fresh comments lifetime', () => {
  let state = update(null, 'qq:7', 0);
  state = update(state, 'qq:7', 1);
  assert.equal(shouldMountLazyComments(state, 'qq:7', true), true);

  state = update(state, 'netease:7', 1);
  assert.equal(shouldMountLazyComments(state, 'netease:7', true), false);
  state = update(state, 'netease:7', 0);
  state = update(state, 'netease:7', 1);
  assert.equal(shouldMountLazyComments(state, 'netease:7', true), true);

  state = update(state, 'netease:7', 0, false);
  assert.equal(shouldMountLazyComments(state, 'netease:7', false), false);
  state = update(state, 'netease:7', 0, true);
  assert.equal(shouldMountLazyComments(state, 'netease:7', true), false);
});
