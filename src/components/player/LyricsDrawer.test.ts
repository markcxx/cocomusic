import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { before, test, type TestContext } from 'node:test';
import { motionValue } from 'framer-motion';
import { createElement, useSyncExternalStore } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { CommentThread } from '../../lib/catalog-client';
import type { Track } from '../../types/music';

const require = createRequire(import.meta.url);
require.extensions['.css'] = (module: NodeJS.Module) => { module.exports = {}; };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const song = (id: string, source: Track['source'] = 'qq'): Track => ({ id, songId: id, source, title: id, artist: 'Artist', coverSeed: id });
let player = { lyricsOpen: true, closeLyrics: () => undefined, track: song('one'), playing: true, queueOpen: false };
let page: 0 | 1 = 0;
const y = motionValue(0);
const goTo = () => undefined; // Keep the old page until the test explicitly applies the page-snap reset.
const prefs = { catalogSource: 'qq', lyricsBackground: 'plain', lyricsKeepAwake: false, lyricsLayout: 'standard', lyricsVisualizer: 'off', reduceMotion: true, lyricsOffset: 0, lyricsAlign: 'left', lyricsFontSize: 18, lyricsKaraoke: false };
const positionListeners = new Set<() => void>();
const subscribePosition = (listener: () => void) => { positionListeners.add(listener); return () => { positionListeners.delete(listener); }; };
let position = 1;
const readPosition = () => position;
function usePlaybackPosition() {
  return useSyncExternalStore(subscribePosition, readPosition, readPosition);
}

function replaceModule(path: string, exports: unknown) {
  const filename = require.resolve(path);
  const entry = new Module(filename);
  entry.filename = filename;
  entry.loaded = true;
  entry.exports = exports;
  require.cache[filename] = entry;
}

let LyricsDrawer: typeof import('./LyricsDrawer')['LyricsDrawer'];
let CommentList: typeof import('../comments/CommentList')['CommentList'];
let commentsApi: typeof import('../../lib/catalog-client')['commentsApi'];
let accountSessionRevision = 1;
before(() => {
  // Exercise the real drawer boundary and real CommentsPage/CommentList. Other
  // drawer surfaces are irrelevant to whether mounting comments starts a read.
  replaceModule('./player-store', { usePlayer: () => ({ ...player, duration: 240 }), usePlaybackPosition, formatTime: (value: number) => String(value) });
  replaceModule('./use-page-snap', { usePageSnap: () => ({ page, y, goTo, onWheel: () => undefined }) });
  replaceModule('./use-song-stats', { useSongStats: () => ({}) });
  replaceModule('./use-idle-player-bar', { useIdlePlayerBar: () => false });
  replaceModule('../../lib/settings', { useSettings: () => prefs, settings: { get: () => prefs } });
  replaceModule('../account/account-store', { useAccount: () => ({ profile: null, openLogin: () => undefined, sessionRevision: accountSessionRevision }) });
  replaceModule('../common/Cover', { Cover: () => null });
  replaceModule('./coverflow/CoverFlow', { CoverFlow: () => null });
  replaceModule('./drawer/FluidBackdrop', { FluidBackdrop: () => null });
  replaceModule('./drawer/SharedCoverFlight', { SharedCoverFlight: () => null });
  replaceModule('./drawer/Stage', { Stage: () => null });
  replaceModule('./LyricsPlayerBar', { LyricsPlayerBar: () => null });
  replaceModule('./visualizer/Visualizer', { ProgressVisualizer: () => null });
  replaceModule('./visualizer/VisualizerPicker', { VisualizerPicker: () => null });
  replaceModule('./visualizer/cover-tint', { useCoverTint: () => '200, 180, 160' });
  ({ LyricsDrawer } = require('./LyricsDrawer'));
  ({ CommentList } = require('../comments/CommentList'));
  ({ commentsApi } = require('../../lib/catalog-client'));
});

