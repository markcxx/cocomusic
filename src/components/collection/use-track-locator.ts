'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/toast';
import { useReachEnd, type InfiniteState } from '@/lib/hooks';
import { useLatest } from '@/lib/use-latest';
import type { Track } from '@/types/music';

type LocateList = Pick<InfiniteState<Track>, 'items' | 'nextOffset' | 'hasMore' | 'loadMore'>;

/** An unavailable page advances the raw cursor without adding visible rows. */
export function useCollectionEnd(list: LocateList, blocked: boolean) {
  return useReachEnd(() => {
    if (!blocked && list.hasMore) void list.loadMore();
  }, [list.nextOffset, list.items.length, list.hasMore, blocked]);
}

/** Find through the existing paginator; only reveal after the target is loaded. */
export function useTrackLocator({ scope, track, list, blocked = false, onFound }: {
  scope: string;
  track: Track;
  list: LocateList;
  blocked?: boolean;
  onFound: () => void;
}) {
  const latest = useLatest({ scope, track, list, blocked, onFound });
  const pending = useRef<object | null>(null);
  const sequence = useRef(0);
  const resetToken = useRef<object | null>(null);
  const [search, setSearch] = useState<{ scope: string; trackId: string } | null>(null);
  const [requestActive, setRequestActive] = useState(false);
  const [found, setFound] = useState<{ scope: string; trackId: string; request: number }>();

  useEffect(() => {
    // Invalidate async work when its view identity changes. Defer the state
    // reset until after the effect so React does not cascade a render from the
    // effect body, and let a new locate request supersede that reset.
    const token = {};
    resetToken.current = token;
    pending.current = null;
    queueMicrotask(() => {
      if (resetToken.current === token && !pending.current) {
        setRequestActive(false);
        setSearch(null);
        setFound(undefined);
      }
    });
    return () => {
      if (resetToken.current === token) resetToken.current = null;
      pending.current = null;
    };
  }, [scope, track.id, blocked]);

  const locate = useCallback(async () => {
    const initial = latest.current;
    if (initial.blocked || pending.current || (!initial.track.songId && !initial.track.localId)) return;
    const token = {};
    pending.current = token;
    setRequestActive(true);
    resetToken.current = token;
    setSearch({ scope: initial.scope, trackId: initial.track.id });
    const current = () => pending.current === token && !latest.current.blocked
      && latest.current.scope === initial.scope && latest.current.track.id === initial.track.id;
    const reveal = () => {
      latest.current.onFound();
      setFound({ scope: initial.scope, trackId: initial.track.id, request: ++sequence.current });
    };
    try {
      if (initial.list.items.some(item => item.id === initial.track.id)) { reveal(); return; }
      let more = initial.list.hasMore;
      let offset = initial.list.nextOffset;
      // Bound requests even if an upstream returns repeating pages with new offsets.
      for (let pages = 0; more; pages += 1) {
        if (pages >= 1000) throw new Error('列表过大，暂时无法完成定位');
        const page = await initial.list.loadMore();
        if (!current()) return;
        if (!page) throw new Error('歌曲列表暂时无法继续加载，请稍后重试定位');
        if (page.items.some(item => item.id === initial.track.id)) { reveal(); return; }
        more = page.hasMore;
        const next = page.nextOffset ?? offset + page.items.length;
        if (more && next <= offset) throw new Error('列表分页没有继续前进，请重试');
        offset = next;
      }
      if (current()) toast.info('当前播放歌曲不在此列表中');
    } catch (error) {
      if (current()) toast.error(error instanceof Error ? error.message : '定位失败，请重试');
    } finally {
      if (pending.current === token) { pending.current = null; setRequestActive(false); setSearch(null); }
    }
  }, [latest]);
  const clearReveal = useCallback(() => {
    // Leave the shared page read running, but discard this view's locate.
    pending.current = null;
    setRequestActive(false);
    resetToken.current = null;
    setSearch(null);
    setFound(undefined);
  }, []);

  return {
    locate,
    clearReveal,
    locating: Boolean(requestActive && !blocked && search?.scope === scope && search.trackId === track.id),
    reveal: !blocked && found?.scope === scope && found.trackId === track.id ? found : undefined,
  };
}
