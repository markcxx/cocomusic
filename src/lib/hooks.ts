'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLatest } from './use-latest';

export function useDebounced<T>(value: T, delayMs: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export type InfiniteState<T> = {
  items: T[];
  total: number;
  /** Upstream offset, which can exceed items.length when a page omits rows. */
  nextOffset: number;
  loading: boolean;
  loadingMore: boolean;
  /** Revalidating existing rows; distinct from appending another page. */
  readonly refreshing: boolean;
  error: string;
  hasMore: boolean;
  /** Reuses in-flight pagination; resolves null when blocked, cancelled or failed. */
  loadMore: () => Promise<Page<T> | null>;
  /** Revalidate the loaded prefix without clearing the rows already on screen. */
  refresh: () => Promise<void>;
  retry: () => void;
  /** Drop loaded items locally (e.g. after removing tracks from a playlist). */
  removeWhere: (predicate: (item: T) => boolean) => void;
  /** Patch loaded items locally (e.g. a toggled like). */
  updateWhere: (predicate: (item: T) => boolean, update: (item: T) => T) => void;
  /** Put items first and count them in the total (e.g. a comment just posted). */
  prepend: (items: T[]) => void;
};

export type Page<T> = { items: T[]; total: number; hasMore: boolean; nextOffset?: number };
type ResolvedPage<T> = Page<T> & { nextOffset: number };
type State<T> = ResolvedPage<T> & { request: string; loadingMore: boolean; readonly refreshing: boolean; error: string; retry?: 'more' | 'refresh' };
type Request<T> = { request: string; controller: AbortController; promise?: Promise<Page<T> | null> };
type ListSnapshot<T> = Pick<State<T>, 'items' | 'total' | 'nextOffset' | 'hasMore' | 'request'> & { storedAt: number };

const LIST_SNAPSHOT_TTL_MS = 15_000;
const LIST_SNAPSHOT_MAX_ENTRIES = 12;
const LIST_SNAPSHOT_MAX_ITEMS = 6_000;
const LIST_SNAPSHOT_MAX_ITEMS_PER_ENTRY = 2_000;

/** Small stale-while-revalidate cache for a few recently visited paged lists. */
class ListSnapshotCache<T> {
  private readonly entries = new Map<string, ListSnapshot<T>>();

  get(request: string, now = Date.now()): ListSnapshot<T> | undefined {
    const entry = this.entries.get(request);
    if (!entry) return undefined;
    if (now - entry.storedAt >= LIST_SNAPSHOT_TTL_MS) {
      this.entries.delete(request);
      return undefined;
    }
    this.entries.delete(request);
    this.entries.set(request, entry);
    return entry;
  }

  peek(request: string, now = Date.now()): ListSnapshot<T> | undefined {
    const entry = this.entries.get(request);
    return entry && now - entry.storedAt < LIST_SNAPSHOT_TTL_MS ? entry : undefined;
  }

  set(snapshot: Omit<ListSnapshot<T>, 'storedAt'>, now = Date.now()): void {
    this.entries.delete(snapshot.request);
    if (snapshot.items.length <= LIST_SNAPSHOT_MAX_ITEMS_PER_ENTRY) {
      this.entries.set(snapshot.request, { ...snapshot, items: snapshot.items.slice(), storedAt: now });
    }
    let itemCount = [...this.entries.values()].reduce((total, entry) => total + entry.items.length, 0);
    while (this.entries.size > LIST_SNAPSHOT_MAX_ENTRIES || itemCount > LIST_SNAPSHOT_MAX_ITEMS) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      itemCount -= this.entries.get(oldestKey)?.items.length ?? 0;
      this.entries.delete(oldestKey);
    }
  }

  clear(): void { this.entries.clear(); }
}

const listSnapshotCache = new ListSnapshotCache<unknown>();

/** Test and app shutdown hook; normal mutations update their exact cached snapshot. */
export function clearInfiniteListSnapshotCache(): void { listSnapshotCache.clear(); }

