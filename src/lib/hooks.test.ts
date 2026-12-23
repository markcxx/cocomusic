import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { clearInfiniteListSnapshotCache, useInfiniteList, type InfiniteState, type Page } from './hooks.ts';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => clearInfiniteListSnapshotCache());

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('pagination reports errors, retries the same offset and prevents duplicate in-flight calls', async () => {
  let list!: InfiniteState<number>;
  let fail = true;
  const offsets: number[] = [];
  const load = async (offset: number) => {
    offsets.push(offset);
    if (offset && fail) throw new Error('network unavailable');
    return { items: offset ? [2] : [1], total: 2, hasMore: !offset };
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { list.loadMore(); list.loadMore(); });
    assert.deepEqual(offsets, [0, 1]);
    assert.deepEqual(list.items, [1]);
    assert.equal(list.hasMore, true);
    assert.match(list.error, /network unavailable/);
    fail = false;
    await act(async () => { list.retry(); });
    assert.deepEqual(offsets, [0, 1, 1]);
    assert.deepEqual(list.items, [1, 2]);
    assert.equal(list.error, '');
    assert.equal(list.hasMore, false);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('returning to the exact list shows its cached prefix while a background refresh replaces it atomically', async () => {
  let list!: InfiniteState<number>;
  const offsets: number[] = [];
  const replacement = deferred<Page<number>>();
  let refresh = false;
  const load = (offset: number) => {
    offsets.push(offset);
    if (!refresh) return Promise.resolve(offset === 0
      ? { items: [1, 2], total: 3, hasMore: true, nextOffset: 2 }
      : { items: [3], total: 3, hasMore: false, nextOffset: 3 });
    if (offset === 0) return replacement.promise;
    return Promise.resolve({ items: [20], total: 2, hasMore: false, nextOffset: 3 });
  };
  function Probe() { list = useInfiniteList('playlist:qq:42:false:session-1', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { await list.loadMore(); });
    assert.deepEqual(list.items, [1, 2, 3]);
    await act(async () => root.unmount());

    refresh = true;
    await act(async () => { root = create(createElement(Probe)); });
    assert.deepEqual(list.items, [1, 2, 3], 'cached rows are available immediately on return');
    assert.equal(list.loading, false);
    assert.equal(list.refreshing, true);
    await act(async () => {
      replacement.resolve({ items: [10], total: 2, hasMore: true, nextOffset: 2 });
    });
    assert.deepEqual(offsets, [0, 2, 0, 2]);
    assert.deepEqual(list.items, [10, 20], 'the replacement prefix publishes as one complete result');
    assert.equal(list.refreshing, false);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('snapshot cache is isolated by the complete list key', async () => {
  let list!: InfiniteState<number>;
  const blocked = deferred<Page<number>>();
  const loadOld = async () => ({ items: [7], total: 1, hasMore: false });
  function Probe({ name, load }: { name: string; load: (offset: number, signal: AbortSignal) => Promise<Page<number>> }) {
    list = useInfiniteList(name, load);
    return null;
  }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe, { name: 'playlist:qq:old:session-1', load: loadOld })); });
    assert.deepEqual(list.items, [7]);
    await act(async () => root.unmount());
    await act(async () => { root = create(createElement(Probe, { name: 'playlist:qq:new:session-1', load: () => blocked.promise })); });
    assert.deepEqual(list.items, []);
    assert.equal(list.loading, true);
    await act(async () => root.unmount());
  } finally { if (root) await act(async () => root.unmount()); }
});

