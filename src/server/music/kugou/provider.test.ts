import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { KugouClient } from './client';

const directory = mkdtempSync(path.join(os.tmpdir(), 'coco-kugou-'));
process.env.COCO_DATA_DIR = directory;
// Provider protocol tests start with an already registered installation.
// Registration lifecycle and encryption are covered separately in device tests.
writeFileSync(path.join(directory, 'kugou-device.json'), JSON.stringify({ guid: 'test-guid', mid: 'saved-device', dfid: 'test-dfid', registeredAt: 1 }));
after(() => rmSync(directory, { recursive: true, force: true }));
const require = createRequire(import.meta.url);
const { session } = require('../session') as typeof import('../session');
const { createKugouClient } = require('./client') as typeof import('./client');
const { createKugouMappers } = require('./mappers') as typeof import('./mappers');
const { createKugouProvider } = require('./provider') as typeof import('./provider');
const { createKugouAccount } = require('./account') as typeof import('./account');
const { createKugouPlayback } = require('./playback') as typeof import('./playback');
const { createKugouCatalog } = require('./catalog') as typeof import('./catalog');
const hash = 'b3a52a7a958bf0aed0ebfba2e9a818b7';
const key = `${hash}.966846.32100650`;

test('normal and concept requests keep signatures, tokens and identities isolated under concurrency', async t => {
  t.after(() => { session.clear('kugou'); session.clear('kugou-lite'); });
  session.set('kugou', { userid: '101', token: 'normal-token', dfid: 'normal-device' });
  session.set('kugou-lite', { userid: '202', token: 'lite-token', dfid: 'lite-device' });
  const normal = createKugouClient('kugou');
  const lite = createKugouClient('kugou-lite');
  const seen: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => { seen.push(new URL(input)); await new Promise(resolve => setImmediate(resolve)); return Response.json({ status: 1, data: {} }); });
  await Promise.all([normal.kugouRequest({ path: '/test' }), lite.kugouRequest({ path: '/test' }), normal.kugouRequest({ path: '/test' })]);
  assert.deepEqual(seen.map(x => [x.searchParams.get('appid'), x.searchParams.get('userid'), x.searchParams.get('token')]).sort(), [['1005', '101', 'normal-token'], ['3116', '202', 'lite-token'], ['1005', '101', 'normal-token']].sort());
  for (const url of seen) {
    const params = Object.fromEntries(url.searchParams);
    const signature = params.signature; delete params.signature;
    const client = params.appid === '3116' ? lite : normal;
    assert.equal(signature, client.androidSign(params));
  }
  assert.notEqual(normal.songKey(hash, 'device', '1'), lite.songKey(hash, 'device', '1'));
  assert.notEqual(normal.paramsKey(1234), lite.paramsKey(1234));
  assert.notEqual(normal.androidSign({ a: 1 }), lite.androidSign({ a: 1 }));
  await createKugouProvider('kugou-lite').account!.logout();
  assert.equal(session.get('kugou')!.cookie.token, 'normal-token');
  assert.equal(session.get('kugou-lite'), undefined);
  session.clear('kugou');
});

test('concept catalog maps every entity and nested song to its own source', () => {
  const map = createKugouMappers('kugou-lite');
  assert.equal(map.mapSearchSong({ FileHash: hash, AlbumID: 1, MixSongID: 2, SongName: '歌曲' }).source, 'kugou-lite');
  assert.equal(map.mapRichSong({ hash, songname: '歌曲' }).source, 'kugou-lite');
  assert.equal(map.mapListSong({ hash, name: '歌曲' }).source, 'kugou-lite');
  assert.equal(map.mapAlbum({ albumid: 1 }).source, 'kugou-lite');
  assert.equal(map.mapArtist({ singerid: 1 }).source, 'kugou-lite');
  assert.equal(map.mapPlaylist({ global_collection_id: 'collection_1_2' }).source, 'kugou-lite');
});

test('concept playback uses its parameters; downloads use separate rights and retain preview markers', async t => {
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input); requests.push(url);
    return Response.json({ status: 1, url: ['https://media.test/song.ogg'], hash_offset: url.searchParams.get('IsFreePart') === '1' ? { file_type: 0, start_ms: 30000, end_ms: 90000 } : {} });
  });
  const playback = createKugouPlayback(createKugouClient('kugou-lite'));
  await playback.songSource(key, 'standard');
  await playback.downloadSource(key, 'standard');
  assert.equal(requests[0].searchParams.get('pid'), '411');
  assert.equal(requests[0].searchParams.get('page_id'), '967177915');
  assert.equal(requests[0].searchParams.get('need_ogg'), '1');
  assert.equal(requests[0].searchParams.get('behavior'), 'play');
  assert.equal(requests[1].searchParams.get('behavior'), 'download');
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const trial = new URL(input).searchParams.get('IsFreePart') === '1';
    return Response.json(trial ? { status: 1, url: ['https://media.test/clip.mp3'], hash_offset: { file_type: 0, start_ms: 30000, end_ms: 90000 } } : { status: 1, url: [], fail_process: [1] });
  });
  assert.deepEqual((await playback.songSource(key, 'standard')).trial, { start: 30, end: 90 });
});

test('a clip-only tracker URL without offsets still counts as a preview', async t => {
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const preview = new URL(input).searchParams.get('IsFreePart') === '1';
    return Response.json(preview ? { status: 1, url: ['https://media.test/clip'], timeLength: 30 } : { status: 1, url: [], fail_process: [1] });
  });
  const playback = createKugouPlayback(createKugouClient('kugou'));
  assert.deepEqual((await playback.songSource(key, 'standard')).trial, { start: 0, end: 30 });
});

