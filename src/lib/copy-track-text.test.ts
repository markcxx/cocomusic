import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { copyTrackText } from './copy-track-text';

function stubClipboard(t: TestContext, clipboard?: { writeText(text: string): Promise<void> }) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
}

test('copies exact display text and waits for the clipboard before announcing success', async t => {
  const written: string[] = [];
  const feedback: string[] = [];
  let finish!: () => void;
  stubClipboard(t, { writeText: text => {
    written.push(text);
    return new Promise<void>(resolve => { finish = resolve; });
  } });
  const result = copyTrackText('夜曲 (Live) - 特别版', {
    success: message => feedback.push(`success:${message}`),
    error: message => feedback.push(`error:${message}`),
  }, '歌名已复制');
  assert.deepEqual(written, ['夜曲 (Live) - 特别版']);
  assert.deepEqual(feedback, []);
  finish();
  await result;
  assert.deepEqual(feedback, ['success:歌名已复制']);
});

test('reports a rejected clipboard write without announcing success or rejecting the menu action', async t => {
  const feedback: string[] = [];
  stubClipboard(t, { writeText: async () => { throw new Error('clipboard permission denied'); } });
  await copyTrackText('夜曲 - 周杰伦', {
    success: message => feedback.push(`success:${message}`),
    error: message => feedback.push(`error:${message}`),
  });
  assert.deepEqual(feedback, ['error:复制失败']);
});

test('reports an unavailable clipboard instead of throwing from the menu action', async t => {
  const feedback: string[] = [];
  stubClipboard(t);
  await copyTrackText('夜曲', {
    success: message => feedback.push(`success:${message}`),
    error: message => feedback.push(`error:${message}`),
  });
  assert.deepEqual(feedback, ['error:复制失败']);
});