test('expired snapshots are never shown and are refreshed from the network', async () => {
  let list!: InfiniteState<number>;
  const originalNow = Date.now;
  let now = 100_000;
  Date.now = () => now;
  let calls = 0;
  const pending = deferred<Page<number>>();
  const load = () => {
    calls += 1;
    return calls === 1 ? Promise.resolve({ items: [1], total: 1, hasMore: false }) : pending.promise;
  };
  function Probe() { list = useInfiniteList('short-ttl', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    assert.deepEqual(list.items, [1]);
    await act(async () => root.unmount());
    now += 15_001;
    await act(async () => { root = create(createElement(Probe)); });
    assert.deepEqual(list.items, []);
    assert.equal(list.loading, true);
    assert.equal(calls, 2);
    await act(async () => { pending.resolve({ items: [2], total: 1, hasMore: false }); });
    assert.deepEqual(list.items, [2]);
  } finally {
    Date.now = originalNow;
    if (root) await act(async () => root.unmount());
  }
});

test('snapshot cache evicts the least recently used list when its entry bound is reached', async () => {
  let list!: InfiniteState<number>;
  const blocked = deferred<Page<number>>();
  let list2Calls = 0;
  const load = (name: string) => () => {
    if (name === 'list-2' && ++list2Calls > 1) return blocked.promise;
    return Promise.resolve({ items: [Number(name.slice(5))], total: 1, hasMore: false });
  };
  function Probe({ name }: { name: string }) { list = useInfiniteList(name, load(name)); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe, { name: 'list-0' })); });
    assert.deepEqual(list.items, [0]);
    for (let index = 1; index <= 12; index += 1) {
      await act(async () => { root.update(createElement(Probe, { name: `list-${index}` })); });
      assert.deepEqual(list.items, [index]);
    }
    await act(async () => { root.update(createElement(Probe, { name: 'list-1' })); });
    assert.deepEqual(list.items, [1], 'access refreshes list-1 recency');
    await act(async () => { root.update(createElement(Probe, { name: 'list-13' })); });
    assert.deepEqual(list.items, [13]);
    await act(async () => { root.update(createElement(Probe, { name: 'list-2' })); });
    assert.deepEqual(list.items, [], 'the least recently used list was evicted rather than retained indefinitely');
    assert.equal(list.loading, true);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('local removals are included in the snapshot shown when the list is revisited', async () => {
  let list!: InfiniteState<number>;
  const replacement = deferred<Page<number>>();
  let revisit = false;
  const load = () => revisit ? replacement.promise : Promise.resolve({ items: [1, 2, 3], total: 3, hasMore: false });
  function Probe() { list = useInfiniteList('playlist:local:abc', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { list.removeWhere(item => item === 2); });
    assert.deepEqual(list.items, [1, 3]);
    await act(async () => root.unmount());
    revisit = true;
    await act(async () => { root = create(createElement(Probe)); });
    assert.deepEqual(list.items, [1, 3]);
    assert.equal(list.refreshing, true);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('changing the list or unmounting aborts an outstanding next-page request', async () => {
  let list!: InfiniteState<number>;
  let signal!: AbortSignal;
  let reject!: (error: Error) => void;
  const load = (offset: number, current: AbortSignal) => {
    if (!offset) return Promise.resolve({ items: [1], total: 2, hasMore: true });
    signal = current;
    return new Promise<{ items: number[]; total: number; hasMore: boolean }>((_, no) => { reject = no; });
  };
  function Probe({ name }: { name: string }) { list = useInfiniteList(name, load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe, { name: 'old' })); });
    await act(async () => { list.loadMore(); });
    await act(async () => { root.update(createElement(Probe, { name: 'new' })); });
    assert.equal(signal.aborted, true);
    await act(async () => reject(new Error('late failure')));
    assert.equal(list.error, '');
    await act(async () => { list.loadMore(); });
    await act(async () => root.unmount());
    assert.equal(signal.aborted, true);
    await act(async () => reject(new Error('unmounted')));
  } finally { if (root) await act(async () => root.unmount()); }
});

