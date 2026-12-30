import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { catalogApi, type CatalogTrack, type CollectionDetail } from './catalog-client';
import { fetchCollectionTracks } from './collection-tracks';
import { toTrack } from './to-track';

const ref = { kind: 'playlist' as const, id: '123456', source: 'qq' as const, reverse: true };
const song = (id: number): CatalogTrack => ({ id: String(id), source: 'qq', title: `Song ${id}`, artist: 'Artist' });
const page = (offset: number, ids: number[], hasMore = false, nextOffset?: number): CollectionDetail => ({
  info: { kind: 'playlist', id: ref.id, source: 'qq', name: 'Playlist', trackCount: 200 },
  tracks: ids.map(song), offset, hasMore, ...(nextOffset === undefined ? {} : { nextOffset }),
});
const mockPlaylist = (t: TestContext, load: typeof catalogApi.playlist) => t.mock.method(catalogApi, 'playlist', load);

test('continuing 50 loaded songs keeps the next request at offset 50 with batch 50', async t => {
  const have = Array.from({ length: 50 }, (_, index) => toTrack(song(index)));
  const request = mockPlaylist(t, async (id, offset, limit, signal, source, reverse) => {
    assert.equal(id, ref.id);
    assert.equal(offset, 50);
    assert.equal(limit, 50);
    assert.equal(signal, undefined);
    assert.equal(source, 'qq');
    assert.equal(reverse, true);
    return page(offset!, [50, 51]);
  });
  const tracks = await fetchCollectionTracks(ref, have);
  assert.deepEqual(tracks.map(track => track.id), Array.from({ length: 52 }, (_, index) => `qq:${index}`));
  assert.equal(request.mock.callCount(), 1);
  assert.equal(have.length, 50);
});

test('explicit upstream cursors continue across filtered empty pages', async t => {
  const offsets: number[] = [];
  mockPlaylist(t, async (_id, offset, limit) => {
    assert.equal(limit, 50);
    offsets.push(offset!);
    if (offset === 50) return page(offset, [], true, 100);
    if (offset === 100) return page(offset, [], true, 150);
    assert.equal(offset, 150);
    return page(offset, [3], false, 200);
  });
  const tracks = await fetchCollectionTracks(ref, [toTrack(song(1)), toTrack(song(2))], 10, 50);
  assert.deepEqual(offsets, [50, 100, 150]);
  assert.deepEqual(tracks.map(track => track.id), ['qq:1', 'qq:2', 'qq:3']);
});

test('overlapping pages deduplicate Track.id and the cap counts unique songs', async t => {
  const offsets: number[] = [];
  mockPlaylist(t, async (_id, offset, limit) => {
    assert.equal(limit, 50);
    offsets.push(offset!);
    return offset === 2 ? page(offset, [1, 2, 2, 3], true) : page(offset!, [3, 4, 5], true);
  });
  const have = [toTrack(song(1)), toTrack(song(1))];
  const tracks = await fetchCollectionTracks(ref, have, 4);
  assert.deepEqual(offsets, [2, 6]);
  assert.deepEqual(tracks.map(track => track.id), ['qq:1', 'qq:2', 'qq:3', 'qq:4']);
  assert.equal(tracks[0], have[0]);
});

test('a cursor that does not advance stops after retaining the received songs', async t => {
  const request = mockPlaylist(t, async (_id, offset) => page(offset!, [2], true, offset));
  const tracks = await fetchCollectionTracks(ref, [toTrack(song(1))], 10, 50);
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(tracks.map(track => track.id), ['qq:1', 'qq:2']);
});

test('a repeated nonempty page stops even if the upstream cursor keeps advancing', async t => {
  const offsets: number[] = [];
  mockPlaylist(t, async (_id, offset) => {
    offsets.push(offset!);
    return page(offset!, [1, 2], true, offset! + 50);
  });
  assert.deepEqual((await fetchCollectionTracks(ref)).map(track => track.id), ['qq:1', 'qq:2']);
  assert.deepEqual(offsets, [0, 50]);
});

test('network failures return gathered songs and still reject when none were gathered', async t => {
  const failure = new Error('Network unavailable');
  const request = mockPlaylist(t, async () => { throw failure; });
  await assert.rejects(fetchCollectionTracks(ref), error => error === failure);
  const have = [toTrack(song(1))];
  assert.deepEqual(await fetchCollectionTracks(ref, have), have);
  let calls = 0;
  request.mock.mockImplementation(async (_id, offset) => {
    if (calls++) throw failure;
    return page(offset!, [2], true, 50);
  });
  assert.deepEqual((await fetchCollectionTracks(ref)).map(track => track.id), ['qq:2']);
  assert.equal(calls, 2);
});
