import { closeDatabase } from '../db/database.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { copyFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import { qqProvider } from '../music/qq/provider.ts';
import { DOWNLOAD_FORMATS } from '../../lib/download-quality';
import { converterPaths, converterStatus, installConverter, removeConverter } from './converter';
import { prepareAudio, probeAudio } from './transcode';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWOQAAAAASUVORK5CYII=', 'base64');

async function stage(t: TestContext, extension: string) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'coco-encode-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  const input = path.join(folder, 'source.part');
  await copyFile(new URL(`./fixtures/silence.${extension}`, import.meta.url), input);
  return input;
}

test('on-demand converter, all formats, MP3 download queue, tags and preview consent', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'coco-mp3-'));
  const previous = process.env.COCO_DATA_DIR;
  process.env.COCO_DATA_DIR = dir;
  t.after(async () => {
    closeDatabase();
    if (previous === undefined) delete process.env.COCO_DATA_DIR; else process.env.COCO_DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });

  await t.test('install is explicit, shared, verified, and usable offline', async () => {
    assert.equal((await converterStatus()).state, 'missing');
    const installing = installConverter();
    assert.equal(installConverter(), installing);
    await installing;
    assert.equal((await converterStatus()).state, 'ready');
  });

  const noNetwork = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request'); });
  await installConverter();
  for (const [extension, level, bitrate] of [
    ['m4a', 'standard', 128000], ['ogg', 'higher', 192000], ['flac', 'hires', 320000], ['wav', 'lossless', 320000],
  ] as const) {
    await t.test(`converts ${extension} to stereo MPEG-1 Layer 3 at ${bitrate} bps`, async t => {
      const input = await stage(t, extension);
      const output = await prepareAudio(input, 'mp3', level, new AbortController().signal);
      const { format } = await parseFile(output);
      assert.equal(format.codec, 'MPEG 1 Layer 3');
      assert.equal(format.sampleRate, 44100);
      assert.equal(format.numberOfChannels, 2);
      assert.equal(format.bitrate, bitrate);
      assert.deepEqual((await readFile(output)).subarray(0, 4), Buffer.from('ID3\x03'));
    });
  }

  for (const { value } of DOWNLOAD_FORMATS) {
    if (value === 'original' || value === 'mp3') continue;
    await t.test(`writes a real ${value} file and preserves matching input`, async t => {
      const input = await stage(t, value === 'wav' ? 'flac' : 'wav');
      if (value === 'aac') {
        // Give the ADTS parser enough frames to identify the silent AAC stream.
        const wave = await readFile(input);
        const offset = wave.indexOf('data') + 8;
        const longer = Buffer.concat([wave.subarray(0, offset), ...Array(30).fill(wave.subarray(offset))]);
        longer.writeUInt32LE(longer.length - 8, 4);
        longer.writeUInt32LE(longer.length - offset, offset - 4);
        await writeFile(input, longer);
      }
      const track = { title: '开场曲', artist: '演示歌手', album: '测试专辑' };
      const file = await prepareAudio(input, value, 'standard', new AbortController().signal, track);
      assert.notEqual(file, input);
      assert.equal((await probeAudio(file)).type, value);
      if (value === 'webm') {
        const { common, native } = await parseFile(file);
        assert.equal(common.title, track.title);
        assert.equal(common.artist, track.artist);
        assert.equal(native.matroska.find(tag => tag.id === 'track:ALBUM')?.value, track.album);
      }
      assert.equal(await prepareAudio(file, value, 'standard', new AbortController().signal), file);
    });
  }
  assert.equal(noNetwork.mock.callCount(), 0);
  noNetwork.mock.restore();

  const downloads = await import('./downloads.ts');
  const library = await import('./library.ts');
  const folder = path.join(dir, '音乐');
  downloads.setFolder(folder);
  const track = { id: 'song', source: 'qq' as const, title: '歌曲', artist: '歌手', album: '专辑', cover: 'https://test/cover.png' };
  const original = { quality: 'standard' as const, lyrics: false, allowTrial: false, allowFallback: false };
  const options = { ...original, format: 'mp3' as const, lyrics: true };
  const audio = await readFile(new URL('./fixtures/silence.m4a', import.meta.url));
  t.mock.method(qqProvider, 'songSource', async (id: string) => ({
    id, url: `https://test/${id}.m4a`, level: 'standard',
    trial: id.startsWith('clip') ? { start: 0, end: 30 } : undefined,
  }));
  t.mock.method(qqProvider, 'lyrics', async () => ({ synced: true, lines: [{ time: 0, text: '歌词' }] }));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('cover.png')) return new Response(png);
    if (url.endsWith('broken.m4a')) return new Response('not an audio file');
    return new Response(audio, { headers: { 'content-type': 'audio/mp4', 'content-length': String(audio.length) } });
  });
  async function finished() {
    const deadline = Date.now() + 15000;
    for (;;) {
      const { jobs } = await downloads.listDownloads();
      if (jobs.every(job => job.status !== 'queued' && job.status !== 'downloading')) return jobs;
      if (Date.now() > deadline) assert.fail('Download queue stalled');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  assert.equal((await downloads.listDownloads()).settings.format, 'original');
  assert.equal(downloads.enqueue([track], original).added, 1);
  const [first] = await finished();
  assert.match(first.path!, /\.m4a$/);
  const before = await readFile(first.path!);
  const firstLyrics = await downloads.downloadLyrics(track);

  assert.equal(downloads.updateSettings({ format: 'mp3' }).format, 'mp3');
  assert.equal(downloads.enqueue([track, { ...track, id: 'clip-denied' }, { ...track, id: 'broken' }], options).added, 3);
  downloads.updateSettings({ format: 'original' });
  downloads.enqueue([{ ...track, id: 'clip', title: '片段' }], { ...options, allowTrial: true });
  const jobs = await finished();
  const mp3 = jobs.find(job => job.songId === track.id && job.options?.format === 'mp3')!;
  assert.equal(mp3.status, 'done', mp3.error);
  assert.match(mp3.path!, /\.mp3$/);
  const { common, format } = await parseFile(mp3.path!);
  assert.equal(format.codec, 'MPEG 1 Layer 3');
  assert.equal(format.sampleRate, 44100);
  assert.equal(common.title, track.title);
  assert.equal(common.artist, track.artist);
  assert.equal(common.album, track.album);
  assert.ok(common.picture?.length);
  assert.equal(mp3.total, (await stat(mp3.path!)).size);
  const mp3Lyrics = mp3.path!.replace(/\.mp3$/, '.lrc');
  assert.notEqual(mp3Lyrics, firstLyrics.path);
  assert.match(await readFile(mp3Lyrics, 'utf8'), /歌词/);
  assert.deepEqual(await readFile(first.path!), before);
  assert.ok(jobs.some(job => job.id === first.id));
  assert.equal(downloads.enqueue([track], options).skipped, 1);
  assert.equal(downloads.enqueue([track], original).skipped, 1);
  const preview = jobs.find(job => job.songId === 'clip')!;
  assert.match(preview.path!, /（试听）\.mp3$/);
  assert.equal(library.getTrack(preview.localId!)?.trial, true);
  assert.match(jobs.find(job => job.songId === 'clip-denied')!.error!, /试听/);
  assert.match(jobs.find(job => job.songId === 'broken')!.error!, /MP3/);
  assert.ok((await readdir(folder)).every(name => !name.includes('.part')));
  await downloads.removeJob(mp3.id, true);
  assert.match(await readFile(firstLyrics.path, 'utf8'), /歌词/);
  assert.deepEqual(await readFile(first.path!), before);
  await assert.rejects(stat(mp3Lyrics), { code: 'ENOENT' });

  downloads.enqueue([track], { ...original, format: 'webm' });
  const webm = (await finished()).find(job => job.options?.format === 'webm')!;
  assert.equal(webm.status, 'done', webm.error);
  const indexed = library.getTrack(webm.localId!)!;
  assert.equal(indexed.title, track.title);
  assert.equal(indexed.artist, track.artist);
  assert.equal(indexed.album, track.album);

  const { coreURL } = await converterPaths();
  await writeFile(coreURL, 'invalid');
  assert.equal((await converterStatus()).state, 'missing');
  await assert.rejects(converterPaths(), /安装/);
  await removeConverter();
  assert.equal((await converterStatus()).state, 'missing');
});
