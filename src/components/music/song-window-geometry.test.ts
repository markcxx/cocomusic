import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  anchorForUpdate, firstVisibleIndex, isAppendOnly, revealIndexForRequest, rowHeightFromRect, scrollScale,
  scrollTopForRow, stickyInset, survivingAnchorIndex, type SongScrollSnapshot,
} from './song-window-geometry';

test('row height and reveal offsets use actual compact/normal sizes under CSS zoom', () => {
  for (const rowHeight of [48, 58]) {
    for (const zoom of [0.8, 1, 1.25, 1.3]) {
      const height = rowHeightFromRect(300 * rowHeight * zoom, 300);
      const scale = scrollScale(600 * zoom, 600);
      assert.ok(Math.abs(height - rowHeight * zoom) < 1e-9);
      const top = scrollTopForRow({
        rootTop: 100, rootScrollTop: 800, maxScrollTop: 20000,
        rowsTop: 100 + (400 - 800) * zoom,
        index: 20, rowHeight: height, inset: 60 * zoom,
        offset: (600 * zoom - 60 * zoom - height) / 2,
        scale,
      });
      const expected = 400 + 20 * rowHeight - 60 - (600 - 60 - rowHeight) / 2;
      assert.ok(Math.abs(top - expected) < 1e-9, 'viewport pixels must be converted once to scroll units');
    }
  }
});

test('reveal clamps the first and last rows to the actual scroll range', () => {
  const base = { rootTop: 150, rootScrollTop: 0, maxScrollTop: 1200, rowsTop: 250, rowHeight: 58, inset: 60, offset: 240 };
  assert.equal(scrollTopForRow({ ...base, index: 0 }), 0);
  assert.equal(scrollTopForRow({ ...base, index: 100 }), 1200);
  assert.equal(scrollTopForRow({ ...base, maxScrollTop: -10, index: 1 }), 0);
  assert.equal(scrollTopForRow({ ...base, rootScrollTop: 300, rowHeight: 0, index: 1 }), 300);
  assert.equal(rowHeightFromRect(0, 300), 0);
  assert.equal(rowHeightFromRect(200, 0), 0);
  assert.equal(scrollScale(0, 0), 1);
});

test('only an overlapping sticky toolbar reduces the usable viewport', () => {
  assert.equal(stickyInset(100, 700, 100, 160), 60);
  assert.equal(stickyInset(100, 700, 80, 120), 20);
  assert.equal(stickyInset(100, 700, 220, 280), 0);
  assert.equal(stickyInset(100, 700, 20, 90), 0);
  assert.equal(stickyInset(100, 140, 100, 180), 40);
  assert.equal(stickyInset(100, 700, Number.NaN, 180), 0);
});

test('a reveal waits for its complete target id and each token is consumed once', () => {
  const request = { trackId: 'qq:1', request: 2 };
  assert.equal(revealIndexForRequest(['netease:1'], request, 1), null);
  assert.equal(revealIndexForRequest(['netease:1', 'qq:1'], request, 1), 1);
  assert.equal(revealIndexForRequest(['netease:1', 'qq:1'], request, 2), null);
  assert.equal(revealIndexForRequest(['netease:1', 'qq:1', 'qq:2'], request, 2), null);
  assert.equal(revealIndexForRequest(['netease:1', 'qq:1'], { ...request, request: 3 }, 2), 1);
  assert.equal(revealIndexForRequest(['qq:1'], undefined, 2), null);
});

test('the first visible anchor includes partially hidden rows below the sticky bar', () => {
  assert.equal(firstVisibleIndex(100, -400, 72.5, 75), 7);
  assert.equal(firstVisibleIndex(100, 300, 58, 60), 0);
  assert.equal(firstVisibleIndex(100, 100, 48, 60), 1);
  assert.equal(firstVisibleIndex(100, -500, 0, 60), 0);
});

test('refresh anchors preserve complete platform identities and partial-row offsets', () => {
  const previous: SongScrollSnapshot = {
    key: 'playlist:netease:1', ids: ['netease:1', 'qq:1', 'netease:2', 'qq:2'],
    anchor: { trackId: 'netease:2', index: 2, offset: -11 },
  };
  const next = ['qq:1', 'netease:2', 'qq:2'];
  assert.deepEqual(anchorForUpdate(previous, next, previous.key), { index: 1, offset: -11 });
  const top = scrollTopForRow({
    rootTop: 100, rootScrollTop: 6200, maxScrollTop: 10000,
    rowsTop: -7150, index: 99, rowHeight: 72.5, inset: 75, offset: -13.75, scale: 1.25,
  });
  assert.equal(top, 6093);
});

test('a deleted anchor falls back to the closest surviving neighbor, preferring the next row', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const anchor = { trackId: 'c', index: 2, offset: -7 };
  assert.equal(survivingAnchorIndex(anchor, ids, ['a', 'b', 'd', 'e']), 2);
  assert.equal(survivingAnchorIndex(anchor, ids, ['a', 'b', 'e']), 1);
  assert.equal(survivingAnchorIndex(anchor, ids, ['a', 'e']), 1);
  assert.equal(survivingAnchorIndex(anchor, ids, ['a']), 0);
  assert.equal(survivingAnchorIndex(anchor, ids, ['unrelated']), null);
  assert.equal(survivingAnchorIndex(anchor, ids, []), null);
});

test('append, metadata updates, new tables and changed sort/filter scopes never restore an old anchor', () => {
  const previous: SongScrollSnapshot = { key: 'playlist:1:asc:', ids: ['a', 'b'], anchor: { trackId: 'b', index: 1, offset: -5 } };
  assert.equal(isAppendOnly(previous.ids, ['a', 'b', 'c']), true);
  assert.equal(anchorForUpdate(previous, ['a', 'b', 'c'], previous.key), null);
  assert.equal(anchorForUpdate(previous, ['a', 'b'], previous.key), null);
  assert.equal(anchorForUpdate(previous, ['b', 'a'], 'playlist:1:desc:'), null);
  assert.equal(anchorForUpdate(previous, ['b'], 'playlist:1:asc:filter'), null);
  assert.equal(anchorForUpdate(previous, ['b']), null);
  assert.equal(anchorForUpdate(null, ['b'], previous.key), null);
});
