'use client';

import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import styles from './Slider.module.css';

export type SliderHighlight = {
  start: number;
  end: number;
  kind: 'chorus' | 'trial';
};

/**
 * Pointer-driven slider with a hover preview tooltip.
 * - Hover: track thickens, a ghost bar previews where a click would land.
 * - Drag: thumb grows, fill follows the pointer instantly; onCommit fires on release.
 * - Keyboard: arrows/Page/Home/End, same as a native range input.
 */
export function Slider({ value, max, onChange, onCommit, label, formatValue, renderTooltip, highlights, step, className, size = 'md', orientation = 'horizontal' }: {
  value: number;
  max: number;
  /** Fires continuously while dragging. */
  onChange?: (value: number) => void;
  /** Fires once when a drag or click finishes (use for seeking audio). */
  onCommit?: (value: number) => void;
  label: string;
  formatValue?: (value: number) => string;
  /** Custom hover/drag preview content (e.g. timestamp + synced lyric line). */
  renderTooltip?: (value: number) => ReactNode;
  /** Highlighted intervals along a horizontal rail (chorus peak or trial clip). */
  highlights?: readonly SliderHighlight[];
  step?: number;
  className?: string;
  size?: 'md' | 'sm';
  /** Vertical: fills bottom → top (volume popovers). */
  orientation?: 'horizontal' | 'vertical';
}) {
  const vertical = orientation === 'vertical';
  const track = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? value;
  const ratio = max > 0 ? Math.min(1, Math.max(0, shown / max)) : 0;

  // Fill eases toward external value changes; jumps instantly while dragging.
  const fill = useMotionValue(ratio);
  const smooth = useSpring(fill, { stiffness: 380, damping: 40, mass: 0.6 });
  useEffect(() => { fill.set(ratio); if (dragging) smooth.jump(ratio); }, [ratio, dragging, fill, smooth]);
  const width = useTransform(smooth, v => `${v * 100}%`);

  /** Pointer → value along the active axis (vertical: bottom = 0). */
  const valueAt = useCallback((event: { clientX: number; clientY: number }) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect) return 0;
    const fraction = vertical
      ? (rect.height ? (rect.bottom - event.clientY) / rect.height : 0)
      : (rect.width ? (event.clientX - rect.left) / rect.width : 0);
    const raw = Math.min(1, Math.max(0, fraction)) * max;
    return step ? Math.round(raw / step) * step : raw;
  }, [max, step, vertical]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const next = valueAt(event);
    setDragging(true);
    setDragValue(next);
    onChange?.(next);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const next = valueAt(event);
    setHover(next);
    if (!dragging) return;
    setDragValue(next);
    onChange?.(next);
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const next = valueAt(event);
    setDragging(false);
    setDragValue(null);
    onChange?.(next);
    onCommit?.(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const unit = step ?? max / 100;
    const deltas: Record<string, number> = { ArrowRight: unit, ArrowUp: unit, ArrowLeft: -unit, ArrowDown: -unit, PageUp: unit * 10, PageDown: -unit * 10 };
    let next: number | undefined;
    if (event.key in deltas) next = Math.min(max, Math.max(0, value + deltas[event.key]));
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = max;
    if (next === undefined) return;
    event.preventDefault();
    onChange?.(next);
    onCommit?.(next);
  };

  const hoverRatio = hover !== null && max > 0 ? hover / max : null;
  const format = formatValue ?? (v => String(Math.round(v)));
  const activeRatio = dragging ? ratio : hoverRatio ?? 0;
  const activeVal = dragging ? shown : hover ?? 0;
  // Rich tooltips (lyric lines) clamp slightly inside the rail ends so they never overflow narrow bars.
  const tooltipPct = renderTooltip && !vertical ? Math.min(88, Math.max(12, activeRatio * 100)) : activeRatio * 100;

  return (
    <div
      ref={track}
      className={cn(styles.slider, size === 'sm' && styles.small, dragging && styles.dragging, vertical && styles.vertical, className)}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Number(shown.toFixed(2))}
      aria-valuetext={format(shown)}
      aria-orientation={orientation}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onPointerLeave={() => { if (!dragging) setHover(null); }}
      onKeyDown={onKeyDown}
      style={{ '--ratio': ratio } as CSSProperties}
    >
      <div className={styles.rail}>
        {!vertical && max > 0 && highlights?.map((seg, i) => {
          const s = Math.max(0, Math.min(1, seg.start / max));
          const e = Math.max(s, Math.min(1, seg.end / max));
          if (e - s <= 0.005) return null;
          return (
            <span
              key={`${seg.kind}:${i}`}
              className={cn(styles.segment, seg.kind === 'chorus' ? styles.segmentChorus : styles.segmentTrial)}
              style={{ left: `${(s * 100).toFixed(2)}%`, width: `${((e - s) * 100).toFixed(2)}%` }}
              aria-hidden
            />
          );
        })}
        {hoverRatio !== null && !dragging && <div className={styles.ghost} style={vertical ? { height: `${hoverRatio * 100}%` } : { width: `${hoverRatio * 100}%` }} />}
        <motion.div className={styles.fill} style={vertical ? { height: width } : { width }} />
      </div>
      {!vertical && max > 0 && highlights?.map((seg, i) => {
        if (seg.kind !== 'chorus') return null;
        const s = Math.max(0, Math.min(1, seg.start / max));
        const e = Math.max(s, Math.min(1, seg.end / max));
        if (e - s <= 0.005) return null;
        return (
          <span key={`tick:${i}`} className={styles.chorusMarkers} aria-hidden>
            <i className={styles.chorusTick} style={{ left: `${(s * 100).toFixed(2)}%` }} />
            <i className={styles.chorusTick} style={{ left: `${(e * 100).toFixed(2)}%` }} />
          </span>
        );
      })}
      <motion.div className={styles.thumb} style={vertical ? { bottom: width } : { left: width }} />
      <AnimatePresence>
        {(hoverRatio !== null || dragging) && (
          <motion.div
            className={cn(styles.tooltip, renderTooltip && styles.richTooltip)}
            style={vertical ? { bottom: `${activeRatio * 100}%` } : { left: `${tooltipPct}%` }}
            initial={{ opacity: 0, y: 4, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.92 }}
            transition={{ duration: 0.14 }}
          >
            {renderTooltip ? renderTooltip(activeVal) : format(activeVal)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
