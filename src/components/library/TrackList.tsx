'use client';

import { motion } from 'framer-motion';
import { HardDrive, MoreHorizontal, Play } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { LikeButton } from '@/components/account/LikeButton';
import { useTrackMenu } from '@/components/account/TrackMenuButton';
import { Cover } from '@/components/common/Cover';
import { riseItem, staggerList } from '@/components/common/motion';
import { useNavigation } from '@/components/layout/navigation';
import { Equalizer } from '@/components/music/Equalizer';
import { useSongWindow, type SongReveal } from '@/components/music/use-song-window';
import { formatTime, usePlayer } from '@/components/player/player-store';
import { IconButton, Menu } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { Track } from '@/types/music';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import styles from './TrackList.module.css';

export type TrackRow = { track: Track; meta?: ReactNode; actions?: ReactNode };

/**
 * List of player tracks (local files, recent plays): index/play, cover, title,
 * a free meta column, per-row actions and the shared 更多 menu (queue, add to
 * a 本地歌单 — local files included). Double-click plays with the whole list as
 * the queue.
 */
export function TrackList({ rows, metaLabel, emptyText = '暂无歌曲', reveal, preserveScrollKey }: { rows: TrackRow[]; metaLabel?: string; emptyText?: ReactNode; reveal?: SongReveal; preserveScrollKey?: string }) {
  const player = usePlayer();
  const { navigate } = useNavigation();
  const queue = useMemo(() => rows.map(row => row.track), [rows]);
  const [menu, setMenu] = useState<{ track: Track; anchor?: HTMLButtonElement; point?: { x: number; y: number } } | null>(null);
  // Right-click plays the displayed queue; the button menu retains single-song playback.
  const { itemsFor, dialogs } = useTrackMenu(undefined, undefined, menu?.point ? track => player.play(track, queue) : undefined);
  const { body, virtual, start, end } = useSongWindow(queue, { preserveScrollKey, reveal });
  if (!rows.length) return <div className={styles.empty}>{emptyText}</div>;
  return (
    <div className={styles.table} data-song-table role="table" aria-rowcount={rows.length + 1} aria-label="歌曲列表">
      <div className={cn(styles.row, styles.head)} role="row" aria-rowindex={1}>
        <span role="columnheader" className={styles.index}>#</span>
        <span role="columnheader">歌曲</span>
        <span role="columnheader">{metaLabel ?? '专辑'}</span>
        <span role="columnheader" className={styles.duration}>时长</span>
        <span role="columnheader" aria-label="操作" />
      </div>
      <motion.div
        ref={body}
        role="rowgroup"
        variants={virtual ? undefined : staggerList}
        initial={virtual ? false : 'hidden'}
        animate="show"
        style={virtual ? { height: 'calc(var(--song-row-height) * ' + rows.length + ')', paddingTop: 'calc(var(--song-row-height) * ' + start + ')' } : undefined}
      >
        {rows.slice(start, end).map(({ track, meta, actions }, offset) => {
          const index = start + offset;
          const current = player.track.id === track.id;
          return (
            <motion.div
              key={track.id}
              data-track-id={track.id}
              role="row"
              aria-rowindex={index + 2}
              variants={!virtual && index < 40 ? riseItem : undefined}
              className={cn(styles.row, styles.song, index % 2 === 1 && styles.even, current && styles.current)}
              onContextMenu={event => { event.preventDefault(); setMenu({ track, point: { x: event.clientX, y: event.clientY } }); }}
              onDoubleClick={() => { if (!window.getSelection()?.toString()) player.playFromList(track, queue); }}
            >
              <span role="cell" className={styles.index}>
                {current && player.playing ? <Equalizer /> : <span className={styles.indexNumber}>{String(index + 1).padStart(2, '0')}</span>}
                <button type="button" className={styles.indexPlay} onClick={() => player.play(track, queue)} aria-label={`播放${track.title}`}>
                  <Play size={13} strokeWidth={0} fill="currentColor" />
                </button>
              </span>
              <span role="cell" className={styles.identity}>
                <Cover seed={track.coverSeed} src={track.cover} size={40} radius={6} />
                <span className={styles.names}>
                  <strong data-tooltip={track.title} data-tooltip-overflow>
                    <span className={styles.titleText}>{track.title}</span>
                    <TrackTitleCopy title={track.title} />
                  </strong>
                  <span>
                    {track.localId && <HardDrive size={11} strokeWidth={1.8} className={styles.local} aria-label="本地文件" />}
                    <span data-tooltip={track.artist} data-tooltip-overflow>{track.artist}</span>
                  </span>
                </span>
              </span>
              <span role="cell" className={styles.meta}>
                {meta ?? (track.album && track.albumId
                  ? <button type="button" className={styles.link} onClick={() => navigate({ name: 'album', id: track.albumId!, title: track.album })}>{track.album}</button>
                  : <span data-tooltip={track.album} data-tooltip-overflow>{track.album}</span>)}
              </span>
              <span role="cell" className={styles.duration}>{track.duration ? formatTime(track.duration) : '—'}</span>
              <span role="cell" className={styles.actions}>
                {track.songId && <LikeButton songId={track.songId} title={track.title} source={track.source} />}
                {actions}
                <IconButton label="更多操作" size="sm" tone="muted" onClick={event => {
                  const anchor = event.currentTarget;
                  setMenu(previous => previous?.anchor === anchor ? null : { track, anchor });
                }}><MoreHorizontal size={16} strokeWidth={1.4} /></IconButton>
              </span>
            </motion.div>
          );
        })}
      </motion.div>
      <Menu open={Boolean(menu)} anchor={menu?.anchor ?? null} point={menu?.point} items={menu ? itemsFor(menu.track) : []} onClose={() => setMenu(null)} align={menu?.anchor ? 'end' : 'start'} />
      {dialogs}
    </div>
  );
}