test('hidden standard lyrics release position subscriptions while retaining their loader and ignoring an old track result', async t => {
  stub(t, 'window', new EventTarget());
  stub(t, 'cancelAnimationFrame', () => undefined);
  const { LyricsPanel } = require('./LyricsPanel') as typeof import('./LyricsPanel');
  const { ActiveLyricText } = require('./LyricsWordLine') as typeof import('./LyricsWordLine');
  const { catalogApi } = require('../../lib/catalog-client') as typeof import('../../lib/catalog-client');
  const requests: Array<{ id: string; signal?: AbortSignal }> = [];
  let releaseOld!: (value: { lines: Array<{ time: number; text: string }>; synced: boolean }) => void;
  const old = new Promise<{ lines: Array<{ time: number; text: string }>; synced: boolean }>(resolve => { releaseOld = resolve; });
  t.mock.method(catalogApi, 'lyrics', (id: string, signal?: AbortSignal) => {
    requests.push({ id, signal });
    return id === 'two' ? old : Promise.resolve({ lines: [{ time: 0, text: `${id} first` }, { time: 10, text: `${id} second` }], synced: true });
  });
  player = { ...player, lyricsOpen: true, track: song('one') };
  let root!: ReactTestRenderer;
  const render = async (visible: boolean) => { await act(async () => root.update(createElement(LyricsPanel, { visible }))); };
  try {
    await act(async () => { root = create(createElement(LyricsPanel)); });
    assert.equal(requests.length, 1);
    assert.equal(root.root.findByType(ActiveLyricText).props.line.text, 'one first');
    assert.ok(positionListeners.size > 0);

    await render(false);
    assert.equal(positionListeners.size, 0, 'all scrolling/highlight consumers must unsubscribe while hidden');
    await act(async () => { position = 11; positionListeners.forEach(listener => listener()); });
    assert.equal(positionListeners.size, 0, 'hidden lyrics have no consumer to wake on playback frames');
    await render(true);
    assert.equal(requests.length, 1, 'showing the same track must reuse the loaded lyrics resource');
    assert.equal(root.root.findByType(ActiveLyricText).props.line.text, 'one second');

    await render(false);
    player = { ...player, track: song('two') };
    await render(false);
    player = { ...player, track: song('three') };
    await render(false);
    assert.equal(requests[1].signal?.aborted, true);
    assert.equal(positionListeners.size, 0);
    await act(async () => releaseOld({ lines: [{ time: 0, text: 'stale two' }], synced: true }));
    await render(true);
    assert.deepEqual(requests.map(request => request.id), ['one', 'two', 'three']);
    assert.equal(root.root.findByType(ActiveLyricText).props.line.text, 'three second');
  } finally { if (root) await act(async () => root.unmount()); }
  assert.equal(positionListeners.size, 0);
});

test('hidden centred lyrics release position subscriptions, reuse lyrics, and ignore a late track result', async t => {
  const { LyricsDuo } = require('./LyricsDuo') as typeof import('./LyricsDuo');
  const { ActiveLyricText } = require('./LyricsWordLine') as typeof import('./LyricsWordLine');
  const { catalogApi } = require('../../lib/catalog-client') as typeof import('../../lib/catalog-client');
  const requests: Array<{ id: string; signal?: AbortSignal }> = [];
  let releaseOld!: (value: { lines: Array<{ time: number; text: string }>; synced: boolean }) => void;
  const old = new Promise<{ lines: Array<{ time: number; text: string }>; synced: boolean }>(resolve => { releaseOld = resolve; });
  t.mock.method(catalogApi, 'lyrics', (id: string, signal?: AbortSignal) => {
    requests.push({ id, signal });
    return id === 'two' ? old : Promise.resolve({ lines: [{ time: 0, text: `${id} first` }, { time: 10, text: `${id} second` }], synced: true });
  });
  player = { ...player, lyricsOpen: true, track: song('one') };
  position = 11;
  let root!: ReactTestRenderer;
  const render = async (visible: boolean) => { await act(async () => root.update(createElement(LyricsDuo, { visible }))); };
  try {
    await act(async () => { root = create(createElement(LyricsDuo, { visible: true })); });
    await act(async () => undefined);
    assert.equal(requests.length, 1);
    assert.ok(positionListeners.size > 0);
    assert.equal(root.root.findByType(ActiveLyricText).props.line.text, 'one second');

    await render(false);
    assert.equal(positionListeners.size, 0, 'hidden centred lyrics must not subscribe to playback frames');
    await render(false);
    assert.equal(requests.length, 1, 'hiding the same song must retain the loaded resource');

    player = { ...player, track: song('two') };
    await render(false);
    player = { ...player, track: song('three') };
    await render(false);
    assert.deepEqual(requests.map(request => request.id), ['one', 'two', 'three']);
    assert.equal(requests[1].signal?.aborted, true);
    await act(async () => releaseOld({ lines: [{ time: 0, text: 'stale two' }], synced: true }));
    await render(true);
    assert.equal(root.root.findByType(ActiveLyricText).props.line.text, 'three second');
    assert.ok(positionListeners.size > 0, 'visible lyric text may install multiple position consumers');
  } finally { if (root) await act(async () => root.unmount()); }
  assert.equal(positionListeners.size, 0);
});

