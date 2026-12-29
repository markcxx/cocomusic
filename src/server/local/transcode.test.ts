import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { cancelConverterInstall, converterPaths, converterStatus, installConverter } from './converter';
import { prepareAudio } from './transcode';

async function stage(t: TestContext, extension: string) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'coco-encode-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  const input = path.join(folder, 'source.part');
  await copyFile(new URL(`./fixtures/silence.${extension}`, import.meta.url), input);
  return input;
}

test('existing MPEG Layer 3 data is preserved without a second encode', async t => {
  const input = await stage(t, 'mp3');
  const bytes = await readFile(input);
  assert.equal(await prepareAudio(input, 'mp3', 'lossless', new AbortController().signal), input);
  assert.deepEqual(await readFile(input), bytes);
  assert.deepEqual(await readdir(path.dirname(input)), ['source.part']);
});

test('a cancelled MP3 conversion preserves the abort reason and does not start encoding', async t => {
  const input = await stage(t, 'm4a');
  await assert.rejects(prepareAudio(input, 'mp3', 'standard', AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(await readdir(path.dirname(input)), ['source.part']);
});

test('conversion is opt-in, failed verification is not installed, and cancellation cleans up', async t => {
  const input = await stage(t, 'm4a');
  const previous = process.env.COCO_DATA_DIR;
  process.env.COCO_DATA_DIR = path.dirname(input);
  t.after(() => {
    if (previous === undefined) delete process.env.COCO_DATA_DIR; else process.env.COCO_DATA_DIR = previous;
  });
  const invalid = t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(1066)));
  assert.equal((await converterStatus()).state, 'missing');
  await assert.rejects(prepareAudio(input, 'mp3', 'standard', new AbortController().signal), /安装/);
  assert.equal(invalid.mock.callCount(), 0);
  await assert.rejects(installConverter(), /校验失败/);
  await assert.rejects(converterPaths(), /安装/);
  invalid.mock.restore();

  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    resolve();
    return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
  });
  const pending = installConverter();
  assert.equal(installConverter(), pending);
  await promise;
  assert.equal((await converterStatus()).state, 'installing');
  cancelConverterInstall();
  await assert.rejects(pending, /已取消/);
  const files = await readdir(path.join(path.dirname(input), 'components'), { recursive: true });
  assert.ok(!files.some(file => file.includes('.install-')));
  assert.equal((await converterStatus()).state, 'missing');
});