function resolvePage<T>(page: Page<T>, offset: number): ResolvedPage<T> {
  const nextOffset = page.nextOffset ?? offset + page.items.length;
  if (!Number.isSafeInteger(nextOffset) || nextOffset < offset) throw new Error('分页位置无效，请重试');
  if (page.hasMore && nextOffset <= offset) throw new Error('分页没有继续前进，请重试');
  return { ...page, nextOffset };
}

/**
 * Offset-paged list keyed by `key`. Changing the key resets and reloads;
 * `loadMore` appends the next page, sharing an in-flight page with its callers.
 * Pausing cancels reads while retaining the loaded prefix; resuming only
 * restarts an unfinished initial load. Call `refresh` to revalidate old rows.
 */
export function useInfiniteList<T>(key: string, loadPage: (offset: number, signal: AbortSignal) => Promise<Page<T>>, paused = false): InfiniteState<T> {
  const [revision, setRevision] = useState(0);
  const request = `${key}#${revision}`;
  const [state, setState] = useState<State<T> | null>(null);
  const loader = useLatest(loadPage);
  const latestRef = useLatest({ request, paused });
  // Commit here as well as to React so callers can await several pages without
  // waiting for a render between them. Every writer runs in an effect/handler.
  const snapshot = useRef<State<T> | null>(null);
  const pending = useRef<Request<T> | null>(null);
  const needsRefresh = useRef<string | null>(null);
  const publish = useCallback((next: State<T>) => { snapshot.current = next; setState(next); }, []);
  const cacheSnapshot = useCallback((value: Pick<State<T>, 'items' | 'total' | 'nextOffset' | 'hasMore' | 'request'>) => {
    listSnapshotCache.set(value as ListSnapshot<unknown>);
  }, []);
  const cancel = useCallback(() => {
    pending.current?.controller.abort();
    pending.current = null;
  }, []);
  const current = useCallback((read: Request<T>) => pending.current === read
    && !read.controller.signal.aborted && latestRef.current.request === read.request && !latestRef.current.paused, [latestRef]);

  const refresh = useCallback(async () => {
    const active = latestRef.current;
    if (active.paused) return;
    cancel();
    const before = snapshot.current?.request === active.request ? snapshot.current : null;
    const depth = before?.nextOffset ?? 0;
    const read = { request: active.request, controller: new AbortController() };
    pending.current = read;
    if (before) publish({ ...before, loadingMore: true, refreshing: true, error: '', retry: undefined });
    try {
      const items: T[] = [];
      let offset = 0;
      let page: ResolvedPage<T>;
      do {
        const result = await loader.current(offset, read.controller.signal);
        if (!current(read)) return;
        page = resolvePage(result, offset);
        items.push(...page.items);
        offset = page.nextOffset;
      } while (page.hasMore && offset < depth);
      publish({ ...page, items, request: active.request, loadingMore: false, refreshing: false, error: '' });
      cacheSnapshot({ ...page, items, request: active.request });
      if (needsRefresh.current === active.request) needsRefresh.current = null;
    } catch (error) {
      if (!current(read)) return;
      publish({
        ...(before ?? { items: [], total: 0, nextOffset: 0, hasMore: false, request: active.request }),
        loadingMore: false, refreshing: false, error: error instanceof Error ? error.message : '加载失败', retry: 'refresh',
      });
    } finally {
      if (pending.current === read) pending.current = null;
    }
  }, [cacheSnapshot, cancel, current, latestRef, loader, publish]);

  useEffect(() => {
    cancel();
    let before = snapshot.current?.request === request ? snapshot.current : null;
    if (!before) {
      const cached = listSnapshotCache.get(request) as ListSnapshot<T> | undefined;
      before = cached ? {
        ...cached, loadingMore: false, refreshing: false, error: '',
      } : null;
      snapshot.current = before;
      needsRefresh.current = before ? request : null;
    }
    if (paused) {
      if (before && (before.loadingMore || before.refreshing)) publish({ ...before, loadingMore: false, refreshing: false });
    } else if (!before || needsRefresh.current === request) {
      needsRefresh.current = null;
      void refresh();
    }
    return cancel;
  }, [request, paused, cancel, publish, refresh]);

  const loadMore = useCallback((): Promise<Page<T> | null> => {
    const active = latestRef.current;
    const before = snapshot.current;
    if (active.paused || !before || before.request !== active.request || !before.hasMore || before.retry === 'refresh') return Promise.resolve(null);
    if (pending.current) return pending.current.request === active.request && pending.current.promise ? pending.current.promise : Promise.resolve(null);
    const read: Request<T> = { request: active.request, controller: new AbortController() };
    pending.current = read;
    publish({ ...before, loadingMore: true, refreshing: false, error: '', retry: undefined });
    read.promise = (async () => {
      try {
        const result = await loader.current(before.nextOffset, read.controller.signal);
        if (!current(read)) return null;
        const page = resolvePage(result, before.nextOffset);
        const previous = snapshot.current!;
        const next = { ...previous, ...page, items: [...previous.items, ...page.items], loadingMore: false, refreshing: false, error: '', retry: undefined };
        publish(next);
        cacheSnapshot(next);
        return page;
      } catch (error) {
        if (current(read)) publish({ ...snapshot.current!, loadingMore: false, refreshing: false, error: error instanceof Error ? error.message : '加载更多失败，请重试', retry: 'more' });
        return null;
      } finally {
        if (pending.current === read) pending.current = null;
      }
    })();
    return read.promise;
  }, [cacheSnapshot, current, latestRef, loader, publish]);

  const retry = useCallback(() => {
    if (latestRef.current.paused) return;
    const before = snapshot.current;
    if (before?.request === latestRef.current.request && before.retry === 'refresh') void refresh();
    else if (before?.request === latestRef.current.request && before.error && before.retry === 'more') void loadMore();
    else setRevision(value => value + 1);
  }, [latestRef, loadMore, refresh]);
  const removeWhere = useCallback((predicate: (item: T) => boolean) => {
    const before = snapshot.current;
    if (!before || before.request !== latestRef.current.request) return;
    const items = before.items.filter(item => !predicate(item));
    const removed = before.items.length - items.length;
    if (!removed) return;
    cancel();
    const next = { ...before, items, total: Math.max(0, before.total - removed), nextOffset: Math.max(0, before.nextOffset - removed), loadingMore: false, refreshing: false };
    publish(next);
    cacheSnapshot(next);
  }, [cacheSnapshot, cancel, latestRef, publish]);
  const updateWhere = useCallback((predicate: (item: T) => boolean, update: (item: T) => T) => {
    const before = snapshot.current;
    if (before?.request === latestRef.current.request) {
      const next = { ...before, items: before.items.map(item => predicate(item) ? update(item) : item) };
      publish(next);
      cacheSnapshot(next);
    }
  }, [cacheSnapshot, latestRef, publish]);
  const prepend = useCallback((items: T[]) => {
    const before = snapshot.current;
    if (!items.length || !before || before.request !== latestRef.current.request) return;
    cancel();
    const next = { ...before, items: [...items, ...before.items], total: before.total + items.length, nextOffset: before.nextOffset + items.length, loadingMore: false, refreshing: false };
    publish(next);
    cacheSnapshot(next);
  }, [cacheSnapshot, cancel, latestRef, publish]);

  const cached = listSnapshotCache.peek(request) as ListSnapshot<T> | undefined;
  const visible = state?.request === request ? state : cached ? { ...cached, loadingMore: false, refreshing: false, error: '' } : null;
  return {
    items: visible?.items ?? [],
    total: visible?.total ?? 0,
    nextOffset: visible?.nextOffset ?? 0,
    hasMore: visible?.hasMore ?? false,
    loadingMore: visible?.loadingMore ?? false,
    refreshing: visible?.refreshing ?? false,
    error: visible?.error ?? '',
    loading: !visible,
    loadMore,
    refresh,
    retry,
    removeWhere,
    updateWhere,
    prepend,
  };
}

/** Calls `onReach` whenever the returned ref's element nears the scroll viewport. */
export function useReachEnd(onReach: () => void, deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useLatest(onReach);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const root = node.closest<HTMLElement>('[data-scroll-root]');
    const observer = new IntersectionObserver(entries => { if (entries[0]?.isIntersecting) callback.current(); }, { root, rootMargin: '500px' });
    observer.observe(node);
    return () => observer.disconnect();
    // `deps` re-arm the observer when the list grows (the sentinel may still be in view).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}
