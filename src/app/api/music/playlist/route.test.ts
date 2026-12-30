import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { CollectionDetail } from '@/server/music/types';

test('reverse playlists follow upstream cursors through unavailable pages and return slice cursors', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'coco-playlist-route-'));
  const previous = process.env.COCO_DATA_DIR;
  process.env.COCO_DATA_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.COCO_DATA_DIR; else process.env.COCO_DATA_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  const require = createRequire(import.meta.url);
  const { NextRequest } = require('next/server') as typeof import('next/server');
  const { catalog, invalidate } = require('@/server/music') as typeof import('@/server/music');
  const { GET } = require('./route') as typeof import('./route');
  const offsets: number[] = [];
  t.after(() => invalidate('qq:playlist:123456:'));
  t.mock.method(catalog('qq'), 'playlistDetail', async (id: string, offset: number, limit: number): Promise<CollectionDetail> => {
    assert.equal(limit, 200);
    offsets.push(offset);
    const ids = offset === 0 ? ['1'] : offset === 2 ? [] : ['3', '4'];
    return {
      info: { kind: 'playlist', id, source: 'qq', name: 'Playlist', trackCount: 6 },
      tracks: ids.map(id => ({ id, source: 'qq', title: id, artist: 'Artist', artists: [] })),
      offset, nextOffset: offset + 2, hasMore: offset < 4,
    };
  });
  const page = async (offset: number) => {
    const response = await GET(new NextRequest(`http://localhost/api/music/playlist?source=qq&id=123456&reverse=1&limit=2&offset=${offset}`));
    assert.equal(response.status, 200);
    return response.json() as Promise<CollectionDetail>;
  };
  const first = await page(0);
  assert.deepEqual(first.tracks.map(track => track.id), ['4', '3']);
  assert.equal(first.nextOffset, 2);
  assert.equal(first.hasMore, true);
  const last = await page(first.nextOffset!);
  assert.deepEqual(last.tracks.map(track => track.id), ['1']);
  assert.equal(last.nextOffset, 3);
  assert.equal(last.hasMore, false);
  const exhausted = await page(9);
  assert.deepEqual(exhausted.tracks, []);
  assert.equal(exhausted.nextOffset, 9);
  assert.equal(exhausted.hasMore, false);
  assert.deepEqual(offsets, [0, 2, 4]);
});
