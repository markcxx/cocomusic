import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// The session module resolves its data directory when it is first imported.
const directory = mkdtempSync(path.join(os.tmpdir(), 'coco-netease-account-'));
const previousDataDir = process.env.COCO_DATA_DIR;
process.env.COCO_DATA_DIR = directory;
after(() => {
  if (previousDataDir === undefined) delete process.env.COCO_DATA_DIR;
  else process.env.COCO_DATA_DIR = previousDataDir;
  rmSync(directory, { recursive: true, force: true });
});

const require = createRequire(import.meta.url);
const { session } = require('../session') as typeof import('../session');
const { neteaseAccount } = require('./account') as typeof import('./account');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

const login = (token: string) => session.set('netease', { MUSIC_U: token }, { id: token, source: 'netease', nickname: token });

test('a delayed NetEase logout cannot clear a newer login, while the newer session can still log out', async t => {
  t.after(() => session.clear('netease'));
  const release = deferred<Response>();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return release.promise;
  });

  login('old-token');
  const oldSavedAt = session.get('netease')!.savedAt;
  const pending = neteaseAccount.logout();
  login('new-token');
  const newSavedAt = session.get('netease')!.savedAt;
  assert.ok(newSavedAt > oldSavedAt);

  release.resolve(Response.json({ code: 200 }));
  await pending;
  assert.equal(calls, 1);
  assert.equal(session.get('netease')?.cookie.MUSIC_U, 'new-token');

  await neteaseAccount.logout();
  assert.equal(session.get('netease'), undefined);
});

test('NetEase logout clears the local session when the upstream request fails', async t => {
  t.after(() => session.clear('netease'));
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  login('offline-token');

  await neteaseAccount.logout();
  assert.equal(session.get('netease'), undefined);
});