test('tracker service failures are distinct from a confirmed unavailable stream', async t => {
  const { PlaybackUnavailableError } = require('../errors') as typeof import('../errors');
  const playback = createKugouPlayback(createKugouClient('kugou'));
  for (const [body, unavailable] of [[{ status: 0, errcode: 999 }, false], [{ status: 1, url: [], fail_process: [1] }, true]] as const) {
    t.mock.method(globalThis, 'fetch', async () => Response.json(body));
    await assert.rejects(playback.songSource(key, 'standard'), (error: unknown) => (error instanceof PlaybackUnavailableError) === unavailable);
  }
});

test('logged-in concept playback obtains user and song authorization before resolving the stream', async t => {
  session.set('kugou-lite', { userid: '202', token: 'lite-token' });
  t.after(() => session.clear('kugou-lite'));
  const seen: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input); seen.push(url);
    if (url.pathname === '/v2/get_res_privilege/lite') return Response.json({ status: 1, data: [{ album_id: 966846, album_audio_id: 32100650, relate_goods: [{ quality: 'flac', status: 1, hash }] }] });
    if (url.pathname === '/v1/user_verify') return Response.json({ status: 1, data: { auth: 'user-auth' } });
    if (url.pathname === '/v1/authorization') { assert.equal(url.searchParams.get('authorization'), 'user-auth'); return Response.json({ status: 1, data: { auth: 'song-auth', open_time: 123 } }); }
    assert.equal(new Headers(init?.headers).get('x-router'), null, 'Authorized tracker must use gateway routing, not the legacy CDN router');
    assert.equal(url.searchParams.has('IsFreePart'), false);
    assert.equal(url.searchParams.has('kcard'), false);
    assert.equal(url.searchParams.get('uuid'), '-');
    return Response.json({ status: 1, url: ['https://media.test/song.flac'] });
  });
  await createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'lossless');
  assert.deepEqual(seen.map(x => x.pathname), ['/v2/get_res_privilege/lite', '/v1/user_verify', '/v1/authorization', '/tracker/v5/url']);
  assert.equal(seen[3].searchParams.get('auth'), 'song-auth');
  assert.equal(seen[3].searchParams.get('open_time'), '123');
  session.clear('kugou-lite');
});

test('concept QR confirms into only the concept session and logout leaves normal login intact', async t => {
  session.set('kugou', { userid: '101', token: 'normal' });
  session.set('kugou-lite', { userid: '303', token: 'previous-login', KUGOU_API_MID: 'previous-mid', dfid: 'previous-dfid' });
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/v2/qrcode' || url.pathname === '/v2/get_userinfo_qrcode') {
      assert.equal(url.searchParams.has('token'), false);
      assert.equal(url.searchParams.get('mid'), 'saved-device');
    }
    if (url.pathname === '/v2/qrcode') { assert.ok(url.searchParams.get('qrcode_txt')!.includes('appid=3116')); return Response.json({ status: 1, data: { qrcode: 'test-qr' } }); }
    if (url.pathname === '/v2/get_userinfo_qrcode') { assert.equal(url.searchParams.get('appid'), '3116'); return Response.json({ status: 1, data: { status: 4, userid: 202, token: 'concept', t1: 'session-t1', expires: 3600 } }); }
    const body = JSON.parse(String(init.body));
    assert.equal(body.p.length, 256);
    return Response.json({ status: 1, data: { nickname: '概念用户' } });
  });
  const account = createKugouProvider('kugou-lite').account!;
  assert.ok((await account.qrCreate()).url.includes('appid=3116'));
  assert.equal((await account.qrCheck('test-qr')).status, 'success');
  assert.equal((await account.profile())!.source, 'kugou-lite');
  assert.equal(session.get('kugou-lite')!.cookie.token, 'concept');
  assert.equal(session.get('kugou-lite')!.cookie.t1, 'session-t1');
  assert.equal(session.get('kugou-lite')!.cookie.expires, '3600');
  assert.equal(session.get('kugou-lite')!.cookie.KUGOU_API_MID, 'saved-device');
  assert.equal(session.get('kugou-lite')!.cookie.dfid, 'test-dfid');
  assert.equal(session.get('kugou')!.cookie.token, 'normal');
  await account.logout(); session.clear('kugou');
});

test('concept account supports likes, list edits, subscription and encrypted rename without using normal login', async () => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  const seen: Array<{ path: string; data: unknown }> = [];
  const lists = [{ listid: 2, name: '我喜欢', is_def: 2, global_collection_id: 'collection_2_2', list_create_userid: 202 }, { listid: 3, name: '测试', global_collection_id: 'collection_3_3', list_create_userid: 202 }];
  const base = createKugouClient('kugou-lite');
  const client: KugouClient = { ...base, kugouRequest: (async (options: Parameters<KugouClient['kugouRequest']>[0]) => {
    seen.push({ path: options.path, data: options.data });
    if (options.path === '/v7/get_all_list') return { status: 1, data: { info: lists, total_ver: 2 } };
    if (options.path === '/v4/get_list_all_file_v3') return { status: 1, data: { info: [{ hash, album_id: 966846, mixsongid: 32100650, fileid: 9 }], count: 1 } };
    if (options.path === '/v3/get_list_info') return { status: 1, data: [{ name: '收藏', list_create_userid: 999, list_create_listid: 4, global_collection_id: 'collection_9_4' }] };
    if (options.path === '/v1/modify_list') { assert.ok(Buffer.isBuffer(options.data)); return Buffer.from('{"status":1}'); }
    if (options.path === '/v2/delete_list') return Buffer.from('corrupt-response');
    if (options.path.includes('/add_list') && (options.data as { type: number }).type === 0) { lists.push({ listid: 5, name: '新歌单', global_collection_id: 'collection_5_5', list_create_userid: 202 }); return { status: 1, data: { listid: 5 } }; }
    return { status: 1 };
  }) as KugouClient['kugouRequest'] };
  const account = createKugouAccount(client).kugouAccount;
  assert.equal((await account.userPlaylists())[0].source, 'kugou-lite');
  assert.deepEqual(await account.likedIds(), [key]);
  await account.likeSong(key, true, '晴天'); await account.likeSong(key, false);
  await account.editPlaylistTracks('collection_3_3', [key], 'add');
  await account.editPlaylistTracks('collection_3_3', [key], 'del');
  await account.subscribePlaylist('collection_9_4', true);
  assert.equal((await account.createPlaylist('新歌单', 'private')).source, 'kugou-lite');
  await account.renamePlaylist('collection_3_3', '改名');
  await assert.rejects(account.deletePlaylist('collection_3_3'), /无法解密/);
  assert.ok(seen.some(x => x.path === '/cloudlist.service/v6/add_song'));
  assert.ok(seen.some(x => x.path === '/v4/delete_songs'));
  const payload = seen.find(x => x.path === '/cloudlist.service/v6/add_song')!.data as { userid: number; token: string; data: Array<{ name: string }> };
  assert.equal(payload.userid, 202); assert.equal(payload.token, 'concept');
  assert.equal(payload.data[0].name, '晴天');
  session.clear('kugou-lite');
});