test('loadMore can be awaited across pages and uses upstream offsets instead of displayed counts', async () => {
  let list!: InfiniteState<number>;
  const next = deferred<Page<number>>();
  const offsets: number[] = [];
  const load = (offset: number) => {
    offsets.push(offset);
    if (!offset) return Promise.resolve({ items: [1, 2], total: 9, hasMore: true, nextOffset: 5 });
    if (offset === 5) return next.promise;
    return Promise.resolve({ items: [4], total: 9, hasMore: false });
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  let pending!: Promise<Page<number> | null>;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    assert.equal(list.nextOffset, 5);
    await act(async () => {
      pending = list.loadMore();
      assert.equal(list.loadMore(), pending);
    });
    assert.equal(list.loadingMore, true);
    assert.equal(list.refreshing, false);
    assert.deepEqual(list.items, [1, 2]);
    await act(async () => {
      next.resolve({ items: [3], total: 9, hasMore: true, nextOffset: 8 });
      assert.deepEqual(await pending, { items: [3], total: 9, hasMore: true, nextOffset: 8 });
      // This second call runs before React has rendered the first result.
      assert.deepEqual(await list.loadMore(), { items: [4], total: 9, hasMore: false, nextOffset: 9 });
    });
    assert.deepEqual(offsets, [0, 5, 8]);
    assert.deepEqual(list.items, [1, 2, 3, 4]);
    assert.equal(list.nextOffset, 9);
    assert.equal(list.loadingMore, false);
    assert.equal(list.refreshing, false);
    assert.equal(await list.loadMore(), null);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('removing loaded items adjusts the upstream cursor while preserving omitted slots', async () => {
  let list!: InfiniteState<number>;
  const offsets: number[] = [];
  const load = async (offset: number) => {
    offsets.push(offset);
    return offset
      ? { items: [40], total: 9, hasMore: false, nextOffset: 8 }
      : { items: [10, 20, 30], total: 10, hasMore: true, nextOffset: 6 };
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { list.removeWhere(item => item === 20); });
    assert.deepEqual(list.items, [10, 30]);
    assert.equal(list.total, 9);
    assert.equal(list.nextOffset, 5);
    await act(async () => { await list.loadMore(); });
    assert.deepEqual(offsets, [0, 5]);
    assert.deepEqual(list.items, [10, 30, 40]);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('removing a row cancels an in-flight page and ignores its late result', async () => {
  let list!: InfiniteState<number>;
  const stale = deferred<Page<number>>();
  const offsets: number[] = [];
  let signal!: AbortSignal;
  const load = (offset: number, current: AbortSignal) => {
    offsets.push(offset);
    if (!offset) return Promise.resolve({ items: [1, 2, 3], total: 5, hasMore: true });
    if (offset === 3) { signal = current; return stale.promise; }
    return Promise.resolve({ items: [4, 5], total: 4, hasMore: false });
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  let pending!: Promise<Page<number> | null>;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { pending = list.loadMore(); });
    await act(async () => { list.removeWhere(item => item === 2); });
    assert.equal(signal.aborted, true);
    assert.equal(list.loadingMore, false);
    assert.equal(list.nextOffset, 2);
    await act(async () => {
      stale.resolve({ items: [99], total: 99, hasMore: true });
      assert.equal(await pending, null);
      await list.loadMore();
    });
    assert.deepEqual(offsets, [0, 3, 2]);
    assert.deepEqual(list.items, [1, 3, 4, 5]);
    assert.equal(list.total, 4);
    assert.equal(list.error, '');
  } finally { if (root) await act(async () => root.unmount()); }
});

test('refresh keeps the loaded prefix visible until its replacement is complete', async () => {
  let list!: InfiniteState<number>;
  let refreshing = false;
  const tail = deferred<Page<number>>();
  const offsets: number[] = [];
  const load = (offset: number) => {
    offsets.push(offset);
    if (!refreshing) return Promise.resolve({ items: offset ? [3, 4] : [1, 2], total: 8, hasMore: true, nextOffset: offset + 3 });
    return offset ? tail.promise : Promise.resolve({ items: [10], total: 7, hasMore: true, nextOffset: 3 });
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  let pending!: Promise<void>;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { await list.loadMore(); });
    assert.equal(list.nextOffset, 6);
    refreshing = true;
    await act(async () => { pending = list.refresh(); });
    assert.deepEqual(list.items, [1, 2, 3, 4]);
    assert.equal(list.loading, false);
    assert.equal(list.loadingMore, true);
    assert.equal(list.refreshing, true);
    assert.equal(await list.loadMore(), null);
    await act(async () => {
      tail.resolve({ items: [20, 30], total: 7, hasMore: true, nextOffset: 6 });
      await pending;
    });
    assert.deepEqual(offsets, [0, 3, 0, 3]);
    assert.deepEqual(list.items, [10, 20, 30]);
    assert.equal(list.nextOffset, 6);
    assert.equal(list.total, 7);
    assert.equal(list.loadingMore, false);
    assert.equal(list.refreshing, false);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('refresh errors preserve old rows and retry the same prefix atomically', async () => {
  let list!: InfiniteState<number>;
  let refreshing = false;
  let failing = true;
  const offsets: number[] = [];
  const load = async (offset: number) => {
    offsets.push(offset);
    if (refreshing && offset && failing) throw new Error('refresh offline');
    return { items: [offset + (refreshing ? 10 : 1)], total: 4, hasMore: true };
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { await list.loadMore(); });
    refreshing = true;
    await act(async () => { await list.refresh(); });
    assert.deepEqual(list.items, [1, 2]);
    assert.equal(list.nextOffset, 2);
    assert.match(list.error, /refresh offline/);
    assert.equal(list.refreshing, false);
    assert.equal(await list.loadMore(), null);
    failing = false;
    await act(async () => { list.retry(); });
    assert.deepEqual(offsets, [0, 1, 0, 1, 0, 1]);
    assert.deepEqual(list.items, [10, 11]);
    assert.equal(list.error, '');
    assert.equal(list.refreshing, false);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('refresh can shrink the loaded prefix when the collection ends earlier', async () => {
  let list!: InfiniteState<number>;
  let refreshing = false;
  const offsets: number[] = [];
  const load = async (offset: number) => {
    offsets.push(offset);
    return refreshing
      ? { items: [7], total: 1, hasMore: false }
      : { items: [offset + 1, offset + 2], total: 8, hasMore: true };
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { await list.loadMore(); });
    refreshing = true;
    await act(async () => { await list.refresh(); });
    assert.deepEqual(offsets, [0, 2, 0]);
    assert.deepEqual(list.items, [7]);
    assert.equal(list.total, 1);
    assert.equal(list.nextOffset, 1);
    assert.equal(list.hasMore, false);
    assert.equal(await list.loadMore(), null);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('a refresh page that cannot reach the old depth fails without losing old rows', async () => {
  let list!: InfiniteState<number>;
  let refreshing = false;
  let calls = 0;
  const load = async () => {
    calls += 1;
    return refreshing
      ? { items: [], total: 3, hasMore: true, nextOffset: 0 }
      : { items: [1, 2], total: 3, hasMore: true, nextOffset: 2 };
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    refreshing = true;
    await act(async () => { await list.refresh(); });
    assert.equal(calls, 2);
    assert.deepEqual(list.items, [1, 2]);
    assert.equal(list.nextOffset, 2);
    assert.match(list.error, /分页没有继续前进/);
    assert.equal(list.loadingMore, false);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('a new refresh supersedes both in-flight pagination and earlier refreshes', async () => {
  let list!: InfiniteState<number>;
  const page = deferred<Page<number>>();
  const firstRefresh = deferred<Page<number>>();
  let calls = 0;
  const signals: AbortSignal[] = [];
  const load = (_offset: number, signal: AbortSignal) => {
    signals.push(signal);
    calls += 1;
    if (calls === 2) return page.promise;
    if (calls === 3) return firstRefresh.promise;
    return Promise.resolve({ items: [calls], total: 3, hasMore: true });
  };
  function Probe() { list = useInfiniteList('songs', load); return null; }
  let root!: ReactTestRenderer;
  let pendingPage!: Promise<Page<number> | null>;
  let pendingRefresh!: Promise<void>;
  try {
    await act(async () => { root = create(createElement(Probe)); });
    await act(async () => { pendingPage = list.loadMore(); });
    await act(async () => { pendingRefresh = list.refresh(); });
    assert.equal(signals[1].aborted, true);
    assert.equal(list.refreshing, true);
    await act(async () => { await list.refresh(); });
    assert.equal(signals[2].aborted, true);
    assert.deepEqual(list.items, [4]);
    assert.equal(list.refreshing, false);
    await act(async () => {
      page.resolve({ items: [99], total: 99, hasMore: false });
      firstRefresh.resolve({ items: [88], total: 88, hasMore: false });
      assert.equal(await pendingPage, null);
      await pendingRefresh;
    });
    assert.deepEqual(list.items, [4]);
    assert.equal(list.total, 3);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('pausing retains loaded rows, cancels reads and needs an explicit refresh after resume', async () => {
  let list!: InfiniteState<number>;
  const page = deferred<Page<number>>();
  const offsets: number[] = [];
  let signal!: AbortSignal;
  const load = (offset: number, current: AbortSignal) => {
    offsets.push(offset);
    if (!offset) return Promise.resolve({ items: [offsets.length], total: 3, hasMore: true });
    signal = current;
    return page.promise;
  };
  function Probe({ paused }: { paused: boolean }) { list = useInfiniteList('songs', load, paused); return null; }
  let root!: ReactTestRenderer;
  let pending!: Promise<Page<number> | null>;
  try {
    await act(async () => { root = create(createElement(Probe, { paused: false })); });
    await act(async () => { pending = list.loadMore(); });
    await act(async () => { root.update(createElement(Probe, { paused: true })); });
    assert.equal(signal.aborted, true);
    assert.deepEqual(list.items, [1]);
    assert.equal(list.loading, false);
    assert.equal(list.loadingMore, false);
    assert.equal(list.refreshing, false);
    await act(async () => {
      assert.equal(await list.loadMore(), null);
      await list.refresh();
      page.resolve({ items: [99], total: 99, hasMore: false });
      assert.equal(await pending, null);
    });
    await act(async () => { root.update(createElement(Probe, { paused: false })); });
    assert.deepEqual(offsets, [0, 1]);
    assert.deepEqual(list.items, [1]);
    await act(async () => { await list.refresh(); });
    assert.deepEqual(offsets, [0, 1, 0]);
    assert.deepEqual(list.items, [3]);
  } finally { if (root) await act(async () => root.unmount()); }
});

test('pausing or locally changing rows cancels a refresh and clears only its refresh status', async () => {
  for (const action of ['pause', 'remove', 'prepend'] as const) {
    let list!: InfiniteState<number>;
    const stale = deferred<Page<number>>();
    let calls = 0;
    let signal!: AbortSignal;
    const load = (_offset: number, current: AbortSignal) => {
      calls += 1;
      signal = current;
      return calls === 1 ? Promise.resolve({ items: [1, 2], total: 4, hasMore: true }) : stale.promise;
    };
    function Probe({ paused }: { paused: boolean }) { list = useInfiniteList('songs', load, paused); return null; }
    let root!: ReactTestRenderer;
    let pending!: Promise<void>;
    try {
      await act(async () => { root = create(createElement(Probe, { paused: false })); });
      await act(async () => { pending = list.refresh(); });
      assert.equal(list.refreshing, true);
      assert.equal(list.loading, false);
      assert.deepEqual(list.items, [1, 2]);
      await act(async () => {
        if (action === 'pause') root.update(createElement(Probe, { paused: true }));
        else if (action === 'remove') list.removeWhere(item => item === 1);
        else list.prepend([0]);
      });
      assert.equal(signal.aborted, true);
      assert.equal(list.refreshing, false);
      assert.equal(list.loadingMore, false);
      const expected = action === 'pause' ? [1, 2] : action === 'remove' ? [2] : [0, 1, 2];
      assert.deepEqual(list.items, expected);
      await act(async () => { stale.resolve({ items: [99], total: 1, hasMore: false }); await pending; });
      assert.equal(list.refreshing, false);
      assert.deepEqual(list.items, expected);
      if (action === 'pause') {
        await act(async () => root.update(createElement(Probe, { paused: false })));
        assert.equal(list.refreshing, false);
        assert.equal(calls, 2);
      }
    } finally { if (root) await act(async () => root.unmount()); }
  }
});

test('an initial load skipped or cancelled by pause resumes without exposing a stale key', async () => {
  let list!: InfiniteState<number>;
  const stale = deferred<Page<number>>();
  let calls = 0;
  let signal!: AbortSignal;
  const load = (_offset: number, current: AbortSignal) => {
    calls += 1;
    signal = current;
    return calls === 1 ? stale.promise : Promise.resolve({ items: [calls], total: 1, hasMore: false });
  };
  function Probe({ name, paused }: { name: string; paused: boolean }) { list = useInfiniteList(name, load, paused); return null; }
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe, { name: 'old', paused: true })); });
    assert.equal(calls, 0);
    assert.equal(list.loading, true);
    await act(async () => { root.update(createElement(Probe, { name: 'old', paused: false })); });
    await act(async () => { root.update(createElement(Probe, { name: 'new', paused: true })); });
    assert.equal(signal.aborted, true);
    await act(async () => { stale.resolve({ items: [99], total: 99, hasMore: false }); });
    assert.deepEqual(list.items, []);
    assert.equal(list.loading, true);
    await act(async () => { root.update(createElement(Probe, { name: 'new', paused: false })); });
    assert.equal(calls, 2);
    assert.deepEqual(list.items, [2]);
    assert.equal(list.loading, false);
  } finally { if (root) await act(async () => root.unmount()); }
});
