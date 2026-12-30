import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { before, test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Page } from '../../lib/hooks';
import type { Track } from '../../types/music';

const require = createRequire(import.meta.url);
require.extensions['.css'] = (module: NodeJS.Module) => { module.exports = {}; };
let useTrackLocator: typeof import('./use-track-locator')['useTrackLocator'];
let toast: typeof import('../ui/toast')['toast'];
before(async () => {
  ({ useTrackLocator } = await import('./use-track-locator'));
  ({ toast } = await import('../ui/toast'));
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const track = (id: number, source = 'qq'): Track => ({ id: `${source}:${id}`, songId: String(id), title: `Song ${id}`, artist: 'Artist', coverSeed: String(id) });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
type Options = Parameters<typeof useTrackLocator>[0];
async function mount(t: TestContext, initial: Options) {
  let options = initial;
  let state!: ReturnType<typeof useTrackLocator>;
  let root!: ReactTestRenderer;
  function Probe() { state = useTrackLocator(options); return null; }
  await act(async () => { root = create(createElement(Probe)); });
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    state: () => state,
    update: async (next: Partial<Options>) => { options = { ...options, ...next }; await act(async () => root.update(createElement(Probe))); },
  };
}

test('locating a loaded track uses its source-qualified identity without reading another page', async t => {
  let requests = 0, reveals = 0;
  const view = await mount(t, { scope: 'list', track: track(2), list: { items: [track(2, 'netease'), track(2)], nextOffset: 50, hasMore: true, loadMore: async () => { requests += 1; return null; } }, onFound: () => { reveals += 1; } });
  await act(async () => { await view.state().locate(); });
  assert.equal(requests, 0);
  assert.equal(reveals, 1);
  assert.equal(view.state().reveal?.trackId, 'qq:2');
  const request = view.state().reveal!.request;
  await act(async () => { await view.state().locate(); });
  assert.ok(view.state().reveal!.request > request);
});

test('unloaded targets load sequentially without revealing any intermediate page', async t => {
  const first = deferred<Page<Track> | null>();
  const last = deferred<Page<Track> | null>();
  let requests = 0, reveals = 0;
  const view = await mount(t, { scope: 'list', track: track(150), list: { items: [track(1)], nextOffset: 50, hasMore: true, loadMore: () => ++requests === 1 ? first.promise : last.promise }, onFound: () => { reveals += 1; } });
  let pending!: Promise<void>;
  await act(async () => { pending = view.state().locate(); });
  await act(async () => { await view.state().locate(); });
  assert.equal(requests, 1);
  assert.equal(view.state().locating, true);
  await act(async () => { first.resolve({ items: [track(51)], total: 150, nextOffset: 100, hasMore: true }); });
  assert.equal(reveals, 0);
  assert.equal(requests, 2);
  await act(async () => { last.resolve({ items: [track(150)], total: 150, nextOffset: 150, hasMore: false }); await pending; });
  assert.equal(reveals, 1);
  assert.equal(view.state().reveal?.trackId, 'qq:150');
  assert.equal(view.state().locating, false);
});

test('a pending locate clears the current filter through the latest onFound callback', async t => {
  const read = deferred<Page<Track> | null>();
  let filter = '';
  let oldCalls = 0, latestCalls = 0;
  const view = await mount(t, {
    scope: 'list', track: track(2),
    list: { items: [track(1)], nextOffset: 50, hasMore: true, loadMore: () => read.promise },
    onFound: () => { oldCalls += 1; },
  });
  let pending!: Promise<void>;
  await act(async () => { pending = view.state().locate(); });
  filter = 'different song';
  await view.update({ onFound: () => { latestCalls += 1; filter = ''; } });
  await act(async () => { read.resolve({ items: [track(2)], total: 2, hasMore: false, nextOffset: 100 }); await pending; });
  assert.equal(filter, '');
  assert.equal(oldCalls, 0);
  assert.equal(latestCalls, 1);
  assert.equal(view.state().reveal?.trackId, 'qq:2');
});

test('clearing a reveal removes it until the user locates the same track again', async t => {
  const view = await mount(t, {
    scope: 'list', track: track(2),
    list: { items: [track(2)], nextOffset: 1, hasMore: false, loadMore: async () => null },
    onFound: () => undefined,
  });
  await act(async () => { await view.state().locate(); });
  const first = view.state().reveal!.request;
  await act(async () => view.state().clearReveal());
  assert.equal(view.state().reveal, undefined);
  await view.update({ onFound: () => undefined });
  assert.equal(view.state().reveal, undefined);
  await act(async () => { await view.state().locate(); });
  assert.ok(view.state().reveal!.request > first);
});

test('missing tracks and failed pages keep the current view and report distinct outcomes', async t => {
  const messages: string[] = [];
  t.mock.method(toast, 'info', (message: string) => { messages.push(`info:${message}`); return ''; });
  t.mock.method(toast, 'error', (message: string) => { messages.push(`error:${message}`); return ''; });
  let reveals = 0;
  const view = await mount(t, { scope: 'list', track: track(2), list: { items: [track(2, 'netease')], nextOffset: 1, hasMore: false, loadMore: async () => null }, onFound: () => { reveals += 1; } });
  await act(async () => { await view.state().locate(); });
  assert.match(messages[0], /^info:.*不在此列表/);
  await view.update({ list: { items: [], nextOffset: 50, hasMore: true, loadMore: async () => null } });
  await act(async () => { await view.state().locate(); });
  assert.match(messages[1], /^error:/);
  assert.equal(reveals, 0);
});

test('changing the track or collection discards a late locate result', async t => {
  for (const change of [{ track: track(3) }, { scope: 'another-list' }]) {
    const read = deferred<Page<Track> | null>();
    let reveals = 0;
    const view = await mount(t, { scope: 'list', track: track(2), list: { items: [], nextOffset: 50, hasMore: true, loadMore: () => read.promise }, onFound: () => { reveals += 1; } });
    let pending!: Promise<void>;
    await act(async () => { pending = view.state().locate(); });
    await view.update(change);
    await act(async () => { read.resolve({ items: [track(2)], total: 51, nextOffset: 51, hasMore: false }); await pending; });
    assert.equal(reveals, 0);
    assert.equal(view.state().locating, false);
    assert.equal(view.state().reveal, undefined);
  }
});

test('pausing a locate cancels its UI state and permits a later retry', async t => {
  const read = deferred<Page<Track> | null>();
  let requests = 0, reveals = 0;
  const view = await mount(t, { scope: 'list', track: track(2), list: { items: [], nextOffset: 0, hasMore: true, loadMore: () => { requests += 1; return read.promise; } }, onFound: () => { reveals += 1; } });
  let pending!: Promise<void>;
  await act(async () => { pending = view.state().locate(); });
  await view.update({ blocked: true });
  await view.update({ blocked: false });
  await act(async () => { read.resolve({ items: [track(2)], nextOffset: 1, total: 1, hasMore: false }); await pending; });
  assert.equal(reveals, 0);
  assert.equal(view.state().locating, false);
  await act(async () => { await view.state().locate(); });
  assert.equal(requests, 2);
  assert.equal(reveals, 1);
});

test('a nonadvancing page stops a locate rather than requesting forever', async t => {
  let requests = 0;
  t.mock.method(toast, 'error', () => '');
  const view = await mount(t, { scope: 'list', track: track(2), list: { items: [], nextOffset: 50, hasMore: true, loadMore: async () => { requests += 1; return { items: [], nextOffset: 50, hasMore: true, total: 100 }; } }, onFound: () => assert.fail('must not reveal') });
  await act(async () => { await view.state().locate(); });
  assert.equal(requests, 1);
  assert.equal(view.state().locating, false);
});

test('manually switching views cancels a pending locate without cancelling the shared page', async t => {
  const read = deferred<Page<Track> | null>();
  let reveals = 0;
  const view = await mount(t, { scope: 'list', track: track(2), list: { items: [], nextOffset: 50, hasMore: true, loadMore: () => read.promise }, onFound: () => { reveals += 1; } });
  let pending!: Promise<void>;
  await act(async () => { pending = view.state().locate(); });
  await act(async () => { view.state().clearReveal(); });
  assert.equal(view.state().locating, false);
  await act(async () => { read.resolve({ items: [track(2)], total: 51, nextOffset: 51, hasMore: false }); await pending; });
  assert.equal(reveals, 0);
  assert.equal(view.state().reveal, undefined);
});