test('membership routes reject other platforms and anonymous claims; activity dates use China time', async () => {
  const { GET, POST } = require('../../../app/api/account/membership/route') as typeof import('../../../app/api/account/membership/route');
  assert.equal((await GET(new Request('http://localhost/api/account/membership?source=kugou'))).status, 400);
  assert.equal((await POST(new Request('http://localhost/api/account/membership?source=kugou-lite'))).status, 401);
  const { conceptToday } = require('./membership') as typeof import('./membership');
  assert.equal(conceptToday(new Date('2026-11-04T16:01:00Z')), '2026-11-05');
});

test('stream signatures are independently reproducible from the concept protocol', () => {
  const value = createKugouClient('kugou-lite').songKey(hash, 'device', '202');
  assert.equal(value, createHash('md5').update(`${hash}185672dd44712f60bb1736df5a377e823116device202`).digest('hex'));
});

test('silent quality fallback and previews returned to a full-stream request are never called lossless/full', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 1, url: ['https://media.test/clip.mp3'], bitRate: 128000, extName: 'mp3', hash_offset: { file_type: 0, start_ms: 12500, end_ms: 72500 } }));
  const source = await createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'lossless');
  assert.equal(source.level, 'standard');
  assert.deepEqual(source.trial, { start: 12.5, end: 72.5 });
});

test('intro-anchored hash_offset preview windows are not reported as chorus highlights', async t => {
  const { mapKugouStream } = require('./playback') as typeof import('./playback');
  const introClip = mapKugouStream(key, { timeLength: 240, hash_offset: { file_type: 1, start_ms: 0, end_ms: 60000 } }, 'https://media.test/full.ogg');
  assert.equal(introClip.chorus, undefined);
  assert.equal(introClip.trial, undefined);

  const midChorus = mapKugouStream(key, { timeLength: 240, hash_offset: { file_type: 1, start_ms: 48000, end_ms: 108000 } }, 'https://media.test/full.ogg');
  assert.deepEqual(midChorus.chorus, { start: 48, end: 108 });

  const introTrial = mapKugouStream(key, { timeLength: 60, hash_offset: { file_type: 0, start_ms: 0, end_ms: 60000 } }, 'https://media.test/clip.mp3');
  assert.deepEqual(introTrial.trial, { start: 0, end: 60 });
  assert.equal(introTrial.chorus, undefined);

  session.set('kugou-lite', { userid: '202', token: 'lite-token' });
  t.after(() => session.clear('kugou-lite'));
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/v2/get_res_privilege/lite') {
      return Response.json({
        status: 1,
        data: [{
          album_id: 966846,
          album_audio_id: 32100650,
          info: { duration: 240000 },
          trans_param: { hash_offset: { start_ms: 0, end_ms: 60000 } },
          relate_goods: [{ quality: 'flac', status: 1, hash }],
        }],
      });
    }
    if (url.pathname === '/v1/user_verify') return Response.json({ status: 1, data: { auth: 'user-auth' } });
    if (url.pathname === '/v1/authorization') return Response.json({ status: 1, data: { auth: 'song-auth', open_time: 123 } });
    return Response.json({ status: 1, url: ['https://media.test/song.flac'], timeLength: 240 });
  });
  const resolved = await createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'lossless');
  assert.equal(resolved.chorus, undefined);
});

test('concept-only memberships are recognised without a general VIP badge or a daily claim', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T08:00:00+08:00') });
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const { conceptMembership } = require('./membership') as typeof import('./membership');
  const { GET } = require('../../../app/api/account/playback-entitlement/route') as typeof import('../../../app/api/account/playback-entitlement/route');
  const active = async () => (await GET(new Request('http://localhost/api/account/playback-entitlement?source=kugou-lite'))).json();
  const vip = { busi_type: 'concept', product_type: 'qvip', is_vip: 1, is_paid_vip: 0, vip_end_time: '2099-01-01 12:00:00' };
  const products = [
    { ...vip, is_vip: 0 }, { ...vip, busi_type: 'other' }, { ...vip, vip_end_time: '2001-01-01' },
    { ...vip, vip_end_time: '2026-12-29 07:59:59' },
  ];
  t.mock.method(globalThis, 'fetch', async (input: string) => Response.json({
    status: 1, data: input.includes('get_union_vip') ? { vip_type: 0, is_vip: 0, busi_vip: products } : [],
  }));
  assert.deepEqual(await active(), { active: false });
  products.push({ ...vip, vip_end_time: '2026-12-29' });
  assert.deepEqual(await active(), { active: true }, 'a date-only end day is inclusive in China');
  products.push(vip, { ...vip, product_type: 'dvip', vip_end_time: '2098-10-01' });
  const membership = await conceptMembership();
  assert.equal(membership.expiresAt, vip.vip_end_time);
  assert.equal(membership.claimedDay, undefined);
  assert.deepEqual(await active(), { active: true });
  products.push({ ...vip, product_type: 'tvip' }, { ...vip, product_type: 'svip', is_vip: 0 });
  assert.equal((await conceptMembership()).tier, '畅听会员');
  products.push({ ...vip, product_type: 'svip' });
  assert.equal((await conceptMembership()).tier, '概念会员');
});

