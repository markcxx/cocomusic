import { useLayoutEffect, useRef, useState } from 'react';
import { useScrollArea } from '@/components/scroll';
import type { Track } from '@/types/music';
import {
  anchorForUpdate, firstVisibleIndex, revealIndexForRequest, rowHeightFromRect, scrollScale, scrollTopForRow,
  stickyInset, type SongScrollSnapshot,
} from './song-window-geometry';

const SHORT_LIST = 40;
const BUFFER = 8;
export type SongReveal = { trackId: string; request: number };

/** Window fixed-height rows, with one-shot reveals and opt-in refresh anchoring. */
export function useSongWindow(tracks: readonly Pick<Track, 'id'>[], { preserveScrollKey, reveal }: {
  preserveScrollKey?: string;
  reveal?: SongReveal;
} = {}) {
  const body = useRef<HTMLDivElement>(null);
  const { scrollTo } = useScrollArea();
  const count = tracks.length;
  const virtual = count > SHORT_LIST;
  const [range, setRange] = useState({ start: 0, end: SHORT_LIST });
  const previous = useRef<SongScrollSnapshot | null>(null);
  const consumedReveal = useRef<number | undefined>(undefined);
  const revealRequest = reveal?.request;
  const revealTrackId = reveal?.trackId;

  useLayoutEffect(() => {
    const rows = body.current;
    const root = rows?.closest<HTMLElement>('[data-scroll-root]');
    if (!rows || !root || !count) { previous.current = null; return; }
    const ids = tracks.map(track => track.id);
    const stickyBars = Array.from(root.querySelectorAll<HTMLElement>('[data-sticky-bar]'));

    const geometry = () => {
      const viewport = root.getBoundingClientRect();
      const bounds = rows.getBoundingClientRect();
      const scale = scrollScale(viewport.height, root.offsetHeight);
      const top = viewport.top + root.clientTop * scale;
      const bottom = top + root.clientHeight * scale;
      const height = rowHeightFromRect(bounds.height, count);
      let inset = 0;
      let revealInset = 0;
      for (const bar of stickyBars) {
        // A toolbar after this table must not affect its reveal position.
        if (!(bar.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const rect = bar.getBoundingClientRect();
        inset = Math.max(inset, stickyInset(top, bottom, rect.top, rect.bottom));
        // A bar below the viewport at rest will become sticky after reveal.
        revealInset = Math.max(revealInset, Math.min(bottom - top, rect.height));
      }
      return { bounds, scale, top, bottom, height, inset, revealInset };
    };

    const jump = (index: number, offset: number | undefined) => {
      const g = geometry();
      // A shortened list may have just clamped scrollTop and temporarily
      // unstuck the toolbar; reserve its height for the destination too.
      const inset = g.revealInset;
      const targetOffset = offset === undefined
        ? Math.max(0, (g.bottom - g.top - inset - g.height) / 2)
        : offset * g.scale;
      if (!g.height) return false;
      scrollTo(scrollTopForRow({
        rootTop: g.top, rootScrollTop: root.scrollTop,
        maxScrollTop: root.scrollHeight - root.clientHeight,
        rowsTop: g.bounds.top, index, rowHeight: g.height,
        inset, offset: targetOffset, scale: g.scale,
      }), false);
      return true;
    };

    const before = previous.current;
    const revealIndex = revealIndexForRequest(ids, revealTrackId === undefined || revealRequest === undefined
      ? undefined : { trackId: revealTrackId, request: revealRequest }, consumedReveal.current);
    if (revealIndex !== null) {
      if (jump(revealIndex, undefined)) consumedReveal.current = revealRequest;
    } else {
      const anchor = anchorForUpdate(before, ids, preserveScrollKey);
      if (anchor) jump(anchor.index, anchor.offset);
    }

    const measure = () => {
      const g = geometry();
      if (!g.height) return;
      const start = Math.min(count, Math.max(0, firstVisibleIndex(g.top, g.bounds.top, g.height, g.inset) - BUFFER));
      const end = Math.min(count, Math.max(start, Math.ceil((g.bottom - g.bounds.top) / g.height) + BUFFER));
      setRange(current => current.start === start && current.end === end ? current : { start, end });
      const visibleTop = g.top + g.inset;
      const index = Math.min(count - 1, firstVisibleIndex(g.top, g.bounds.top, g.height, g.inset));
      const anchor = g.bounds.top <= visibleTop && g.bounds.bottom > visibleTop
        ? { trackId: ids[index], index, offset: (g.bounds.top + index * g.height - visibleTop) / g.scale }
        : null;
      previous.current = { key: preserveScrollKey, ids, anchor };
    };

    let pendingFrame = 0;
    const scheduleMeasure = () => {
      if (pendingFrame) return;
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = 0;
        measure();
      });
    };

    measure();
    root.addEventListener('scroll', scheduleMeasure, { passive: true });
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(root);
    observer.observe(rows);
    if (root.firstElementChild) observer.observe(root.firstElementChild);
    return () => {
      root.removeEventListener('scroll', scheduleMeasure);
      observer.disconnect();
      if (pendingFrame) cancelAnimationFrame(pendingFrame);
    };
  }, [count, tracks, preserveScrollKey, revealRequest, revealTrackId, scrollTo]);

  return {
    body, virtual,
    start: virtual ? Math.min(range.start, count) : 0,
    end: virtual ? Math.min(range.end, count) : count,
  };
}
