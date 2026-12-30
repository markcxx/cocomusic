'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { GripVertical, HardDrive, ListMusic, ListPlus, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Cover } from '@/components/common/Cover';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import { Equalizer } from '@/components/music/Equalizer';
import { CreateLocalPlaylistDialog, type LocalPlaylistDraft } from '@/components/playlists/LocalPlaylistDialogs';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useLatest } from '@/lib/use-latest';
import type { Track } from '@/types/music';
import { formatTime, usePlayer } from './player-store';
import styles from './QueuePanel.module.css';
import { captureQueueAnchor, getQueueWindow, QUEUE_ROW_HEIGHT, QUEUE_ROW_PITCH, queueIndexAtPointer, QUEUE_VIRTUALIZE_AT, resolveQueueAnchor, shouldAutoCenterQueue } from './queue-window';

const dateLabel = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });

type QueueRowProps = { item: Track; current: boolean; playing: boolean; onPlay: () => void; onRemove: () => void; onMove: (toIndex: number) => void; onHandlePointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void };

function QueueRowBody({ item, current, playing, onPlay, onRemove, onMove, onHandlePointerDown, queueIndex }: QueueRowProps & { queueIndex: number }) {
  return (
    <div className={cn(styles.row, current && styles.current)} data-current={current || undefined}>
      {/* Drag only from the handle, so the list still scrolls and clicks still play. */}
      <button
        type="button"
        className={styles.grip}
        aria-label={`调整${item.title}顺序`}
        data-tooltip="按方向键调整顺序"
        onPointerDown={onHandlePointerDown}
        onKeyDown={event => {
          if (event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); onMove(Math.max(0, queueIndex - 1)); }
          else if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); onMove(queueIndex + 1); }
          else if (event.key === 'Home') { event.preventDefault(); event.stopPropagation(); onMove(0); }
          else if (event.key === 'End') { event.preventDefault(); event.stopPropagation(); onMove(Number.MAX_SAFE_INTEGER); }
        }}
      >
        <GripVertical size={14} strokeWidth={1.6} />
      </button>
      <div
        className={styles.main}
        onClick={event => {
          if ((event.target as HTMLElement).closest('button') || window.getSelection()?.toString()) return;
          onPlay();
        }}
      >
        <button type="button" className={styles.thumb} onClick={onPlay} aria-label={`播放${item.title}`} aria-current={current || undefined}>
          <Cover seed={item.coverSeed} src={item.cover} size={36} radius={6} />
          {current && playing && <span className={styles.thumbEq}><Equalizer /></span>}
        </button>
        <span className={styles.names}>
          <span className={styles.titleLine}>
            <button
              type="button"
              className={styles.titleAction}
              data-queue-title-action
              onClick={event => {
                if (event.detail > 0 && window.getSelection()?.toString()) return;
                onPlay();
              }}
              aria-label={'播放' + item.title}
            >
              <strong>{item.title}</strong>
            </button>
            <TrackTitleCopy title={item.title} />
          </span>
          <span className={styles.artist}>
            {item.localId && <HardDrive size={11} strokeWidth={1.8} className={styles.localMark} aria-label="本地" />}{item.artist}
          </span>
        </span>
        <span className={styles.duration}>{item.duration ? formatTime(item.duration) : ''}</span>
      </div>
      <span className={styles.remove}>
        <IconButton label="从列表移除" size="sm" tone="muted" onClick={onRemove}><X size={14} strokeWidth={1.6} /></IconButton>
      </span>
    </div>
  );
}

/**
 * 播放列表 drawer on the right, above the player bar. Click (or double-click) to
 * play, drag the handle to reorder, × to remove. Opening scrolls to the current song.
 */
