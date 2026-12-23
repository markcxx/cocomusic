import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKugouCatalog } from './catalog';
import { createKugouClient, type KugouClient } from './client';

const hash = 'b3a52a7a958bf0aed0ebfba2e9a818b7';
const song = (id: number) => ({ hash, album_id: 12, mixsongid: id, name: `Song ${id}` });

function client(request: KugouClient['kugouRequest'], own = false): KugouClient {
  return {
    ...createKugouClient('kugou-lite'),
    device: () => ({ dfid: '-', mid: 'device', uuid: '-', userid: own ? '202' : '0', token: own ? 'test-session' : '' }),
    kugouRequest: request,
  };
}

test('public playlist cursors count filtered raw files, including a fully unavailable final page', async () => {
  const files = [song(1), {}, song(3), {}, {}];
  const offsets: number[] = [];
  const catalog = createKugouCatalog(client((async options => {
    if (options.path === '/v3/get_list_info') return { data: [{ name: 'Public playlist', count: files.length }] };
    assert.equal(options.path, '/pubsongs/v2/get_other_list_file_nofilt');
    const params = options.params as { begin_idx: number; pagesize: number };
    offsets.push(params.begin_idx);
    return { data: { songs: files.slice(params.begin_idx, params.begin_idx + params.pagesize), count: files.length } };
  }) as KugouClient['kugouRequest']));

  const first = await catalog.playlistDetail('collection_3_990_7_0', 0, 3);
  assert.deepEqual(first.tracks.map(track => track.title), ['Song 1', 'Song 3']);
  assert.equal(first.nextOffset, 3);
  assert.equal(first.hasMore, true);
  const last = await catalog.playlistDetail('collection_3_990_7_0', first.nextOffset!, 3);
  assert.deepEqual(last.tracks, []);
  assert.equal(last.nextOffset, 5);
  assert.equal(last.hasMore, false);
  assert.deepEqual(offsets, [0, 3]);
});

test('authenticated playlist cursors keep page-number requests aligned after short and filtered pages', async () => {
  const pages: number[] = [];
  const files = [[song(1), {}], [song(4), {}, song(6)], [song(7)]];
  const catalog = createKugouCatalog(client((async options => {
    if (options.path === '/v3/get_list_info') return { data: [{ name: 'My playlist', count: 7, list_create_userid: 202, list_create_listid: 17 }] };
    assert.equal(options.path, '/v4/get_list_all_file_v3');
    const { page, pagesize } = options.data as { page: number; pagesize: number };
    assert.equal(pagesize, 3);
    pages.push(page);
    return { data: { count: 7, info: files[page - 1] } };
  }) as KugouClient['kugouRequest'], true));

  let offset = 0;
  const titles: string[] = [];
  for (let page = 0; page < 3; page++) {
    const detail = await catalog.playlistDetail('collection_3_202_17_0', offset, 3);
    titles.push(...detail.tracks.map(track => track.title));
    assert.equal(detail.offset, offset);
    assert.equal(detail.nextOffset, [3, 6, 7][page]);
    assert.equal(detail.hasMore, page < 2);
    offset = detail.nextOffset!;
  }
  assert.deepEqual(pages, [1, 2, 3]);
  assert.deepEqual(titles, ['Song 1', 'Song 4', 'Song 6', 'Song 7']);
  const unaligned = await catalog.playlistDetail('collection_3_202_17_0', 4, 3);
  assert.equal(unaligned.offset, 3);
  assert.equal(unaligned.nextOffset, 6);
});

test('chart cursors advance to the next page-number window after a short page', async () => {
  const pages: number[] = [];
  const catalog = createKugouCatalog(client((async options => {
    if (options.path === '/ocean/v6/rank/info') return { data: { rankname: 'Chart' } };
    assert.equal(options.path, '/openapi/kmr/v2/rank/audio');
    const { page, pagesize } = options.data as { page: number; pagesize: number };
    assert.equal(pagesize, 3);
    pages.push(page);
    return { data: { total: 5, songlist: page === 1 ? [song(1)] : [song(4), song(5)] } };
  }) as KugouClient['kugouRequest']));
  const first = await catalog.playlistDetail('1', 0, 3);
  assert.equal(first.nextOffset, 3);
  assert.equal(first.hasMore, true);
  const last = await catalog.playlistDetail('1', first.nextOffset!, 3);
  assert.equal(last.nextOffset, 5);
  assert.equal(last.hasMore, false);
  assert.deepEqual(pages, [1, 2]);
});
