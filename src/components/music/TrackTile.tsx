'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { MoreHorizontal, Pause, Play } from 'lucide-react';
import { useRef, useState } from 'react';
import { LikeButton } from '@/components/account/LikeButton';
import { useTrackMenu } from '@/components/account/TrackMenuButton';
import { Cover } from '@/components/common/Cover';
import { riseItem } from '@/components/common/motion';
import { usePlayer } from '@/components/player/player-store';
import { IconButton, Menu } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { Track } from '@/types/music';
import { Equalizer } from './Equalizer';
import { TrackTitleCopy } from './TrackTitleCopy';
import styles from './TrackTile.module.css';

/** Flat song row that only reveals its card surface and actions on hover. */
export function TrackTile({ track, queue }: { track: Track; queue: Track[] }) {
  const player = usePlayer();
  const [menu, setMenu] = useState<{ anchor?: HTMLSpanElement; point?: { x: number; y: number } } | null>(null);
  const menuAnchor = useRef<HTMLSpanElement>(null);
  const { itemsFor, dialogs } = useTrackMenu(undefined, undefined, menu?.point ? selected => player.play(selected, queue) : undefined);
  const current = player.track.id === track.id;
  const playing = current && player.playing;

  return (
    <>
      <motion.div
        variants={riseItem}
        className={cn(styles.tile, current && styles.current)}
        onDoubleClick={() => { if (!window.getSelection()?.toString()) player.play(track, queue); }}
        onContextMenu={event => {
          event.preventDefault();
          setMenu({ point: { x: event.clientX, y: event.clientY } });
        }}
      >
        <button type="button" className={styles.coverButton} onClick={() => player.play(track, queue)} aria-label={`${playing ? '暂停' : '播放'}${track.title}`}>
          <Cover seed={track.coverSeed} src={track.cover} size={48} radius={8} />
          <span className={styles.coverOverlay} aria-hidden>
            <AnimatePresence mode="wait" initial={false}>
              {playing ? (
                <motion.span key="eq" className={styles.overlayIcon} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>
                  <Equalizer className={styles.eq} />
                  <Pause size={16} strokeWidth={0} fill="currentColor" className={styles.pauseOnHover} />
                </motion.span>
              ) : (
                <motion.span key="play" className={styles.overlayIcon} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>
                  <Play size={16} strokeWidth={0} fill="currentColor" />
                </motion.span>
              )}
            </AnimatePresence>
          </span>
        </button>
        <div className={styles.meta}>
          <strong data-tooltip={track.title} data-tooltip-overflow>
            <span className={styles.titleText}>{track.title}</span>
            <TrackTitleCopy title={track.title} />
          </strong>
          <span className={styles.byline} data-tooltip={`${track.artist}${track.album ? ` · ${track.album}` : ''}`} data-tooltip-overflow>{track.artist}{track.album ? ` · ${track.album}` : ''}</span>
        </div>
        <div className={styles.actions}>
          {track.songId && <LikeButton songId={track.songId} title={track.title} source={track.source} />}
          <span ref={menuAnchor} className={styles.menuAnchor}>
            <IconButton label="更多操作" size="sm" tone="muted" onClick={() => {
              const anchor = menuAnchor.current;
              if (anchor) setMenu(previous => previous?.anchor === anchor ? null : { anchor });
            }}><MoreHorizontal size={16} strokeWidth={1.4} /></IconButton>
          </span>
        </div>
      </motion.div>
      <Menu open={Boolean(menu)} anchor={menu?.anchor ?? null} point={menu?.point} items={menu ? itemsFor(track) : []} onClose={() => setMenu(null)} align={menu?.anchor ? 'end' : 'start'} />
      {dialogs}
    </>
  );
}
