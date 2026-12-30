'use client';

import { AnimatePresence, animate, motion } from 'framer-motion';
import { Flame, Play } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Spinner } from '@/components/ui';
import type { LyricLine } from '@/lib/catalog-client';
import { cn } from '@/lib/cn';
import { useSettings } from '@/lib/settings';
import { activeLineIndex } from '@/server/music/lrc';
import { ActiveLyricText, InterludeSlot } from './LyricsWordLine';
import { computeLyricCurve, wheelArcDepth, type CurvedLyricsStyle } from './lyrics-curve';
import { formatTime, usePlaybackPosition, usePlayer } from './player-store';
import { resolveActiveChorus } from './use-progress-scrubber';
import { useTrackLyrics } from './use-track-lyrics';
import styles from './LyricsLines.module.css';

/** Lead so a line lights up as it starts, not a frame late (also hides decode latency). */
const LEAD_SECONDS = 0.25;

const LineList = memo(function LineList({ lines, active, targeted, chorusStartIndex, cascadeKey, synced, onSeek, translation, offsetSeconds, centered }: {
  lines: LyricLine[];
  active: number;
  targeted: number | null;
  chorusStartIndex: number;
  cascadeKey: number;
  synced: boolean;
  onSeek: (time: number) => void;
  translation: boolean;
  offsetSeconds: number;
  centered: boolean;
}) {
  return (
    <>
      {synced && <InterludeSlot lines={lines} active={active} slotAfterIndex={-1} offsetSeconds={offsetSeconds} centered={centered} />}
      {lines.map((line, index) => {
        const isCurrent = synced && index === active;
        const isTargeted = synced && targeted === index;
        const staggerIndex = index - active;
        const shouldCascade = cascadeKey > 0 && staggerIndex >= 0 && staggerIndex <= 7;
        const cascadeClass = shouldCascade ? (cascadeKey % 2 === 1 ? styles.cascadeA : styles.cascadeB) : undefined;
        return (
          <Fragment key={`${line.time}:${index}`}>
            <p
              data-line={index}
              className={cn(
                styles.line,
                isCurrent && styles.lineActive,
                isTargeted && styles.lineTargeted,
                synced && index < active && styles.linePast,
                cascadeClass,
              )}
              style={shouldCascade ? { '--cascade-delay': `${staggerIndex * 26}ms` } as CSSProperties : undefined}
              onClick={synced ? () => onSeek(line.time) : undefined}
              title={synced ? `跳转到 ${formatTime(line.time)}` : undefined}
            >
              {synced && index === chorusStartIndex && (
                <span className={styles.chorusBadge} aria-hidden>
                  <Flame size={10} fill="currentColor" strokeWidth={0} />
                  高潮
                </span>
              )}
              {isCurrent
                ? <ActiveLyricText line={line} next={lines[index + 1]} offsetSeconds={offsetSeconds} />
                : <span className={styles.lineText}>{line.text}</span>}
              {translation && line.translation && <span className={styles.lineTranslation}>{line.translation}</span>}
            </p>
            {isCurrent && <InterludeSlot lines={lines} active={active} slotAfterIndex={index} offsetSeconds={offsetSeconds} centered={centered} />}
          </Fragment>
        );
      })}
    </>
  );
});

/**
 * Synced lyric column. The active line follows playback and is kept centred.
 * Scrolling reveals a magnetic centre seek ruler that snaps onto the nearest
 * line so the listener can audition timestamps and jump with one click.
 */
/** `centered` forces centred lines (歌词 layout) regardless of 设置 › 歌词页 › 对齐. */
export function LyricsPanel({ centered = false, visible = true }: { centered?: boolean; visible?: boolean }) {
  const { track } = usePlayer();
  const lyrics = useTrackLyrics(track);
  // Keep the loaded resource while comments/cover flow hide the stage. Only
  // the visible content subscribes to playback position and owns scroll effects.
  return visible
    ? <LyricsPanelContent key={`${track.source ?? ''}:${track.id}`} centered={centered} lyrics={lyrics} />
    : <div className={styles.panelWrap} aria-hidden />;
}