test('signed-in concept downloads use download grants and the exact file identity for Hi-Res', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const playback = createKugouPlayback(createKugouClient('kugou-lite'));
  const highHash = 'a'.repeat(32);
  let actualHash = highHash.toUpperCase();
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname === '/v2/get_res_privilege/lite') {
      const { behavior } = JSON.parse(String(init?.body));
      assert.equal(behavior, 'download');
      return Response.json({ status: 1, data: [{ album_id: 77, album_audio_id: 88, relate_goods: [
        { quality: 'high', status: 1, hash: highHash }, { quality: 'flac', status: 1, hash },
      ] }] });
    }
    assert.equal(url.pathname, '/v5/url');
    assert.equal(url.searchParams.get('behavior'), 'download');
    assert.equal(url.searchParams.get('hash'), highHash);
    assert.equal(url.searchParams.get('album_audio_id'), '88');
    return Response.json({ status: 1, url: ['https://media.test/song.flac'], extName: 'flac', q: 0, hash: actualHash });
  });
  assert.equal((await playback.downloadSource(key, 'hires')).level, 'hires');
  actualHash = hash;
  assert.equal((await playback.downloadSource(key, 'hires')).level, 'lossless');
  assert.equal(requests.length, 4, 'new jobs must recheck privileges');
});

test('a Concept account switch during the resource lookup cannot reuse the previous download grant', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const playback = createKugouPlayback(createKugouClient('kugou-lite'));
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    paths.push(new URL(input).pathname);
    session.set('kugou-lite', { userid: '303', token: 'changed' });
    return Response.json({ status: 1, data: [{ relate_goods: [{ quality: '128', status: 1, hash }] }] });
  });
  await assert.rejects(playback.downloadSource(key, 'standard'), /账号已切换/);
  assert.deepEqual(paths, ['/v2/get_res_privilege/lite']);
});

test('denied concept downloads expose only the download preview even when full playback is available', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const { inspectDownloadQualities } = require('../../local/download-quality') as typeof import('../../local/download-quality');
  const provider = createKugouProvider('kugou-lite');
  let lookups = 0;
  let previews = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/v1/get_union_vip') return Response.json({ status: 1, data: { is_vip: 0 } });
    if (url.pathname === '/v2/get_res_privilege/lite') {
      lookups++;
      assert.equal(JSON.parse(String(init?.body)).behavior, 'download');
      const relate_goods = ['128', '320', 'flac', 'high'].map(quality => ({ quality, hash, status: 0, privilege: 10 }));
      return Response.json({ status: 1, data: [{ status: 0, relate_goods }] });
    }
    assert.equal(url.pathname, '/v5/url');
    assert.equal(url.searchParams.get('behavior'), 'download');
    assert.equal(url.searchParams.get('IsFreePart'), '1');
    previews++;
    return Response.json({ status: 1, url: ['https://media.test/clip.mp3'], bitRate: 128000, timeLength: 269,
      hash_offset: { file_type: 0, start_ms: 0, end_ms: 60000, start_byte: 0, end_byte: 960139 } });
  });
  const { options } = await inspectDownloadQualities(provider, key);
  assert.equal(lookups, 1);
  assert.equal(previews, 1);
  assert.deepEqual(options.filter(o => o.available).map(o => [o.quality, o.trial]), [['standard', true]]);
  assert.equal(options[0].trialSeconds, 60);
  assert.equal((await provider.downloadSource!(key, 'standard')).trialBytes, 960140);
  assert.equal(JSON.stringify(options).includes('https:'), false);
});

