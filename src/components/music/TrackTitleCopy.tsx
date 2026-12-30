'use client';

import { Copy } from 'lucide-react';
import type { MouseEvent } from 'react';
import { toast } from '@/components/ui';
import { copyTrackText } from '@/lib/copy-track-text';
import styles from './TrackTitleCopy.module.css';

/** A quiet, icon-only copy affordance shown with its title on hover or focus. */
export function TrackTitleCopy({ title, className, tabIndex }: { title: string; className?: string; tabIndex?: number }) {
  const stop = (event: MouseEvent<HTMLButtonElement>) => event.stopPropagation();
  return (
    <button
      type="button"
      className={[styles.copy, className].filter(Boolean).join(' ')}
      data-track-title-copy
      aria-label="复制歌名"
      tabIndex={tabIndex}
      onPointerDown={stop}
      onClick={event => { event.stopPropagation(); void copyTrackText(title, toast, '歌名已复制'); }}
      onDoubleClick={stop}
      onContextMenu={event => { event.preventDefault(); stop(event); }}
    >
      <Copy size={15} strokeWidth={1.7} aria-hidden />
    </button>
  );
}
