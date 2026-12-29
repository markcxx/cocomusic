import { closeDatabase } from '../db/database.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import { DownloadUnavailableError } from '../music/errors.ts';
import { neteaseProvider } from '../music/netease/provider.ts';
import { qqProvider } from '../music/qq/provider.ts';
import type { DownloadJob } from './downloads.ts';
import { localToTrack } from '../../lib/local-client.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWOQAAAAASUVORK5CYII=', 'base64');

test('song downloads default to audio only, embed artwork, preserve platforms, and allow lyric-only downloads', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'coco-downloads-'));
  const previous = process.env.COCO_DATA_DIR;
  process.env.COCO_DATA_DIR = dir;
  let lyricsCalls = 0;
  let audioCalls = 0;
  const audio = await readFile(new URL('./fixtures/silence.mp3', import.meta.url));
  const wholeSong = Buffer.alloc(44 + 32000, 128);
  wholeSong.write('RIFF', 0);
  wholeSong.writeUInt32LE(wholeSong.length - 8, 4);
  wholeSong.write('WAVEfmt ', 8);
  wholeSong.writeUInt32LE(16, 16);
  wholeSong.writeUInt16LE(1, 20);
  wholeSong.writeUInt16LE(1, 22);
  wholeSong.writeUInt32LE(8000, 24);
  wholeSong.writeUInt32LE(8000, 28);
  wholeSong.writeUInt16LE(1, 32);
  wholeSong.writeUInt16LE(8, 34);
  wholeSong.write('data', 36);
  wholeSong.writeUInt32LE(wholeSong.length - 44, 40);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  for (const provider of [neteaseProvider, qqProvider]) {
    const resolve = async (id: string, quality?: string) => {
      if (id === 'cancel') await delayed;
      return { id, url: 'https://example.test/song.mp3', level: id === 'downgrade' ? 'standard' : quality };
    };
    t.mock.method(provider, 'songSource', resolve);
    if (provider.downloadSource) t.mock.method(provider as { downloadSource: NonNullable<typeof provider.downloadSource> }, 'downloadSource', resolve);
    t.mock.method(provider, 'lyrics', async () => { lyricsCalls++; return { synced: true, lines: [{ time: 1, text: '测试歌词' }] }; });
  }
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    if (String(url).includes('cover')) return new Response(png);
    audioCalls++;
    if (String(url).endsWith('/whole-song.wav')) return new Response(wholeSong, { headers: { 'content-type': 'audio/wav' } });
    return new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'content-length': String(audio.length) } });
  });
  try {
    const downloads = await import('./downloads.ts');
    const library = await import('./library.ts');
    downloads.setFolder(path.join(dir, 'saved'));
    assert.equal((await downloads.listDownloads()).settings.lyrics, false);
    const tracks = [
      { id: '123', source: 'netease' as const, title: '网易歌曲', artist: '歌手', album: '专辑', cover: 'https://example.test/cover.png' },
      { id: '123', source: 'qq' as const, title: 'QQ歌曲', artist: '歌手', cover: 'https://example.test/cover.png' },
    ];
    assert.equal(downloads.enqueue(tracks).added, 2);
    const wait = async (predicate: (jobs: DownloadJob[]) => boolean) => {
      const deadline = Date.now() + 5000;
      while (!predicate((await downloads.listDownloads()).jobs)) {
        if (Date.now() > deadline) throw new Error(JSON.stringify((await downloads.listDownloads()).jobs));
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    await wait(jobs => jobs.every(job => job.status === 'done'));
    assert.equal(lyricsCalls, 0);
    assert.equal(audioCalls, 2);
    assert.ok(!(await readdir(path.join(dir, 'saved'))).some(name => name.endsWith('.lrc')));
    const jobs = (await downloads.listDownloads()).jobs;
    for (const job of jobs) {
      const indexed = library.getTrack(job.localId!)!;
      assert.equal(localToTrack(indexed).source, job.source);
      assert.equal(indexed.hasCover, true);
      assert.equal((await parseFile(job.path!)).common.title, job.title);
    }
    const lyric = await downloads.downloadLyrics(tracks[1]);
    assert.match(await readFile(lyric.path, 'utf8'), /测试歌词/);
    assert.equal(lyric.path, jobs.find(job => job.source === 'qq')!.path!.replace(/\.mp3$/, '.lrc'));
    assert.equal(audioCalls, 2); // Explicit lyric download must never fetch audio.
    assert.equal(lyricsCalls, 1);
    const again = await downloads.downloadLyrics(tracks[1]);
    assert.notEqual(again.path, lyric.path);
    downloads.enqueue([{ id: 'cancel', source: 'netease', title: 'Cancel', artist: 'Artist' }]);
    const canceled = (await downloads.listDownloads()).jobs.find(job => job.songId === 'cancel')!;
    downloads.cancel(canceled.id);
    release();
    await wait(jobs => jobs.find(job => job.id === canceled.id)?.status === 'canceled');
    assert.equal(audioCalls, 2);
    const options = { quality: 'lossless' as const, lyrics: false, allowTrial: false, allowFallback: false };
    downloads.enqueue([{ id: 'quality', source: 'qq', title: 'Quality', artist: 'Artist' }, { id: 'downgrade', source: 'qq', title: 'Downgrade', artist: 'Artist' }], options);
    downloads.updateSettings({ quality: 'standard', lyrics: true });
    await wait(jobs => jobs.filter(job => ['quality', 'downgrade'].includes(job.songId)).every(job => ['done', 'failed'].includes(job.status)));
    const selected = (await downloads.listDownloads()).jobs.find(job => job.songId === 'quality')!;
    assert.equal(selected.level, 'lossless');
    assert.deepEqual(selected.options, options);
    const denied = (await downloads.listDownloads()).jobs.find(job => job.songId === 'downgrade')!;
    assert.equal(denied.status, 'failed');
    assert.match(denied.error!, /重新选择音质/);
    assert.equal(lyricsCalls, 2); // Earlier lyric-only exports; new job keeps lyrics=false.
    assert.equal(audioCalls, 3); // Downgraded source must not be fetched.
    assert.equal(downloads.enqueue([{ id: 'quality', source: 'qq', title: 'Quality', artist: 'Artist' }], options).added, 0);
    assert.equal(downloads.enqueue([{ id: 'quality', source: 'qq', title: 'Quality', artist: 'Artist' }], { ...options, quality: 'exhigh' }).added, 1);
    await wait(jobs => jobs.find(job => job.songId === 'quality')?.status === 'done');
    assert.equal(audioCalls, 4);
    assert.equal((await downloads.listDownloads()).jobs.find(job => job.songId === 'quality')?.level, 'exhigh');
    const qqJob = jobs.find(job => job.source === 'qq')!;
    await t.test('downloaded status follows the indexed file when moved, restored, deleted or re-downloaded', async () => {
      const neteaseJob = jobs.find(job => job.source === 'netease')!;
      const moved = path.join(dir, 'moved.mp3');
      await rename(neteaseJob.path!, moved);
      assert.deepEqual((await downloads.listDownloads()).jobs.filter(job => job.songId === '123').map(job => job.id), [qqJob.id]);
      await rename(moved, neteaseJob.path!);
      assert.ok((await downloads.listDownloads()).jobs.some(job => job.id === neteaseJob.id));

      await rm(neteaseJob.path!);
      assert.ok(!(await downloads.listDownloads()).jobs.some(job => job.id === neteaseJob.id));
      assert.deepEqual(downloads.enqueue(tracks), { added: 1, skipped: 1 });
      await wait(jobs => jobs.some(job => job.source === 'netease' && job.songId === '123' && job.status === 'done'));

      const savedAgain = (await downloads.listDownloads()).jobs.find(job => job.source === 'netease' && job.songId === '123')!;
      library.removeTrack(savedAgain.localId!);
      assert.ok(!(await downloads.listDownloads()).jobs.some(job => job.id === savedAgain.id));
    });
    await downloads.removeJob(qqJob.id, true);
    assert.equal(library.getTrack(qqJob.localId!), undefined);

    await t.test('Kugou previews can retain a full-song Info header, but must match the granted byte range', async () => {
      const clip = Buffer.from(audio);
      const info = clip.indexOf('Info');
      assert.ok(info > 0);
      clip.writeUInt32BE(9781, info + 8);
      clip.writeUInt32BE(4088475, info + 12);
      const { kugouLiteProvider } = await import('../music/kugou/provider.ts');
      const provider = kugouLiteProvider as Required<typeof kugouLiteProvider>;
      t.mock.method(provider, 'downloadSource', async (id: string) => ({
        id, url: 'https://example.test/clip.mp3', level: 'standard', trial: { start: 0, end: 0.16 },
        trialBytes: id === 'short-clip' ? clip.length : clip.length - 10,
      }));
      const mock = t.mock.method(globalThis, 'fetch', async () => new Response(clip, { headers: { 'content-type': 'audio/mpeg' } }));
      const items = ['short-clip', 'wrong-bytes'].map(id => ({ id, title: id, source: 'kugou-lite' as const, artist: 'Artist' }));
      downloads.enqueue(items, { ...options, quality: 'standard', allowTrial: true, format: 'mp3' });
      await wait(jobs => jobs.filter(job => job.source === 'kugou-lite').every(job => job.status === 'failed' || job.status === 'done'));
      mock.mock.restore();
      const { jobs } = await downloads.listDownloads();
      const saved = jobs.find(job => job.songId === 'short-clip')!;
      assert.equal(saved.status, 'done', saved.error);
      assert.match(saved.path!, /（试听）\.mp3$/);
      const result = await parseFile(saved.path!, { duration: true });
      assert.ok(result.format.duration! > 0 && result.format.duration! < 1);
      assert.equal(library.getTrack(saved.localId!)?.trial, true);
      assert.match(jobs.find(job => job.songId === 'wrong-bytes')!.error!, /试听/);
    });

    await t.test('listening jobs keep prior previews and reject truncated files or account changes', async t => {
      const { kugouLiteProvider } = await import('../music/kugou/provider.ts');
      const provider = kugouLiteProvider as Required<typeof kugouLiteProvider>;
      const track = { id: 'two-grants', title: 'two-grants', source: 'kugou-lite' as const, artist: 'Artist' };
      t.mock.method(provider, 'downloadSource', async (id: string) => ({
        id, url: 'https://example.test/clip.mp3', level: 'standard', trial: { start: 0, end: 0.16 },
      }));
      assert.equal(downloads.enqueue([track], { ...options, quality: 'standard', allowTrial: true }).added, 1);
      await wait(jobs => jobs.some(job => job.songId === track.id && job.status === 'done' && job.trial));
      const body = await readFile(new URL('./fixtures/silence.ogg', import.meta.url));
      const granted = t.mock.method(provider, 'listeningSource', async (id: string) => ({
        id, level: 'standard', format: 'ogg', duration: id === 'truncated' ? 255.5 : 0.1,
        expectedBytes: id === 'bad-size' ? body.length + 1 : body.length,
        assertAccount: () => { if (id === 'switched') throw new Error('账号已切换'); },
        url: 'https://test/signed-stream?temporary=1',
      }));
      const mock = t.mock.method(globalThis, 'fetch', async () => new Response(body, { headers: { 'content-type': 'audio/ogg' } }));
      const save = { ...options, quality: 'standard' as const, listening: true, format: 'original' as const };
      assert.equal(downloads.enqueue([track], save).added, 1);
      for (const id of ['truncated', 'bad-size', 'switched']) downloads.enqueue([{ ...track, id, title: id }], save);
      await wait(jobs => jobs.filter(job => job.options?.listening).every(job => job.status === 'done' || job.status === 'failed'));
      const { jobs } = await downloads.listDownloads();
      assert.equal(granted.mock.callCount(), 4);
      const saved = jobs.find(job => job.songId === track.id && job.options?.listening)!;
      assert.equal(saved.status, 'done', saved.error);
      assert.match(saved.path!, /two-grants\.ogg$/);
      assert.equal(localToTrack(library.getTrack(saved.localId!)!).trialClip, undefined);
      assert.equal((await parseFile(saved.path!)).format.codec, 'Vorbis I');
      assert.match(jobs.find(job => job.songId === 'truncated')!.error!, /完整时长/);
      assert.match(jobs.find(job => job.songId === 'bad-size')!.error!, /文件大小/);
      assert.match(jobs.find(job => job.songId === 'switched')!.error!, /账号已切换/);
      assert.equal(jobs.filter(job => job.songId === track.id).length, 2);
      assert.equal(downloads.enqueue([track], save).skipped, 1);
      assert.ok(!JSON.stringify(jobs).includes('signed-stream'));
      assert.ok((await readdir(path.join(dir, 'saved'))).every(name => !name.endsWith('.part') && !/truncated|bad-size|switched/.test(name)));
      mock.mock.restore();
    });

    await t.test('keeps a permitted preview under its trial filename and rejects a mismarked full file', async () => {
      const resolve = async (id: string) => ({
        id, url: id === 'wrong-length' ? 'https://example.test/whole-song.wav' : 'https://example.test/song.mp3',
        trial: { start: 10, end: id === 'wrong-length' ? 11 : 40 },
      });
      const provider = neteaseProvider as { downloadSource: NonNullable<typeof neteaseProvider.downloadSource> };
      t.mock.method(provider, 'downloadSource', async () => { throw new DownloadUnavailableError('无下载权限', 403); });
      t.mock.method(neteaseProvider, 'songSource', resolve);
      const makeTrack = (id: string) => ({ id, source: 'netease' as const, title: id, artist: 'Artist' });
      downloads.enqueue([makeTrack('unchecked-preview')], options);
      downloads.enqueue([makeTrack('preview'), makeTrack('wrong-length')], { ...options, allowTrial: true });
      await wait(jobs => jobs.filter(job => ['unchecked-preview', 'preview', 'wrong-length'].includes(job.songId))
        .every(job => job.status === 'done' || job.status === 'failed'));
      const jobs = (await downloads.listDownloads()).jobs;
      const preview = jobs.find(job => job.songId === 'preview')!;
      assert.equal(preview.status, 'done');
      assert.match(preview.path!, /（试听）\.mp3$/);
      assert.equal(localToTrack(library.getTrack(preview.localId!)!).trialClip, true);
      assert.match(jobs.find(job => job.songId === 'unchecked-preview')!.error!, /无下载权限/);
      assert.match(jobs.find(job => job.songId === 'wrong-length')!.error!, /无法确认音频/);
      assert.ok((await readdir(path.join(dir, 'saved'))).every(name => !name.includes('wrong-length')));
    });
  } finally {
    release();
    closeDatabase();
    if (previous === undefined) delete process.env.COCO_DATA_DIR; else process.env.COCO_DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