test('Concept listening is a separate full-length, fixed-quality choice with a fresh account check', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const { inspectDownloadQualities, resolveListening } = require('../../local/download-quality') as typeof import('../../local/download-quality');
  const provider = createKugouProvider('kugou-lite');
  let active = 1;
  let mode = 'full';
  let grants = 0;
  const playHash = 'a'.repeat(32);
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/v1/get_union_vip') return Response.json({ status: 1, data: {
      busi_vip: [{ busi_type: 'concept', product_type: 'tvip', is_vip: active, is_paid_vip: 0 }],
    } });
    if (url.pathname === '/v2/get_res_privilege/lite') {
      const { behavior } = JSON.parse(String(init?.body));
      assert.ok(['play', 'download'].includes(behavior));
      return Response.json({ status: 1, data: [{
        status: 0, info: { duration: 255503 }, trans_param: { ogg_128_hash: playHash },
        relate_goods: [{ quality: '128', hash, status: 0, privilege: 10 }],
      }] });
    }
    if (url.pathname === '/v5/url') {
      assert.equal(url.searchParams.get('behavior'), 'download');
      return Response.json({ status: 1, url: ['https://test/preview.mp3'], bitRate: 128000, hash_offset: { file_type: 0, start_ms: 0, end_ms: 60000 } });
    }
    if (url.pathname === '/v1/user_verify') return Response.json({ status: 1, data: { auth: 'user' } });
    if (url.pathname === '/v1/authorization') return Response.json({ status: 1, data: { auth: 'song' } });
    assert.equal(url.pathname, '/tracker/v5/url');
    assert.equal(url.searchParams.get('behavior'), 'play');
    assert.equal(url.searchParams.get('quality'), '128');
    assert.equal(url.searchParams.get('hash'), playHash);
    grants++;
    if (mode === 'switch') session.set('kugou-lite', { userid: 'other', token: 'new' });
    return Response.json({
      status: 1, extName: 'ogg', timeLength: mode === 'short' ? 60 : 255, fileSize: 2769461, bitRate: 0,
      url: [`https://test/signed.ogg?grant=${grants}`], is_encrypted: Number(mode === 'protected'),
      hash_offset: mode === 'clip' ? { file_type: 0, start_ms: 0, end_ms: 60000 } : {},
    });
  });
  const choices = await inspectDownloadQualities(provider, key);
  assert.deepEqual(choices.listening, { level: 'standard', bitrate: 86885, duration: 255.503, sourceFormat: 'ogg' });
  assert.equal(choices.options[0].trialSeconds, 60);
  assert.ok(!JSON.stringify(choices).includes('https:'));
  const grant = await resolveListening(provider, key);
  assert.equal(grant.url, 'https://test/signed.ogg?grant=2');
  assert.equal(grant.expectedBytes, 2769461);
  grant.assertAccount!();
  active = 0;
  await assert.rejects(resolveListening(provider, key), /畅听会员/);
  assert.equal(grants, 2);
  active = 1;
  for (mode of ['short', 'clip', 'protected']) await assert.rejects(resolveListening(provider, key), /完整畅听音源/);
  mode = 'switch';
  await assert.rejects(resolveListening(provider, key), /账号已切换/);
  assert.throws(grant.assertAccount!, /账号已切换/);
});

test('membership coalesces concurrent claims, sends only today and re-reads platform state', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  const seen: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input); seen.push(url);
    if (url.pathname.includes('receive_vip')) { await new Promise(resolve => setImmediate(resolve)); return Response.json({ status: 1 }); }
    if (url.pathname.includes('get_union_vip')) return Response.json({ status: 1, data: { vip_type: 1, vip_end_time: '2026-11-05' } });
    return Response.json({ status: 1, data: { records: [{ receive_day: '2026-11-04', status: 1 }] } });
  });
  const { claimConceptMembership, conceptToday } = require('./membership') as typeof import('./membership');
  const [first, second] = await Promise.all([claimConceptMembership(), claimConceptMembership()]);
  assert.deepEqual(first, second); assert.equal(first.vipType, 1);
  assert.equal(seen.filter(x => x.pathname.includes('receive_vip')).length, 1);
  assert.equal(seen.find(x => x.pathname.includes('receive_vip'))!.searchParams.get('receive_day'), conceptToday());
  assert.equal(first.records[0].date, '2026-11-04');
  assert.equal(first.claimedDay, conceptToday());
  const { autoConceptCheckIn } = require('./auto-check-in') as typeof import('./auto-check-in');
  assert.equal((await autoConceptCheckIn()).status, 'already-done');
  await claimConceptMembership();
  assert.equal(seen.filter(x => x.pathname.includes('receive_vip')).length, 1);
  session.clear('kugou-lite');
});

test('concept activity history uses receive_vip, not just the presence of today’s row', async t => {
  session.set('kugou-lite', { userid: 'history-only', token: 'concept' });
  const { conceptMembership, conceptToday } = require('./membership') as typeof import('./membership');
  let received = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => Response.json({
    status: 1, data: input.includes('get_union_vip') ? { vip_type: 0 } : [{ day: conceptToday(), receive_vip: received }],
  }));
  assert.equal((await conceptMembership()).claimedDay, undefined);
  received = 1;
  assert.equal((await conceptMembership()).claimedDay, conceptToday());
  session.clear('kugou-lite');
});

test('an automatic claim survives a failed membership refresh without a second claim', async t => {
  session.set('kugou-lite', { userid: 'auto-first', token: 'concept' });
  let claims = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('receive_vip_listen_song')) { claims++; return Response.json({ status: 1 }); }
    return Response.json({ status: 0, error_msg: '查询暂不可用' });
  });
  const { autoConceptCheckIn } = require('./auto-check-in') as typeof import('./auto-check-in');
  const { claimConceptMembership, conceptToday } = require('./membership') as typeof import('./membership');
  const [, membership] = await Promise.all([autoConceptCheckIn(), claimConceptMembership()]);
  assert.equal(membership.claimedDay, conceptToday());
  assert.equal(membership.refreshError, '查询暂不可用');
  assert.equal(claims, 1);
  session.clear('kugou-lite');
});

test('membership refuses ambiguous success responses instead of claiming benefits were granted', async t => {
  session.set('kugou-lite', { userid: '203', token: 'concept' });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: {} }));
  const { claimConceptMembership } = require('./membership') as typeof import('./membership');
  await assert.rejects(claimConceptMembership(), /平台未确认领取成功/);
  session.clear('kugou-lite');
});

test('HTTP-only signed CDN URLs are preserved without turning TLS verification off', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 1, url: ['http://fs.youthandroid2.kugou.com/audio'], bitRate: 128000, extName: 'mp3' }));
  assert.equal((await createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'standard')).url, 'http://fs.youthandroid2.kugou.com/audio');
});

