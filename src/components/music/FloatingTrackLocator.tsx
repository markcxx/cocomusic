'use client';

import { LoaderCircle } from 'lucide-react';
import { useIsPresent } from 'framer-motion';
import { createPortal } from 'react-dom';
import { usePlayer } from '@/components/player/player-store';
import { useIsClient } from '@/lib/client-only';
import { isEmptyTrack } from '@/lib/mock-data';
import styles from './FloatingTrackLocator.module.css';

/** One shared entry point, anchored to the content viewport rather than its scrolling rows. */
export function FloatingTrackLocator({ onLocate, locating = false, disabled = false, available = true }: {
  onLocate: () => void;
  locating?: boolean;
  disabled?: boolean;
  available?: boolean;
}) {
  const player = usePlayer();
  const isClient = useIsClient();
  const isPresent = useIsPresent();
  const layer = isClient ? document.getElementById('content-sheet-overlay') : null;
  const visible = layer && isPresent && available && player.playing && !isEmptyTrack(player.track) && !player.lyricsOpen && !player.queueOpen;
  const label = locating ? '正在查找当前播放歌曲' : '定位当前播放歌曲';

  return <>
    {/* Keep clearance while paused too, so hiding the control never shifts the last rows. */}
    <span hidden data-track-locator-slot />
    {visible && createPortal(
    <button
      type="button"
      className={styles.button}
      data-track-locator
      aria-label={label}
      aria-busy={locating || undefined}
      disabled={disabled || locating}
      onClick={onLocate}
    >
      {locating ? <LoaderCircle size={18} aria-hidden className={styles.spinner} /> : (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <circle cx="10" cy="10" r="7" />
            <path d="M10 1v2m0 14v2M1 10h2m14 0h2" />
          </g>
          <path fill="currentColor" d="M8.2 7.6a.7.7 0 0 1 1.06-.6l4 2.4a.7.7 0 0 1 0 1.2l-4 2.4a.7.7 0 0 1-1.06-.6z" />
        </svg>
      )}
    </button>,
    layer,
    )}
  </>;
}