export function QueuePanel() {
  const player = usePlayer();
  const { queue, track, queueOpen, setQueueOpen } = player;
  const list = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [saving, setSaving] = useState<LocalPlaylistDraft>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragTargetIndex, setDragTargetIndex] = useState(-1);
  const [viewportHeight, setViewportHeight] = useState(0);
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  const previousQueue = useRef(queue);
  const rowDrag = useRef<{ id: string; startIndex: number; targetIndex: number; pointerY: number; pointerId: number; captureTarget: HTMLButtonElement } | null>(null);
  const autoCenterState = useRef({ open: false, trackId: track.id, hasQueue: queue.length > 0 });
  const autoScrollFrame = useRef<number | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const queueRef = useLatest(queue);
  const queueIds = useMemo(() => queue.map(item => item.id), [queue]);
  const queueIdsRef = useLatest(queueIds);
  const playerRef = useLatest(player);
  const moveHandlerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const upHandlerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const hasQueue = queue.length > 0;
  const isLongQueue = queue.length > QUEUE_VIRTUALIZE_AT;
  // A drawer can render before ResizeObserver reports its first height. Keep a
  // useful initial window so a long queue never flashes only the first few rows.
  const baseWindow = getQueueWindow(queue.length, scrollTop, viewportHeight || 400);
  // Drag pointer updates re-render this panel at frame rate. Keep scans over
  // the full queue tied to queue changes, not each pointer position.
  const dragIndex = useMemo(() => dragId ? queueIds.indexOf(dragId) : -1, [dragId, queueIds]);
  const mountedIndices = isLongQueue ? Array.from({ length: baseWindow.end - baseWindow.start }, (_, offset) => baseWindow.start + offset) : queue.map((_, index) => index);
  if (isLongQueue && dragIndex >= 0 && !mountedIndices.includes(dragIndex)) mountedIndices.push(dragIndex);

  // Bring the playing song into view when the panel opens.
  useLayoutEffect(() => {
    const previous = autoCenterState.current;
    const next = { open: queueOpen, trackId: track.id, hasQueue: queue.length > 0 };
    autoCenterState.current = next;
    if (!shouldAutoCenterQueue(previous, next)) return;
    const container = list.current;
    if (!container) return;
    setViewportHeight(container.clientHeight);
    const frame = requestAnimationFrame(() => {
      const currentIndex = queueRef.current.findIndex(item => item.id === track.id);
      const container = list.current;
      if (currentIndex < 0 || !container) return;
      const rowTop = container.clientTop + Number.parseFloat(getComputedStyle(container).paddingTop || '0') + currentIndex * QUEUE_ROW_PITCH;
      container.scrollTop = Math.max(0, Math.min(rowTop - (container.clientHeight - QUEUE_ROW_HEIGHT) / 2, container.scrollHeight - container.clientHeight));
      setScrollTop(container.scrollTop);
      const paddingTop = Number.parseFloat(getComputedStyle(container).paddingTop || '0');
      anchor.current = captureQueueAnchor(queueIdsRef.current, Math.max(0, container.scrollTop - paddingTop));
    });
    return () => cancelAnimationFrame(frame);
  }, [queueOpen, queue.length, queueIdsRef, queueRef, track.id]);

  useLayoutEffect(() => {
    const previous = previousQueue.current;
    if (!queue.length) anchor.current = null;
    if (previous !== queue && queueOpen && list.current && anchor.current) {
      const anchorId = resolveQueueAnchor(previous.map(item => item.id), queueIds, anchor.current.id);
      if (anchorId) {
        const nextIndex = queue.findIndex(item => item.id === anchorId);
        const container = list.current;
        const paddingTop = Number.parseFloat(getComputedStyle(container).paddingTop || '0');
        const nextScrollTop = Math.max(0, Math.min(paddingTop + nextIndex * QUEUE_ROW_PITCH + anchor.current.offset, container.scrollHeight - container.clientHeight));
        container.scrollTop = nextScrollTop;
        setScrollTop(nextScrollTop);
        anchor.current = captureQueueAnchor(queueIds, nextScrollTop - paddingTop)
          ?? { id: anchorId, offset: 0 };
      }
    }
    previousQueue.current = queue;
  }, [queue, queueIds, queueOpen]);

  useLayoutEffect(() => {
    const container = list.current;
    if (!container || !queueOpen || !hasQueue) return;
    const observer = new ResizeObserver(() => setViewportHeight(container.clientHeight));
    observer.observe(container);
    return () => observer.disconnect();
  }, [queueOpen, hasQueue]);

  useEffect(() => () => {
    if (autoScrollFrame.current !== null) cancelAnimationFrame(autoScrollFrame.current);
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    if (moveHandlerRef.current) window.removeEventListener('pointermove', moveHandlerRef.current);
    if (upHandlerRef.current) {
      window.removeEventListener('pointerup', upHandlerRef.current);
      window.removeEventListener('pointercancel', upHandlerRef.current);
    }
  }, []);

  const endRowDrag = useCallback((event?: PointerEvent, shouldCommit = true) => {
    const active = rowDrag.current;
    if (!active) return;
    if (event && event.pointerId !== active.pointerId) return;
    rowDrag.current = null;
    if (autoScrollFrame.current !== null) { cancelAnimationFrame(autoScrollFrame.current); autoScrollFrame.current = null; }
    if (moveHandlerRef.current) window.removeEventListener('pointermove', moveHandlerRef.current);
    if (upHandlerRef.current) {
      window.removeEventListener('pointerup', upHandlerRef.current);
      window.removeEventListener('pointercancel', upHandlerRef.current);
    }
    const latestQueue = queueRef.current;
    const latestIndex = latestQueue.findIndex(item => item.id === active.id);
    const targetIndex = latestQueue.length
      ? Math.max(0, Math.min(latestQueue.length - 1, active.targetIndex))
      : -1;
    if (shouldCommit && event?.type !== 'pointercancel' && latestIndex >= 0 && targetIndex >= 0 && latestIndex !== targetIndex) {
      playerRef.current.moveInQueue(active.id, targetIndex);
      const container = list.current;
      if (container) {
        const nextScroll = container.scrollTop + (targetIndex - latestIndex) * QUEUE_ROW_PITCH;
        container.scrollTop = Math.max(0, Math.min(nextScroll, Math.max(0, latestQueue.length * QUEUE_ROW_PITCH - container.clientHeight)));
        setScrollTop(container.scrollTop);
      }
    }
    if (event && event.pointerId === active.pointerId) event.preventDefault();
    if (active.captureTarget.hasPointerCapture(active.pointerId)) {
      try { active.captureTarget.releasePointerCapture(active.pointerId); } catch { /* The browser may have released it already. */ }
    }
    setDragId(null);
    setDragOffset(0);
    setDragTargetIndex(-1);
  }, [playerRef, queueRef]);

  useEffect(() => {
    const onWindowBlur = () => endRowDrag(undefined, false);
    if (queueOpen) window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
      // Closing the drawer or unmounting cancels the active drag without reordering.
      endRowDrag(undefined, false);
    };
  }, [endRowDrag, queueOpen]);

  const updateDragPosition = (pointerY: number) => {
    const active = rowDrag.current;
    const container = list.current;
    if (!active || !container) return;
    const rect = container.getBoundingClientRect();
    const scale = container.offsetHeight > 0 ? rect.height / container.offsetHeight : 1;
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const contentTop = rect.top + (container.clientTop + Number.parseFloat(getComputedStyle(container).paddingTop || '0')) * safeScale;
    active.pointerY = pointerY;
    const targetIndex = queueIndexAtPointer(pointerY, contentTop, container.scrollTop, queueRef.current.length, QUEUE_ROW_PITCH, safeScale);
    active.targetIndex = targetIndex;
    setDragTargetIndex(targetIndex);
    const desiredTop = (pointerY - contentTop) / safeScale + container.scrollTop - QUEUE_ROW_HEIGHT / 2;
    setDragOffset(desiredTop - active.startIndex * QUEUE_ROW_PITCH);
  };

  const onRowDragMove = (event: PointerEvent) => {
    const active = rowDrag.current;
    const container = list.current;
    if (!active || !container || event.pointerId !== active.pointerId) return;
    updateDragPosition(event.clientY);
    if (autoScrollFrame.current === null) autoScrollFrame.current = requestAnimationFrame(autoScrollStep);
    event.preventDefault();
  };

  const autoScrollStep = () => {
    autoScrollFrame.current = null;
    const active = rowDrag.current;
    const container = list.current;
    if (!active || !container) return;
    const rect = container.getBoundingClientRect();
    const edge = Math.min(72, rect.height * 0.16);
    const delta = active.pointerY < rect.top + edge
      ? -Math.ceil((rect.top + edge - active.pointerY) / 10)
      : active.pointerY > rect.bottom - edge
        ? Math.ceil((active.pointerY - (rect.bottom - edge)) / 10)
        : 0;
    if (!delta) return;
    const previous = container.scrollTop;
    const scale = container.offsetHeight > 0 ? rect.height / container.offsetHeight : 1;
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    container.scrollTop = Math.max(0, Math.min(previous + delta * 2 / safeScale, container.scrollHeight - container.clientHeight));
    if (container.scrollTop === previous) return;
    setScrollTop(container.scrollTop);
    updateDragPosition(active.pointerY);
    autoScrollFrame.current = requestAnimationFrame(autoScrollStep);
  };
  const onRowDragUp = (event: PointerEvent) => endRowDrag(event);

  const startRowDrag = (item: Track, event: ReactPointerEvent<HTMLButtonElement>) => {
    const latestQueue = queueRef.current;
    const index = latestQueue.findIndex(trackItem => trackItem.id === item.id);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    rowDrag.current = { id: item.id, startIndex: index, targetIndex: index, pointerY: event.clientY, pointerId: event.pointerId, captureTarget: event.currentTarget };
    setDragId(item.id);
    setDragOffset(0);
    setDragTargetIndex(index);
    moveHandlerRef.current = onRowDragMove;
    upHandlerRef.current = onRowDragUp;
    window.addEventListener('pointermove', onRowDragMove, { passive: false });
    window.addEventListener('pointerup', onRowDragUp);
    window.addEventListener('pointercancel', onRowDragUp);
  };

  const moveQueueTrack = (id: string, requestedIndex: number) => {
    const currentQueue = queueRef.current;
    if (currentQueue.length < 2) return;
    const targetIndex = Math.max(0, Math.min(currentQueue.length - 1, requestedIndex));
    const container = list.current;
    if (container) {
      const paddingTop = Number.parseFloat(getComputedStyle(container).paddingTop || '0');
      anchor.current = captureQueueAnchor(queueIdsRef.current, Math.max(0, container.scrollTop - paddingTop));
    }
    playerRef.current.moveInQueue(id, targetIndex);
  };

  useEffect(() => {
    if (!queueOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setQueueOpen(false); };
    // Clicks outside close it, except on the toggle button itself (it toggles).
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (panel.current?.contains(target) || target.closest('[data-queue-toggle]') || target.closest('[role="menu"], [role="dialog"]')) return;
      setQueueOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer); };
  }, [queueOpen, setQueueOpen]);

  const total = useMemo(() => queue.reduce((sum, item) => sum + (item.duration ?? 0), 0), [queue]);

  return (
    <>
      <AnimatePresence>
        {queueOpen && (
          <motion.aside
            ref={panel}
            className={styles.panel}
            aria-label="播放列表"
            initial={{ x: '104%', opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '104%', opacity: 0.6 }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          >
            <header className={styles.header}>
              <div>
                <h2>播放列表</h2>
                <p>{queue.length} 首{total ? ` · ${Math.round(total / 60)} 分钟` : ''}</p>
              </div>
              <div className={styles.headerActions}>
                <IconButton label="保存为歌单" tone="muted" size="sm" onClick={() => setSaving({ tracks: queue, name: `播放队列 ${dateLabel.format(Date.now())}` })} disabled={!queue.length}><ListPlus size={15} strokeWidth={1.5} /></IconButton>
                <IconButton label="清空列表" tone="muted" size="sm" onClick={player.clearQueue} disabled={!queue.length}><Trash2 size={15} strokeWidth={1.5} /></IconButton>
                <IconButton label="关闭" tone="muted" size="sm" onClick={() => setQueueOpen(false)} iconHover={{ rotate: 90 }}><X size={16} strokeWidth={1.5} /></IconButton>
              </div>
            </header>

            {queue.length ? (
              <div ref={list} className={styles.list} data-scroll-native onScroll={() => {
                if (scrollFrame.current !== null) return;
                scrollFrame.current = requestAnimationFrame(() => {
                  scrollFrame.current = null;
                  const container = list.current;
                  if (!container) return;
                  const top = container.scrollTop;
                  const paddingTop = Number.parseFloat(getComputedStyle(container).paddingTop || '0');
                  setScrollTop(top);
                  anchor.current = captureQueueAnchor(queueIdsRef.current, Math.max(0, top - paddingTop));
                });
              }}>
                <div className={styles.items} style={isLongQueue ? { height: baseWindow.totalHeight, position: 'relative' } : undefined}>
                  {mountedIndices.map(index => {
                    const item = queue[index];
                    return (
                      <motion.div
                        key={item.id}
                        className={cn(styles.reorderItem, item.id === track.id && styles.current, dragId === item.id && styles.dragging)}
                        data-current={item.id === track.id || undefined}
                        style={(() => {
                          const shift = dragId && dragIndex >= 0 && dragTargetIndex !== dragIndex
                            ? dragTargetIndex > dragIndex && index > dragIndex && index <= dragTargetIndex
                              ? -QUEUE_ROW_PITCH
                              : dragTargetIndex < dragIndex && index >= dragTargetIndex && index < dragIndex
                                ? QUEUE_ROW_PITCH
                                : 0
                            : 0;
                          const translateY = dragId === item.id ? dragOffset : shift;
                          return isLongQueue
                            ? { position: 'absolute' as const, top: index * QUEUE_ROW_PITCH, left: 0, right: 0, height: QUEUE_ROW_HEIGHT, transform: translateY ? `translateY(${translateY}px)` : undefined }
                            : { transform: translateY ? `translateY(${translateY}px)` : undefined };
                        })()}
                      >
                        <QueueRowBody item={item} current={item.id === track.id} playing={player.playing} onPlay={() => player.play(item)} onRemove={() => player.removeFromQueue(item.id)} onMove={toIndex => moveQueueTrack(item.id, toIndex)} queueIndex={index} onHandlePointerDown={event => startRowDrag(item, event)} />
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={styles.empty}>
                <ListMusic size={32} strokeWidth={1.2} />
                <p>播放列表是空的</p>
                <span>在歌单、排行榜或本地音乐里播放歌曲，它们会出现在这里</span>
              </div>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
      {/* Mixed queues (any platform, local files) become a 本地歌单. */}
      <CreateLocalPlaylistDialog draft={saving} onClose={() => setSaving(null)} />
    </>
  );
}