test('personal playlists use authenticated cloud files rather than public shield placeholders', async () => {
  const base = createKugouClient('kugou-lite');
  const paths: string[] = [];
  const client: KugouClient = { ...base, device: () => ({ dfid: '-', mid: 'device', uuid: '-', userid: '202', token: 'concept' }), kugouRequest: (async (options: Parameters<KugouClient['kugouRequest']>[0]) => {
    paths.push(options.path);
    if (options.path === '/v3/get_list_info') return { status: 1, data: [{ name: '我的歌单', count: 1, list_create_userid: 202, list_create_listid: 17 }] };
    assert.equal(options.path, '/v4/get_list_all_file_v3');
    assert.equal((options.data as { listid: number }).listid, 17);
    return { status: 1, data: { count: 1, info: [{ hash, album_id: 966846, mixsongid: 32100650, name: '周杰伦 - 晴天.mp3' }] } };
  }) as KugouClient['kugouRequest'] };
  const detail = await createKugouCatalog(client).playlistDetail('collection_3_202_17_0', 0, 50);
  assert.deepEqual(paths, ['/v3/get_list_info', '/v4/get_list_all_file_v3']);
  assert.equal(detail.tracks[0].id, key); assert.equal(detail.tracks[0].title, '晴天');
  const { isPlayable } = require('../../../types/music') as typeof import('../../../types/music');
  assert.equal(isPlayable({ songId: '..', source: 'kugou-lite' } as import('../../../types/music').Track), false);
});

test('concept favorites sort across cloud pages and refresh after liking a song', async t => {
  const { NextRequest } = require('next/server') as typeof import('next/server');
  const { GET } = require('../../../app/api/music/playlist/route') as typeof import('../../../app/api/music/playlist/route');
  const { POST } = require('../../../app/api/account/likes/route') as typeof import('../../../app/api/account/likes/route');
  const { invalidate } = require('../index') as typeof import('../index');
  const id = 'collection_3_404_2_0';
  session.set('kugou-lite', { userid: '404', token: 'concept' });
  t.after(() => { invalidate('kugou-lite:playlist:'); session.clear('kugou-lite'); });

  const files = Array.from({ length: 301 }, (_, index) => ({
    hash: index.toString(16).padStart(32, '0'),
    album_id: 12,
    mixsongid: index + 1,
    name: `歌曲 ${index}`,
    collecttime: index === 300 ? '1000' : String(index + 1),
  }));
  const pages: number[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const { pathname } = new URL(input);
    if (pathname === '/v3/get_list_info') return Response.json({ status: 1, data: [{ name: '我喜欢的音乐', list_create_userid: 404, list_create_listid: 2 }] });
    if (pathname === '/v7/get_all_list') return Response.json({ status: 1, data: { info: [{ name: '我喜欢', listid: 2, is_def: 2 }] } });
    if (pathname === '/cloudlist.service/v6/add_song') {
      files.push({ hash, album_id: 966846, mixsongid: 32100650, name: '晴天', collecttime: '1000' });
      return Response.json({ status: 1 });
    }
    assert.equal(pathname, '/v4/get_list_all_file_v3');
    const { page, pagesize } = JSON.parse(String(init.body));
    pages.push(page);
    return Response.json({ status: 1, data: { count: files.length, info: files.slice((page - 1) * pagesize, page * pagesize) } });
  });

  const orderedPage = async (offset: number) => {
    const response = await GET(new NextRequest(`http://localhost/api/music/playlist?source=kugou-lite&id=${id}&limit=2&offset=${offset}`));
    assert.equal(response.status, 200);
    return response.json() as Promise<import('../types').CollectionDetail>;
  };
  const first = await orderedPage(0);
  assert.deepEqual(first.tracks.map(track => track.title), ['歌曲 300', '歌曲 299']);
  assert.equal(first.nextOffset, 2);
  assert.equal(first.hasMore, true);
  assert.equal(first.info.trackCount, 301);
  const last = await orderedPage(300);
  assert.deepEqual(last.tracks.map(track => track.title), ['歌曲 0']);
  assert.equal(last.nextOffset, 301);
  assert.equal(last.hasMore, false);
  assert.deepEqual(pages, [1, 2]);

  const liked = await POST(new NextRequest('http://localhost/api/account/likes?source=kugou-lite', {
    method: 'POST',
    body: JSON.stringify({ id: key, like: true, title: '晴天' }),
  }));
  assert.equal(liked.status, 200);
  assert.deepEqual((await orderedPage(0)).tracks.map(track => track.title), ['晴天', '歌曲 300']);
  assert.deepEqual(pages, [1, 2, 1, 2]);
});

test('public concept playlists use collection time by default and reverse the entire list on request', async t => {
  const { NextRequest } = require('next/server') as typeof import('next/server');
  const { GET } = require('../../../app/api/music/playlist/route') as typeof import('../../../app/api/music/playlist/route');
  const id = 'collection_3_990_7_0';
  const files = Array.from({ length: 303 }, (_, i) => ({
    hash: i === 0 ? '' : hash, name: `song ${i}`, mixsongid: i + 1, collecttime: i % 2, album_id: 12,
  }));
  const offsets: number[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/v3/get_list_info') return Response.json({ status: 1, data: [{ name: '公开歌单', count: files.length }] });
    assert.equal(url.pathname, '/pubsongs/v2/get_other_list_file_nofilt');
    const start = Number(url.searchParams.get('begin_idx'));
    offsets.push(start);
    return Response.json({ status: 1, data: { songs: files.slice(start, start + Number(url.searchParams.get('pagesize'))), count: files.length } });
  });
  async function titles(offset: number, reverse = false) {
    const response = await GET(new NextRequest(`http://localhost/api/music/playlist?source=kugou-lite&id=${id}&offset=${offset}&limit=2&reverse=${Number(reverse)}`));
    assert.equal(response.status, 200);
    const page = await response.json() as import('../types').CollectionDetail;
    return { titles: page.tracks.map(t => t.title), more: page.hasMore, nextOffset: page.nextOffset };
  }
  assert.deepEqual(await titles(0), { titles: ['song 301', 'song 299'], more: true, nextOffset: 2 });
  assert.deepEqual(await titles(300), { titles: ['song 4', 'song 2'], more: false, nextOffset: 302 });
  assert.deepEqual(await titles(0, true), { titles: ['song 2', 'song 4'], more: true, nextOffset: 2 });
  assert.deepEqual(await titles(300, true), { titles: ['song 299', 'song 301'], more: false, nextOffset: 302 });
  assert.deepEqual(offsets, [0, 300]);
});

