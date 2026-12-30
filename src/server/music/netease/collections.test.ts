import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('playlist pages consume missing ID slots and unavailable song bodies without repeating tracks', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'coco-playlist-pages-'));
  const previous = process.env.COCO_DATA_DIR;
  process.env.COCO_DATA_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.COCO_DATA_DIR; else process.env.COCO_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  const require = createRequire(import.meta.url);
  const { playlistDetail } = require('./collections') as typeof import('./collections');
  let songRequests = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (new URL(input).pathname.endsWith('/playlist/detail')) {
      return Response.json({ code: 200, playlist: {
        id: 123, name: 'Playlist', trackCount: 5,
        trackIds: [{ id: 1 }, {}, { id: 3 }, { id: 4 }, { id: 5 }],
        tracks: [{ id: 99, name: 'Preview must not replace an empty ID page' }],
      } });
    }
    assert.ok(new URL(input).pathname.endsWith('/song/detail'));
    songRequests++;
    // Song 3 is unavailable; the response can also arrive out of order.
    return Response.json({ code: 200, songs: [5, 4, 1].map(id => ({ id, name: `Song ${id}` })) });
  });

  const ids: string[] = [];
  let offset = 0;
  const offsets: number[] = [];
  for (let page = 0; page < 3; page++) {
    offsets.push(offset);
    const detail = await playlistDetail('123', offset, 2);
    ids.push(...detail.tracks.map(track => track.id));
    assert.equal(detail.nextOffset, [2, 4, 5][page]);
    assert.equal(detail.hasMore, page < 2);
    offset = detail.nextOffset!;
  }
  assert.deepEqual(offsets, [0, 2, 4]);
  assert.deepEqual(ids, ['1', '4', '5']);
  assert.equal(songRequests, 3);

  const missingId = await playlistDetail('123', 1, 1);
  assert.deepEqual(missingId.tracks, []);
  assert.equal(missingId.nextOffset, 2);
  assert.equal(missingId.hasMore, true);
  const exhausted = await playlistDetail('123', 5, 2);
  assert.deepEqual(exhausted.tracks, []);
  assert.equal(exhausted.nextOffset, 5);
  assert.equal(exhausted.hasMore, false);
  assert.equal(songRequests, 3);
});
