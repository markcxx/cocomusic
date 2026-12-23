import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { before, test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccountError, accountApi, type UserPlaylist, type UserProfile } from '../../lib/account-client';
import { settings } from '../../lib/settings';

// This test mounts the actual provider; the only browser-only import is the
// toast stylesheet. No renderer or account requests leave the in-memory stub.
const require = createRequire(import.meta.url);
require.extensions['.css'] = (module: NodeJS.Module) => { module.exports = {}; };
let accountModule: typeof import('./account-store');
before(async () => { accountModule = await import('./account-store'); });
type Account = ReturnType<typeof import('./account-store')['useAccount']>;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function stub(t: TestContext, name: string, value: unknown) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
}

const profile = (id: string, source: UserProfile['source'] = 'netease'): UserProfile => ({ id, source, nickname: `viewer-${id}` });
const playlist = (source: UserProfile['source'], trackCount = 3): UserPlaylist => ({ id: 'liked', source, name: 'favorites', own: true, liked: true, trackCount });

async function mount(t: TestContext, source: UserProfile['source'] = 'netease', ids = ['one']) {
  const { AccountProvider, useAccount } = accountModule;
  let root!: ReactTestRenderer;
  t.after(async () => { if (root) await act(async () => root.unmount()); });
  stub(t, 'window', new EventTarget());
  stub(t, 'document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  stub(t, 'localStorage', { getItem: () => null, setItem: () => undefined });
  stub(t, 'BroadcastChannel', undefined);
  settings.set('catalogSource', source);
  t.mock.method(accountApi, 'me', async () => ({ profile: profile('initial', source) }));
  t.mock.method(accountApi, 'likes', async () => ({ ids }));
  t.mock.method(accountApi, 'playlists', async () => ({ playlists: [playlist(source)] }));
  t.mock.method(accountApi, 'logout', async () => ({ ok: true as const }));
  let account!: Account;
  function Probe() { account = useAccount(); return null; }
  await act(async () => { root = create(createElement(AccountProvider, null, createElement(Probe))); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return { account: () => account, root };
}

test('likes lock the same song synchronously while different songs run and roll back independently', async t => {
  const view = await mount(t);
  const one = deferred<{ ok: true }>();
  const two = deferred<{ ok: true }>();
  const writes: Array<[string, boolean]> = [];
  t.mock.method(accountApi, 'like', (id: string, next: boolean) => { writes.push([id, next]); return id === 'one' ? one.promise : two.promise; });
  let first!: Promise<void>;
  let second!: Promise<void>;
  await act(async () => {
    first = view.account().toggleLike('one', 'One');
    await view.account().toggleLike('one', 'One');
    second = view.account().toggleLike('two', 'Two');
  });
  assert.deepEqual(writes, [['one', false], ['two', true]]);
  assert.equal(view.account().likesPending, true);
  assert.equal(view.account().isLikePending('one'), true);
  assert.equal(view.account().isLikePending('two'), true);
  assert.equal(view.account().isLiked('one'), false);
  assert.equal(view.account().isLiked('two'), true);
  await act(async () => { two.resolve({ ok: true }); await second; });
  assert.equal(view.account().likesRevision, 1);
  assert.equal(view.account().likedPlaylist?.trackCount, 4);
  assert.equal(view.account().likesPending, true);
  assert.equal(view.account().isLikePending('two'), false);
  await act(async () => { one.reject(new Error('write offline')); await first; });
  assert.equal(view.account().isLiked('one'), true);
  assert.equal(view.account().isLiked('two'), true);
  assert.equal(view.account().likesRevision, 1);
  assert.equal(view.account().likedPlaylist?.trackCount, 4);
  assert.equal(view.account().likesPending, false);
});

test('a successful unlike decrements the known favorite count once', async t => {
  const view = await mount(t);
  t.mock.method(accountApi, 'like', async () => ({ ok: true as const }));
  await act(async () => { await view.account().toggleLike('one', 'One'); });
  assert.equal(view.account().isLiked('one'), false);
  assert.equal(view.account().likedPlaylist?.trackCount, 2);
  assert.equal(view.account().likesRevision, 1);
  assert.equal(view.account().likesPending, false);
});

test('late like responses cannot mutate a replacement login session', async t => {
  const view = await mount(t);
  const stale = deferred<{ ok: true }>();
  t.mock.method(accountApi, 'like', () => stale.promise);
  const previousRevision = view.account().sessionRevision;
  let pending!: Promise<void>;
  await act(async () => { pending = view.account().toggleLike('one', 'One'); });
  t.mock.method(accountApi, 'likes', async () => ({ ids: ['new-song'] }));
  await act(async () => { view.account().onLoggedIn(profile('replacement')); });
  assert.ok(view.account().sessionRevision > previousRevision);
  assert.equal(view.account().profile?.id, 'replacement');
  assert.equal(view.account().likesPending, false);
  await act(async () => { stale.resolve({ ok: true }); await pending; });
  assert.equal(view.account().isLiked('new-song'), true);
  assert.equal(view.account().isLiked('one'), false);
  assert.equal(view.account().likedPlaylist?.trackCount, 3);
  assert.equal(view.account().likesRevision, 0);
});

test('batched A to B to A source changes invalidate the first A request', async t => {
  const view = await mount(t);
  const stale = deferred<{ ok: true }>();
  t.mock.method(accountApi, 'like', () => stale.promise);
  t.mock.method(accountApi, 'me', async (source?: UserProfile['source']) => ({ profile: profile('current', source) }));
  const revision = view.account().sessionRevision;
  let pending!: Promise<void>;
  await act(async () => { pending = view.account().toggleLike('one', 'One'); });
  await act(async () => {
    settings.set('catalogSource', 'qq');
    settings.set('catalogSource', 'netease');
  });
  assert.ok(view.account().sessionRevision >= revision + 3);
  assert.equal(view.account().profile?.source, 'netease');
  assert.equal(view.account().isLiked('one'), true);
  await act(async () => { stale.resolve({ ok: true }); await pending; });
  assert.equal(view.account().isLiked('one'), true);
  assert.equal(view.account().likesRevision, 0);
  assert.equal(view.account().likesPending, false);
});

test('library loads from an old login cannot overwrite a newer account', async t => {
  const view = await mount(t);
  const oldLikes = deferred<{ ids: string[] }>();
  const oldLists = deferred<{ playlists: UserPlaylist[] }>();
  let loads = 0;
  t.mock.method(accountApi, 'likes', () => ++loads === 1 ? oldLikes.promise : Promise.resolve({ ids: ['fresh'] }));
  t.mock.method(accountApi, 'playlists', () => loads === 1 ? oldLists.promise : Promise.resolve({ playlists: [playlist('netease', 9)] }));
  await act(async () => { view.account().onLoggedIn(profile('older')); });
  await act(async () => { view.account().onLoggedIn(profile('newer')); });
  await act(async () => {
    oldLikes.resolve({ ids: ['stale'] });
    oldLists.resolve({ playlists: [playlist('netease', 99)] });
  });
  assert.equal(view.account().profile?.id, 'newer');
  assert.equal(view.account().isLiked('fresh'), true);
  assert.equal(view.account().isLiked('stale'), false);
  assert.equal(view.account().likedPlaylist?.trackCount, 9);
});

test('library snapshots started before a like write are revalidated after that write', async t => {
  const view = await mount(t);
  const oldLikes = deferred<{ ids: string[] }>();
  const oldLists = deferred<{ playlists: UserPlaylist[] }>();
  let loads = 0;
  t.mock.method(accountApi, 'likes', () => ++loads === 1 ? oldLikes.promise : Promise.resolve({ ids: ['two'] }));
  t.mock.method(accountApi, 'playlists', () => loads === 1 ? oldLists.promise : Promise.resolve({ playlists: [playlist('netease', 4)] }));
  t.mock.method(accountApi, 'like', async () => ({ ok: true as const }));
  await act(async () => { view.account().onLoggedIn(profile('fresh')); });
  await act(async () => { await view.account().toggleLike('two', 'Two'); });
  await act(async () => {
    oldLikes.resolve({ ids: [] });
    oldLists.resolve({ playlists: [playlist('netease', 3)] });
  });
  assert.equal(loads, 2);
  assert.equal(view.account().isLiked('two'), true);
  assert.equal(view.account().likedPlaylist?.trackCount, 4);
});

test('library reads begun during another pending like cannot restore its stale state', async t => {
  const view = await mount(t, 'qq');
  const resumed = deferred<{ ok: true }>();
  const other = deferred<{ ok: true }>();
  const staleLikes = deferred<{ ids: string[] }>();
  const staleLists = deferred<{ playlists: UserPlaylist[] }>();
  let writes = 0;
  t.mock.method(accountApi, 'like', (id: string) => {
    if (id === 'two') return other.promise;
    return ++writes === 1 ? Promise.reject(new AccountError('scan again', 401, 80105)) : resumed.promise;
  });
  await act(async () => { await view.account().toggleLike('one', 'One'); });
  await act(async () => { view.account().onLoggedIn(profile('initial', 'qq')); });
  let pendingOther!: Promise<void>;
  await act(async () => { pendingOther = view.account().toggleLike('two', 'Two'); });
  let reads = 0;
  t.mock.method(accountApi, 'likes', () => ++reads === 1 ? staleLikes.promise : Promise.resolve({ ids: ['two'] }));
  t.mock.method(accountApi, 'playlists', () => reads === 1 ? staleLists.promise : Promise.resolve({ playlists: [playlist('qq', 3)] }));
  // The resumed write's library load begins while the other song is pending.
  await act(async () => { resumed.resolve({ ok: true }); });
  assert.equal(reads, 1);
  await act(async () => { other.resolve({ ok: true }); await pendingOther; });
  await act(async () => {
    staleLikes.resolve({ ids: [] });
    staleLists.resolve({ playlists: [playlist('qq', 2)] });
  });
  assert.equal(reads, 2);
  assert.equal(view.account().isLiked('two'), true);
  assert.equal(view.account().isLiked('one'), false);
  assert.equal(view.account().likedPlaylist?.trackCount, 3);
});

test('logout invalidates writes immediately and keeps a later login intact', async t => {
  const view = await mount(t);
  const write = deferred<{ ok: true }>();
  const logout = deferred<{ ok: true }>();
  t.mock.method(accountApi, 'like', () => write.promise);
  t.mock.method(accountApi, 'logout', () => logout.promise);
  let pending!: Promise<void>;
  let leaving!: Promise<void>;
  await act(async () => { pending = view.account().toggleLike('one', 'One'); });
  const revision = view.account().sessionRevision;
  await act(async () => { leaving = view.account().logout(); });
  assert.equal(view.account().profile, null);
  assert.equal(view.account().likesPending, false);
  assert.ok(view.account().sessionRevision > revision);
  await act(async () => { view.account().onLoggedIn(profile('later')); });
  await act(async () => {
    logout.resolve({ ok: true });
    write.reject(new Error('late failure'));
    await Promise.all([pending, leaving]);
  });
  assert.equal(view.account().profile?.id, 'later');
  assert.equal(view.account().isLiked('one'), true);
  assert.equal(view.account().likesRevision, 0);
});

test('expired sessions invalidate pending likes and increment the session revision', async t => {
  const view = await mount(t);
  const write = deferred<{ ok: true }>();
  t.mock.method(accountApi, 'like', () => write.promise);
  t.mock.method(accountApi, 'me', async () => ({ profile: null, expired: true }));
  let pending!: Promise<void>;
  await act(async () => { pending = view.account().toggleLike('one', 'One'); });
  const revision = view.account().sessionRevision;
  await act(async () => { window.dispatchEvent(new CustomEvent('coco:account-recheck', { detail: { source: 'netease' } })); });
  assert.equal(view.account().profile, null);
  assert.equal(view.account().loginOpen, true);
  assert.ok(view.account().sessionRevision > revision);
  await act(async () => { write.resolve({ ok: true }); await pending; });
  assert.equal(view.account().isLiked('one'), false);
  assert.equal(view.account().likesRevision, 0);
});

test('QQ login continuation shares pending locks and does not resume into another account', async t => {
  const view = await mount(t, 'qq');
  const resumed = deferred<{ ok: true }>();
  const writes: Array<[string, boolean, string | undefined]> = [];
  t.mock.method(accountApi, 'like', (id: string, like: boolean, _title: string, accountId?: string) => {
    writes.push([id, like, accountId]);
    return writes.length === 1 ? Promise.reject(new AccountError('scan again', 401, 80105)) : resumed.promise;
  });
  await act(async () => { await view.account().toggleLike('one', 'One'); });
  assert.equal(view.account().loginOpen, true);
  assert.equal(view.account().isLiked('one'), true);
  t.mock.method(accountApi, 'likes', async () => ({ ids: [] }));
  t.mock.method(accountApi, 'playlists', async () => ({ playlists: [playlist('qq', 2)] }));
  await act(async () => { view.account().onLoggedIn(profile('initial', 'qq')); });
  assert.equal(view.account().isLikePending('one'), true);
  await act(async () => { await view.account().toggleLike('one', 'One'); });
  assert.equal(writes.length, 2);
  await act(async () => { resumed.resolve({ ok: true }); });
  assert.deepEqual(writes, [['one', false, 'initial'], ['one', false, 'initial']]);
  assert.equal(view.account().likesRevision, 1);
  assert.equal(view.account().likesPending, false);
  assert.equal(view.account().isLiked('one'), false);
  assert.equal(view.account().likedPlaylist?.trackCount, 2);
  t.mock.method(accountApi, 'like', async () => { throw new AccountError('scan again', 401, 80105); });
  await act(async () => { await view.account().toggleLike('one', 'One'); });
  t.mock.method(accountApi, 'like', async () => { assert.fail('must not replay into another account'); });
  await act(async () => { view.account().onLoggedIn(profile('different', 'qq')); });
  assert.equal(view.account().profile?.id, 'different');
  assert.equal(view.account().likesPending, false);
});

test('LikeButton disables the pending song until its controlled request settles', async t => {
  const { AccountProvider, useAccount } = accountModule;
  const { LikeButton } = await import('./LikeButton');
  const view = await mount(t);
  const write = deferred<{ ok: true }>();
  t.mock.method(accountApi, 'like', () => write.promise);
  let account!: Account;
  function Probe() { account = useAccount(); return createElement(LikeButton, { songId: 'one', title: 'One', source: 'netease' }); }
  await act(async () => { view.root.update(createElement(AccountProvider, null, createElement(Probe))); });
  const button = () => view.root.root.findByType('button');
  assert.equal(button().props.disabled, false);
  let pending!: Promise<void>;
  await act(async () => { pending = account.toggleLike('one', 'One'); });
  assert.equal(button().props.disabled, true);
  await act(async () => { write.resolve({ ok: true }); await pending; });
  assert.equal(button().props.disabled, false);
});