test('security verification is preserved as 403/code 20028, never retried as a missing song', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ status: 0, errcode: 20028, error: '本次请求需要验证' }); });
  await assert.rejects(createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'lossless'), (error: unknown) => {
    const value = error as { status: number; code: number };
    return value.status === 403 && value.code === 20028;
  });
  assert.equal(calls, 1);
});

test('signed-in concept playback selects the available Ogg resource and refreshed album identity', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept', KUGOU_API_MID: 'saved-device' });
  t.after(() => session.clear('kugou-lite'));
  const oggHash = '11111111111111111111111111111111';
  const seen: URL[] = [];
  const client = createKugouClient('kugou-lite');
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input); seen.push(url);
    assert.equal(url.searchParams.get('mid'), 'saved-device');
    if (url.pathname === '/v2/get_res_privilege/lite') {
      const data = JSON.parse(String(init?.body));
      assert.equal('album_audio_id' in data.resource[0], false);
      return Response.json({ status: 1, data: [{ album_id: 77, album_audio_id: 88, trans_param: { ogg_128_hash: oggHash }, relate_goods: [{ quality: '320', status: 0, privilege: 10 }, { quality: '128', status: 1, hash }] }] });
    }
    if (url.pathname === '/v1/user_verify') return Response.json({ status: 1, data: { auth: 'user-auth' } });
    if (url.pathname === '/v1/authorization') return Response.json({ status: 1, data: { auth: 'song-auth', open_time: 123 } });
    assert.equal(url.pathname, '/tracker/v5/url');
    assert.equal(url.searchParams.get('quality'), '128');
    assert.equal(url.searchParams.get('hash'), oggHash);
    assert.equal(url.searchParams.get('album_id'), '77');
    assert.equal(url.searchParams.get('album_audio_id'), '88');
    assert.equal(url.searchParams.get('key'), client.songKey(oggHash, 'saved-device', '202'));
    return Response.json({ status: 1, url: ['https://media.test/full.ogg'], bitRate: 128000, extName: 'ogg' });
  });
  const result = await createKugouPlayback(client).songSource(key, 'exhigh');
  assert.equal(result.id, key);
  assert.equal(result.level, 'standard');
  assert.equal(seen.filter(url => url.pathname === '/tracker/v5/url').length, 1);
});

test('missing user authorization stops before song authorization or stream calls', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input); paths.push(url.pathname);
    return Response.json(url.pathname === '/v2/get_res_privilege/lite'
      ? { status: 1, data: [{ relate_goods: [{ quality: '128', status: 1, hash }] }] }
      : { status: 1, data: {} });
  });
  await assert.rejects(createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'standard'), /未返回用户播放授权/);
  assert.deepEqual(paths, ['/v2/get_res_privilege/lite', '/v1/user_verify']);
});

test('concept standard free listening reaches authenticated tracker despite generic VIP privilege restrictions', async t => {
  session.set('kugou-lite', { userid: '202', token: 'concept' });
  t.after(() => session.clear('kugou-lite'));
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input); paths.push(url.pathname);
    if (url.pathname === '/v2/get_res_privilege/lite') return Response.json({ status: 1, data: [{ relate_goods: [{ quality: '320', status: 0, privilege: 10 }, { quality: '128', status: 0, privilege: 10, hash }] }] });
    if (url.pathname === '/v1/user_verify') return Response.json({ status: 1, data: { auth: 'user-auth' } });
    if (url.pathname === '/v1/authorization') return Response.json({ status: 1, data: { auth: 'song-auth', open_time: 123 } });
    assert.equal(url.pathname, '/tracker/v5/url');
    assert.equal(url.searchParams.get('quality'), '128');
    return Response.json({ status: 1, url: ['https://media.test/full.ogg'], bitRate: 96000, extName: 'ogg' });
  });
  assert.equal((await createKugouPlayback(createKugouClient('kugou-lite')).songSource(key, 'exhigh')).trial, undefined);
  assert.equal(paths.filter(path => path === '/tracker/v5/url').length, 1);
});

test('authentication rejection propagates for library requests but does not destroy saved credentials or force QR login', async t => {
  session.set('kugou-lite', { userid: '202', token: 'expired-token' }, { id: '202', source: 'kugou-lite', nickname: 'cached-name' });
  t.after(() => session.clear('kugou-lite'));
  t.mock.method(globalThis, 'fetch', async (input: string) => Response.json({ status: 0, error_code: new URL(input).pathname === '/v3/get_my_info' ? 20018 : 20017 }));
  const account = createKugouAccount(createKugouClient('kugou-lite')).kugouAccount;
  const rejected = (error: unknown) => (error as { status: number }).status === 401;
  await assert.rejects(account.userPlaylists(), rejected);
  await assert.rejects(account.likedIds(), rejected);
  await assert.rejects(account.detail(), rejected);
  assert.equal((await account.profile())?.nickname, 'cached-name');
  assert.equal(session.get('kugou-lite')?.cookie.token, 'expired-token');
  assert.equal(session.takeExpired('kugou-lite'), false);
});