function LyricsPanelContent({ centered, lyrics }: { centered: boolean; lyrics: ReturnType<typeof useTrackLyrics> }) {
  const { track, duration, trial, chorus, playing, seek, togglePlay } = usePlayer();
  const songId = track.localId ?? track.songId;
  const position = usePlaybackPosition();
  const offset = trial?.start ?? 0;
  const lines = useMemo(() => lyrics.data?.lines ?? [], [lyrics.data]);
  const synced = Boolean(lyrics.data?.synced);
  const prefs = useSettings();
  // 设置 › 歌词页 › 歌词偏移: positive shows lines earlier.
  const active = synced ? activeLineIndex(lines, position + offset + LEAD_SECONDS + prefs.lyricsOffset) : -1;
  const curveStyle: CurvedLyricsStyle | null =
    synced && (prefs.lyricsAlign === 'wheel' || prefs.lyricsAlign === 'drum') ? prefs.lyricsAlign : null;
  const isCentered = curveStyle === 'drum' || (curveStyle !== 'wheel' && (centered || prefs.lyricsAlign === 'center'));

  const activeChorus = useMemo(
    () => resolveActiveChorus({ trial, duration, chorus, synced, lines }),
    [trial, duration, chorus, synced, lines],
  );

  const chorusStartIndex = useMemo(() => {
    if (!activeChorus || !synced || !lines.length) return -1;
    const idx = lines.findIndex(line => line.time >= activeChorus.start - 0.8);
    return idx >= 0 ? idx : -1;
  }, [activeChorus, synced, lines]);

  const container = useRef<HTMLDivElement>(null);
  const [hovering, setHovering] = useState(false);
  const [rulerState, setRulerState] = useState<{ songId: string | undefined; index: number | null }>({ songId, index: null });
  const rulerIndex = rulerState.songId === songId && synced ? rulerState.index : null;
  const browsing = hovering || rulerIndex !== null;

  const [prevActiveState, setPrevActiveState] = useState({ songId, active, cascadeKey: 0 });
  if (prevActiveState.songId !== songId) {
    setPrevActiveState({ songId, active, cascadeKey: 0 });
  } else if (prevActiveState.active !== active) {
    const naturalStep = !curveStyle && !browsing && !prefs.reduceMotion && active === prevActiveState.active + 1 && active >= 0;
    setPrevActiveState({ songId, active, cascadeKey: naturalStep ? prevActiveState.cascadeKey + 1 : 0 });
  }
  const cascadeKey = curveStyle ? 0 : prevActiveState.cascadeKey;
  const hoveringRef = useRef(false);
  const browsingRef = useRef(false);
  const curveStyleRef = useRef<CurvedLyricsStyle | null>(curveStyle);
  const curveRaf = useRef<number>(0);
  const programmaticScroll = useRef(false);
  const userScrolling = useRef(false);
  const firstScroll = useRef(true);
  const glide = useRef<ReturnType<typeof animate> | null>(null);
  const snapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const idleDismissTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const userScrollResetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearProgrammaticRaf = useRef<number>(0);

  const paintCurve = useCallback(() => {
    const box = container.current;
    const style = curveStyleRef.current;
    if (!box || !style) return;
    const width = box.clientWidth;
    const halfH = box.clientHeight / 2;
    if (!width || !halfH) return;
    const mid = box.scrollTop + halfH;
    if (style === 'wheel') {
      box.style.setProperty('--wheel-shift', `${wheelArcDepth(width)}px`);
    }
    const nodes = box.querySelectorAll<HTMLElement>('[data-line]');
    for (const node of nodes) {
      const dy = node.offsetTop + node.offsetHeight / 2 - mid;
      const frame = computeLyricCurve(style, dy, halfH, width, browsingRef.current);
      if (frame.offscreen) {
        if (node.dataset.curveOff !== '1') {
          node.dataset.curveOff = '1';
          node.style.transform = frame.transform;
          node.style.opacity = String(frame.opacity);
        }
        continue;
      }
      if (node.dataset.curveOff) delete node.dataset.curveOff;
      if (node.style.transform !== frame.transform) node.style.transform = frame.transform;
      const opacity = String(frame.opacity);
      if (node.style.opacity !== opacity) node.style.opacity = opacity;
    }
  }, []);

  const scheduleCurvePaint = useCallback(() => {
    if (!curveStyleRef.current) return;
    cancelAnimationFrame(curveRaf.current);
    curveRaf.current = requestAnimationFrame(() => {
      curveRaf.current = 0;
      paintCurve();
    });
  }, [paintCurve]);

  const clearRulerTimers = useCallback(() => {
    clearTimeout(snapTimer.current);
    clearTimeout(idleDismissTimer.current);
    clearTimeout(userScrollResetTimer.current);
  }, []);

  // Keep `programmaticScroll` true across two animation frames after our last
  // `box.scrollTop = ...` write so the browser's queued async `scroll` event is
  // never mistaken for user scrolling.
  const releaseProgrammaticScroll = useCallback(() => {
    cancelAnimationFrame(clearProgrammaticRaf.current);
    clearProgrammaticRaf.current = requestAnimationFrame(() => {
      clearProgrammaticRaf.current = requestAnimationFrame(() => {
        programmaticScroll.current = false;
      });
    });
  }, []);

  /**
   * Centre a line. Smooth moves use our own tween instead of `behavior: 'smooth'`:
   * the native one is cancelled by the next scrollTo, so a long return (after
   * hovering) would be cut short by the next line change and jump.
   */
  const center = useCallback((index: number, mode: 'instant' | 'line' | 'return' | 'snap') => {
    const box = container.current;
    const line = box?.querySelector<HTMLElement>(`[data-line="${Math.max(0, index)}"]`);
    if (!box || !line) return;
    const target = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, line.offsetTop - box.clientHeight / 2 + line.offsetHeight / 2));
    glide.current?.stop();
    const distance = Math.abs(target - box.scrollTop);
    if (mode === 'snap' && distance < 1.5) return;
    if (mode === 'instant' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cancelAnimationFrame(clearProgrammaticRaf.current);
      programmaticScroll.current = true;
      box.scrollTop = target;
      paintCurve();
      releaseProgrammaticScroll();
      return;
    }
    // A return glide takes longer when it travels further (capped so it never drags).
    const durationSec = mode === 'snap'
      ? Math.min(0.22, 0.12 + distance / 1200)
      : mode === 'return'
        ? Math.min(0.9, 0.45 + distance / 2400)
        : 0.5;
    cancelAnimationFrame(clearProgrammaticRaf.current);
    programmaticScroll.current = true;
    glide.current = animate(box.scrollTop, target, {
      duration: durationSec,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: value => {
        box.scrollTop = value;
        paintCurve();
      },
      onComplete: releaseProgrammaticScroll,
      onStop: releaseProgrammaticScroll,
    });
  }, [paintCurve, releaseProgrammaticScroll]);

  // Find the lyric line whose vertical centre is closest to the viewport midpoint.
  const findCenterLineIndex = useCallback(() => {
    const box = container.current;
    if (!box) return null;
    const mid = box.scrollTop + box.clientHeight / 2;
    const nodes = box.querySelectorAll<HTMLElement>('[data-line]');
    let best = -1;
    let bestDist = Infinity;
    for (const node of nodes) {
      const idx = Number(node.dataset.line);
      const centerY = node.offsetTop + node.offsetHeight / 2;
      const dist = Math.abs(centerY - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
      }
    }
    return best >= 0 ? best : null;
  }, []);

  const dismissRuler = useCallback(() => {
    clearRulerTimers();
    userScrolling.current = false;
    setRulerState(prev => (prev.index === null ? prev : { songId, index: null }));
  }, [clearRulerTimers, songId]);

  const scheduleRulerSnap = useCallback((idx: number) => {
    clearTimeout(snapTimer.current);
    clearTimeout(idleDismissTimer.current);
    if (!prefs.reduceMotion) {
      snapTimer.current = setTimeout(() => {
        center(idx, 'snap');
      }, 150);
    }
    // If the pointer is not hovering inside the lyrics panel (e.g. touch scroll or
    // trackpad momentum after leaving), automatically dismiss the ruler once idle
    // so playback auto-scroll can never get stuck.
    idleDismissTimer.current = setTimeout(() => {
      userScrolling.current = false;
      if (!hoveringRef.current) {
        setRulerState(prev => (prev.index === null ? prev : { songId, index: null }));
      }
    }, 1800);
  }, [prefs.reduceMotion, center, songId]);

  // Browsing: stop any glide so the user's own scroll is not fought.
  useEffect(() => {
    hoveringRef.current = hovering;
    browsingRef.current = browsing;
    if (hovering) glide.current?.stop();
  }, [browsing, hovering]);

  // If the window loses focus while hovering, clear hover & ruler so lyrics keep following.
  useEffect(() => {
    const onBlur = () => {
      if (!hoveringRef.current && !userScrolling.current) return;
      hoveringRef.current = false;
      setHovering(false);
      dismissRuler();
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [dismissRuler]);

  useEffect(() => () => {
    clearRulerTimers();
    cancelAnimationFrame(clearProgrammaticRaf.current);
    cancelAnimationFrame(curveRaf.current);
    glide.current?.stop();
  }, [clearRulerTimers]);

  // New song: start from the top without animation.
  useLayoutEffect(() => { firstScroll.current = true; }, [songId]);

  const wasBrowsing = useRef(false);
  useLayoutEffect(() => {
    const returning = wasBrowsing.current && !browsing;
    wasBrowsing.current = browsing;
    if (browsing || !synced || !lines.length) return;
    center(active, firstScroll.current ? 'instant' : returning ? 'return' : 'line');
    firstScroll.current = false;
  }, [active, browsing, synced, lines.length, center]);

  const latestActive = useRef(active);
  useLayoutEffect(() => { latestActive.current = active; }, [active]);

  // Apply (or clear) curved wheel / 3D drum transforms synchronously before paint.
  const prevCurveStyle = useRef(curveStyle);
  useLayoutEffect(() => {
    const styleChanged = prevCurveStyle.current !== curveStyle;
    prevCurveStyle.current = curveStyle;
    curveStyleRef.current = curveStyle;
    browsingRef.current = browsing;
    const box = container.current;
    if (!box) return;
    if (!curveStyle) {
      cancelAnimationFrame(curveRaf.current);
      box.style.removeProperty('--wheel-shift');
      for (const node of box.querySelectorAll<HTMLElement>('[data-line]')) {
        node.style.transform = '';
        node.style.opacity = '';
        delete node.dataset.curveOff;
      }
      if (styleChanged && !browsing && synced && lines.length) center(latestActive.current, 'instant');
      return;
    }
    if (curveStyle === 'wheel' && box.clientWidth) {
      box.style.setProperty('--wheel-shift', `${wheelArcDepth(box.clientWidth)}px`);
    } else {
      box.style.removeProperty('--wheel-shift');
    }
    if (styleChanged && !browsing && synced && lines.length) {
      // Width changes in wheel mode can alter line wrapping; re-centre before painting.
      center(latestActive.current, 'instant');
    } else {
      paintCurve();
    }
    return () => {
      cancelAnimationFrame(curveRaf.current);
    };
  }, [curveStyle, browsing, synced, lines.length, prefs.lyricsFontSize, prefs.lyricsShowTranslation, isCentered, songId, center, paintCurve]);

  // Re-centre when the window (and so the column) is resized. The observer's
  // initial callback is skipped: it would otherwise snap over a running glide.
  useEffect(() => {
    const box = container.current;
    if (!box) return;
    let initial = true;
    const observer = new ResizeObserver(() => {
      if (initial) { initial = false; paintCurve(); return; }
      if (!browsingRef.current) center(latestActive.current, 'instant');
      paintCurve();
    });
    observer.observe(box);
    return () => observer.disconnect();
    // lines.length: the column only mounts once lyrics have loaded.
  }, [center, paintCurve, lines.length]);

  const handleUserScroll = useCallback(() => {
    if (!programmaticScroll.current) scheduleCurvePaint();
    // Only treat scroll events as seeking when they come from actual user input
    // (wheel / touch / scrollbar drag) and not from our own animations or layout shifts.
    if (!synced || !lines.length || programmaticScroll.current || !userScrolling.current) return;
    clearTimeout(userScrollResetTimer.current);
    userScrollResetTimer.current = setTimeout(() => { userScrolling.current = false; }, 450);
    const idx = findCenterLineIndex();
    if (idx === null) return;
    setRulerState(prev => (prev.songId === songId && prev.index === idx ? prev : { songId, index: idx }));
    scheduleRulerSnap(idx);
  }, [synced, lines.length, findCenterLineIndex, songId, scheduleRulerSnap, scheduleCurvePaint]);

  const markUserScroll = useCallback(() => {
    if (!synced || !lines.length) return;
    userScrolling.current = true;
    clearTimeout(userScrollResetTimer.current);
    userScrollResetTimer.current = setTimeout(() => { userScrolling.current = false; }, 450);
    // Cancel any running snap/return glide immediately so user input feels direct.
    if (glide.current) {
      glide.current.stop();
      cancelAnimationFrame(clearProgrammaticRaf.current);
      programmaticScroll.current = false;
    }
  }, [synced, lines.length]);

  // Lyric times are song-relative; a preview stream starts at trial.start.
  const onSeek = useCallback((time: number) => {
    dismissRuler();
    seek(Math.max(0, time - offset));
    if (!playing) togglePlay();
  }, [dismissRuler, seek, offset, playing, togglePlay]);

  if (!songId) return <div className={styles.status}>选择一首歌曲开始播放</div>;
  if (lyrics.loading) return <div className={styles.status}><Spinner size={18} />正在加载歌词</div>;
  if (lyrics.error) return <div className={styles.status}>歌词加载失败<button type="button" className={styles.retry} onClick={lyrics.retry}>重试</button></div>;
  if (lyrics.data?.instrumental) return <div className={styles.status}>纯音乐，请欣赏</div>;
  if (!lines.length) return <div className={styles.status}>暂无歌词</div>;

  const visibleRulerIndex = synced && lines.length ? (rulerIndex ?? (hovering ? Math.max(0, active) : null)) : null;
  const rulerLine = visibleRulerIndex !== null ? lines[visibleRulerIndex] : undefined;
  const rulerTime = rulerLine ? Math.max(0, rulerLine.time - offset) : 0;
  const rulerInChorus = Boolean(activeChorus && rulerLine && rulerTime >= activeChorus.start && rulerTime <= activeChorus.end);

  return (
    <div
      className={styles.panelWrap}
      onPointerEnter={event => {
        if (event.pointerType !== 'mouse') return;
        hoveringRef.current = true;
        setHovering(true);
      }}
      onPointerLeave={() => {
        hoveringRef.current = false;
        setHovering(false);
        dismissRuler();
      }}
    >
      <div
        ref={container}
        className={cn(
          styles.lines,
          browsing && styles.browsing,
          !synced && styles.unsynced,
          prefs.lyricsBlurInactive && styles.blurInactive,
          isCentered && styles.centered,
          curveStyle === 'wheel' && styles.styleWheel,
          curveStyle === 'drum' && styles.styleDrum,
        )}
        style={{ '--lyric-size': `${prefs.lyricsFontSize}px` } as React.CSSProperties}
        // Own scroller: wheel browses lyrics, and chains to the page (comments) at either end.
        data-scroll-native
        onWheel={markUserScroll}
        onTouchStart={markUserScroll}
        onScroll={handleUserScroll}
        aria-label="歌词"
      >
        <LineList
          lines={lines}
          active={active}
          targeted={visibleRulerIndex}
          chorusStartIndex={chorusStartIndex}
          cascadeKey={cascadeKey}
          synced={synced}
          onSeek={onSeek}
          translation={prefs.lyricsShowTranslation}
          offsetSeconds={offset}
          centered={isCentered}
        />
      </div>

      <AnimatePresence>
        {rulerLine && (
          <motion.div
            key="seek-ruler"
            className={styles.seekRuler}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefs.reduceMotion ? 0 : 0.16 }}
            aria-label="寻句定位标尺"
          >
            <span className={styles.rulerTick} aria-hidden />
            <span className={styles.rulerHairline} aria-hidden />
            <div className={cn(styles.rulerActions, rulerInChorus && styles.rulerActionsChorus)}>
              <span className={styles.rulerTime}>
                {rulerInChorus && <Flame size={10} fill="currentColor" strokeWidth={0} aria-hidden />}
                {formatTime(rulerTime)}
              </span>
              <button
                type="button"
                className={styles.rulerPlay}
                onClick={() => onSeek(rulerLine.time)}
                aria-label={`从 ${formatTime(rulerTime)} 开始播放`}
                data-tooltip={`从 ${formatTime(rulerTime)} 开始播放`}
              >
                <Play size={11} fill="currentColor" strokeWidth={0} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