function stub(t: TestContext, name: string, value: unknown) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
}

test('drawer loads comments on first visit only and never requests the next track from a stale comments page', async t => {
  stub(t, 'window', new EventTarget());
  player = { ...player, lyricsOpen: true, track: song('one') };
  page = 0;
  const requests: Array<{ thread: CommentThread; signal?: AbortSignal }> = [];
  let release!: (value: { items: []; total: number; hasMore: boolean }) => void;
  const firstPage = new Promise<{ items: []; total: number; hasMore: boolean }>(resolve => { release = resolve; });
  t.mock.method(commentsApi, 'list', (thread: CommentThread, _sort: unknown, _cursor: unknown, signal?: AbortSignal) => {
    requests.push({ thread, signal });
    return requests.length === 1 ? firstPage : Promise.resolve({ items: [], total: 0, hasMore: false });
  });
  let root!: ReactTestRenderer;
  const render = async () => { await act(async () => root.update(createElement(LyricsDrawer))); };
  try {
    await act(async () => { root = create(createElement(LyricsDrawer)); });
    assert.equal(requests.length, 0, 'opening lyrics must not fetch comments');
    page = 1;
    await render();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].thread.id, 'one');
    assert.equal(root.root.findAllByProps({ 'aria-busy': true }).length, 1, 'first visit shows the real comment loading state');
    await act(async () => release({ items: [], total: 0, hasMore: false }));

    page = 0;
    await render();
    page = 1;
    await render();
    assert.equal(requests.length, 1, 'returning to this track comments reuses its loaded list');

    // Page reset runs in an effect in production. Keep page=1 for this render
    // so a transient new-track mount cannot hide behind the final page=0 DOM.
    player = { ...player, track: song('two') };
    await render();
    assert.equal(requests.length, 1, 'changing tracks must not request hidden comments');
    page = 0;
    await render();
    assert.equal(requests.length, 1);
    page = 1;
    await render();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].thread.id, 'two');

    player = { ...player, track: song('two', 'netease') };
    await render();
    assert.equal(requests.length, 2, 'the same raw song id on another source starts unvisited');
    page = 0;
    await render();
    page = 1;
    await render();
    assert.equal(requests.length, 3);
    assert.equal(requests[2].thread.source, 'netease');

    player = { ...player, lyricsOpen: false };
    await render();
    page = 0;
    player = { ...player, lyricsOpen: true };
    await render();
    assert.equal(requests.length, 3, 'reopening on lyrics must not eagerly refetch comments');
  } finally { if (root) await act(async () => root.unmount()); }
});

test('comment snapshots normalize the default platform and reload across account sessions', async t => {
  accountSessionRevision = 40;
  const requests: CommentThread[] = [];
  t.mock.method(commentsApi, 'list', async (thread: CommentThread) => {
    requests.push(thread);
    return { items: [], total: 0, hasMore: false };
  });
  const render = () => createElement(CommentList, {
    thread: { kind: 'song', id: 'session-scoped-comments' },
    sort: 'latest',
    onTotal: () => undefined,
  });
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(render()); });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].source, 'netease', 'the request platform must match the default platform used for cache identity');

    accountSessionRevision = 41;
    await act(async () => root.update(render()));
    assert.equal(requests.length, 2, 'a new account session must not reuse personalized comment state');
    assert.equal(requests[1].source, 'netease');
  } finally {
    if (root) await act(async () => root.unmount());
    accountSessionRevision = 1;
  }
});