test('unrelated service error 20017 remains a service error and does not expire the login', async t => {
  session.set('kugou-lite', { userid: '202', token: 'valid-token' });
  t.after(() => session.clear('kugou-lite'));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 0, error_code: 20017, error_msg: 'params invalid' }));
  await assert.rejects(createKugouClient('kugou-lite').kugouRequest({ path: '/unrelated' }), (error: unknown) => (error as { status: number }).status === 502);
  assert.equal(session.get('kugou-lite')?.cookie.token, 'valid-token');
});

test('authenticated requests retain their login device; anonymous QR requests use only the installation identity', async t => {
  session.set('kugou-lite', { userid: '202', token: 'bound-token', KUGOU_API_MID: 'bound-mid', dfid: 'bound-dfid' });
  t.after(() => session.clear('kugou-lite'));
  const client = createKugouClient('kugou-lite');
  const seen: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input); seen.push(url);
    assert.equal(new Headers(init?.headers).get('mid'), url.searchParams.get('mid'));
    assert.equal(new Headers(init?.headers).get('dfid'), url.searchParams.get('dfid'));
    return Response.json({ status: 1 });
  });
  await client.kugouRequest({ path: '/signed-in' });
  await client.kugouRequest({ path: '/qr', anonymous: true });
  assert.equal(seen[0].searchParams.get('mid'), 'bound-mid');
  assert.equal(seen[0].searchParams.get('dfid'), 'bound-dfid');
  assert.equal(seen[0].searchParams.get('token'), 'bound-token');
  assert.equal(seen[1].searchParams.get('mid'), 'saved-device');
  assert.equal(seen[1].searchParams.get('dfid'), 'test-dfid');
  assert.equal(seen[1].searchParams.has('token'), false);
  assert.equal(seen[1].searchParams.get('userid'), '0');
});

test('a delayed authentication failure cannot clear or replace a newer QR login', async t => {
  session.set('kugou-lite', { userid: '202', token: 'old-token' }, { id: '202', source: 'kugou-lite', nickname: 'old-profile' });
  t.after(() => session.clear('kugou-lite'));
  let finish!: (value: Response) => void;
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  t.mock.method(globalThis, 'fetch', () => { started(); return new Promise<Response>(resolve => { finish = resolve; }); });
  const pending = createKugouAccount(createKugouClient('kugou-lite')).kugouAccount.profile();
  await ready;
  session.set('kugou-lite', { userid: '202', token: 'new-token' }, { id: '202', source: 'kugou-lite', nickname: 'new-profile' });
  finish(Response.json({ status: 0, error_code: 20018 }));
  assert.equal((await pending)?.nickname, 'new-profile');
  assert.equal(session.get('kugou-lite')?.cookie.token, 'new-token');
  assert.equal(session.takeExpired('kugou-lite'), false);
});

test('daily feeds use each Kugou edition’s own listener and preserve playable tracks in recommendation order', async t => {
  const editions = ['kugou', 'kugou-lite'] as const;
  t.after(() => { for (const source of editions) session.clear(source); });
  const alternate = 'c'.repeat(32);
  const upstream = t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const userid = url.searchParams.get('appid') === '3116' ? '202' : '101';
    switch (url.pathname) {
      case '/everyday_song_recommend':
        assert.equal(new Headers(init.headers).get('x-router'), 'everydayrec.service.kugou.com');
        assert.equal(url.searchParams.get('userid'), userid);
        assert.equal(url.searchParams.get('token'), 'token-' + userid);
        assert.deepEqual(JSON.parse(String(init.body)), { platform: 'android', userid });
        return Response.json({ status: 1, data: { song_list: [
          { hash: alternate, mixsongid: userid, songname: '日推', singerinfo: [{ id: '33', name: '歌手' }], time_length: 173, sizable_cover: 'http://img.test/{size}.jpg' },
          { hash, album_id: '966846', album_audio_id: '32100650' }, { songname: '缺失播放标识' },
        ] } });
      case '/musicadservice/container/v1/newsong_publish':
        assert.equal(url.searchParams.has('token'), false);
        return Response.json({ status: 1, data: [{ hash, songname: '游客推荐' }] });
      case '/v2/special_recommend':
      case '/ocean/v6/rank/list':
        return Response.json({ status: 1, data: {} });
      default: throw new Error('Unexpected upstream path ' + url.pathname);
    }
  });
  for (const source of editions) {
    const provider = createKugouProvider(source);
    await assert.rejects(provider.dailySongs(), { status: 401 });
    const guest = await provider.featured();
    assert.equal(guest.dailySongs, false);
    assert.equal(guest.tracks[0].title, '游客推荐');
    const userid = source === 'kugou' ? '101' : '202';
    session.set(source, { userid, token: 'token-' + userid });
  }
  await Promise.all(editions.map(async source => {
    const provider = createKugouProvider(source);
    const userid = source === 'kugou' ? '101' : '202';
    const home = await provider.featured();
    assert.equal(home.dailySongs, true);
    assert.ok(!home.dailyPlaylists);
    assert.deepEqual(home.tracks.map(item => [item.source, item.id]), [[source, alternate + '..' + userid], [source, key]]);
    assert.equal(home.tracks[0].artist, '歌手');
    assert.equal(home.tracks[0].cover, 'https://img.test/240.jpg');
    assert.equal(home.tracks[0].duration, 173);
    assert.deepEqual((await provider.dailySongs()).tracks, home.tracks);
  }));
  upstream.mock.mockImplementation(async () => Response.json({ status: 1, data: {} }));
  await assert.rejects(createKugouProvider('kugou-lite').dailySongs(), /未返回每日推荐歌曲列表/);
});
