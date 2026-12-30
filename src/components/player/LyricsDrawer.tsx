'use client';

import { AnimatePresence, motion, useMotionValueEvent, useTransform } from 'framer-motion';
import { ChevronDown, ChevronsDown, ChevronsUp, GalleryHorizontal } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Cover } from '@/components/common/Cover';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import { cn } from '@/lib/cn';
import { useSettings } from '@/lib/settings';
import { CoverFlow } from './coverflow/CoverFlow';
import { CommentsPage } from './drawer/CommentsPage';
import { FluidBackdrop } from './drawer/FluidBackdrop';
import { SharedCoverFlight, type CoverFlight } from './drawer/SharedCoverFlight';
import { Stage } from './drawer/Stage';
import { LyricsPlayerBar } from './LyricsPlayerBar';
import { advanceLazyCommentsVisit, shouldMountLazyComments } from './lazy-comments';
import { usePlayer } from './player-store';
import { usePageSnap } from './use-page-snap';
import { useIdlePlayerBar } from './use-idle-player-bar';
import { useLatest } from '@/lib/use-latest';
import { useCoverTint } from './visualizer/cover-tint';
import { ProgressVisualizer } from './visualizer/Visualizer';
import { VisualizerPicker } from './visualizer/VisualizerPicker';
import styles from './LyricsDrawer.module.css';

/**
 * Full-window lyrics page with two snapping pages: lyrics, then comments.
 * Wheel/trackpad pulls the comments up with resistance; a short pull springs
 * back, a long pull (or flick) slides the comments page up to the top.
 * A dedicated dark player bar replaces the main one while open.
 */
export function LyricsDrawer() {
  const { lyricsOpen, closeLyrics, track, playing, queueOpen } = usePlayer();
  const { lyricsBackground, lyricsKeepAwake, lyricsLayout, lyricsVisualizer, reduceMotion } = useSettings();
  const isBackdropMode = lyricsVisualizer === 'backdrop';
  const backdropTint = useCoverTint(isBackdropMode ? track.cover : undefined, track.coverSeed);

  // 设置 › 歌词页 › 保持屏幕常亮: hold a screen wake lock while lyrics are open and playing.
  useEffect(() => {
    if (!lyricsOpen || !playing || !lyricsKeepAwake || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let released = false;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(sentinel => { if (released) void sentinel.release(); else lock = sentinel; }).catch(() => undefined);
    };
    acquire();
    // The OS drops the lock when the window is hidden; take it again on return.
    document.addEventListener('visibilitychange', acquire);
    return () => { released = true; document.removeEventListener('visibilitychange', acquire); void lock?.release().catch(() => undefined); };
  }, [lyricsOpen, playing, lyricsKeepAwake]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportElement, setViewportElement] = useState<HTMLDivElement | null>(null);
  const bindViewport = useCallback((element: HTMLDivElement | null) => {
    viewportRef.current = element;
    setViewportElement(element);
  }, []);
  const viewport = useCallback(() => viewportRef.current, []);
  const snap = usePageSnap(viewport, lyricsOpen && Boolean(track.songId));
  const { goTo, onWheel } = snap;
  // 0 → 1 as the track moves from the lyrics page to the comments page.
  const progress = useTransform(snap.y, value => Math.min(1, Math.max(0, -value / (viewportRef.current?.clientHeight || 1))));
  // Stage opacity reaches zero at 0.8. Stop its live work only once the page
  // transition has hidden it, then resume before it becomes visible again.
  const [stageInView, setStageInView] = useState(true);
  useMotionValueEvent(progress, 'change', value => {
    const visible = value < 0.8;
    if (visible !== stageInView) setStageInView(visible);
  });
  const compactOpacity = useTransform(progress, [0.4, 0.9], [0, 1]);
  // Keep one button on the seam, just inside the visible page at either end.
  const switchY = useTransform(progress, [0, 1], ['-100%', '0%']);
  const onComments = snap.page === 1;
  const commentsIdentity = `${track.source ?? ''}:${track.id}`;
  const commentsEnabled = lyricsOpen && Boolean(track.songId);
  const [commentsVisit, setCommentsVisit] = useState(() => advanceLazyCommentsVisit(null, commentsIdentity, snap.page, commentsEnabled));
  const currentCommentsVisit = advanceLazyCommentsVisit(commentsVisit, commentsIdentity, snap.page, commentsEnabled);
  if (currentCommentsVisit !== commentsVisit) setCommentsVisit(currentCommentsVisit);
  const mountComments = shouldMountLazyComments(currentCommentsVisit, commentsIdentity, commentsEnabled);

  // 封面流: the queue as a shelf of records, grown out of the artwork.
  // 'closing' keeps it mounted while the records return into the artwork.
  const [flow, setFlow] = useState<'closed' | 'open' | 'closing'>('closed');
  const [flowSession, setFlowSession] = useState(lyricsOpen);
  const [flight, setFlight] = useState<CoverFlight | null>(null);
  const [flightHiding, setFlightHiding] = useState(false);
  const flightSeq = useRef(0);
  const lastStageRect = useRef<CoverFlight['from'] | null>(null);
  if (flowSession !== lyricsOpen) {
    setFlowSession(lyricsOpen);
    setFlow('closed');
    setFlightHiding(lyricsOpen && !reduceMotion && lyricsLayout !== 'lyrics' && !isBackdropMode);
  }
  const openFlow = useCallback(() => setFlow(current => (current === 'closed' ? 'open' : current)), []);
  const closeFlow = useCallback(() => setFlow(current => (current === 'open' ? 'closing' : current)), []);
  const finishFlow = useCallback(() => setFlow('closed'), []);
  const flowUp = flow !== 'closed';
  const stageVisible = lyricsOpen && stageInView && !flowUp;
  const showPageSwitch = Boolean(track.songId) && !flowUp;
  const switchLabel = onComments ? '回到歌词' : '查看评论';

  useEffect(() => {
    if (!lyricsOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[aria-label="MV 播放器"]')) return;
      // Escape steps back: comments → lyrics → closed.
      if (onComments) goTo(0); else closeLyrics();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lyricsOpen, closeLyrics, onComments, goTo]);

  const [drawer, setDrawer] = useState<HTMLElement | null>(null);

  const wasOpen = useRef(lyricsOpen);

  // Shared-element flight between the bottom player bar thumbnail and the stage artwork.
  useLayoutEffect(() => {
    const justOpened = !wasOpen.current && lyricsOpen;
    const justClosed = wasOpen.current && !lyricsOpen;

    const readThumb = (): CoverFlight['from'] | null => {
      const el = document.querySelector<HTMLElement>('[data-player-thumb]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return { left: r.left, top: r.top, width: r.width, height: r.height, radius: Number(el.dataset.thumbRadius ?? 8) };
    };
    const readStage = (root: HTMLElement | null): CoverFlight['to'] | null => {
      const holder = root?.querySelector<HTMLElement>('[data-flow-origin]');
      const shape = holder?.querySelector<HTMLElement>('[data-flow-shape]') ?? holder;
      if (!holder || !shape) return null;
      const r = shape.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const radius = Math.min(Number(holder.dataset.flowRadius ?? 18), r.width / 2);
      return { left: r.left, top: r.top, width: r.width, height: r.height, radius };
    };

    if (lyricsOpen && drawer && justOpened) {
      wasOpen.current = true;
      if (reduceMotion || lyricsLayout === 'lyrics' || isBackdropMode) return;
      const from = readThumb();
      const to = readStage(drawer);
      if (!from || !to) { queueMicrotask(() => setFlightHiding(false)); return; }
      lastStageRect.current = to;
      const id = ++flightSeq.current;
      queueMicrotask(() => setFlight({ id, from, to, src: track.cover, seed: track.coverSeed, direction: 'in' }));
      return;
    }

    if (justClosed) {
      wasOpen.current = false;
      if (reduceMotion || lyricsLayout === 'lyrics' || isBackdropMode) return;
      const to = readThumb();
      const from = readStage(drawer) ?? lastStageRect.current;
      if (!from || !to) return;
      const id = ++flightSeq.current;
      queueMicrotask(() => setFlight({ id, from, to, src: track.cover, seed: track.coverSeed, direction: 'out' }));
    }
  }, [lyricsOpen, drawer, reduceMotion, lyricsLayout, isBackdropMode, track.cover, track.coverSeed]);

  // Keep the latest stage rect updated while open so closing always knows where to fly from.
  useEffect(() => {
    if (!lyricsOpen || !drawer || onComments || flowUp) return;
    const holder = drawer.querySelector<HTMLElement>('[data-flow-origin]');
    const shape = holder?.querySelector<HTMLElement>('[data-flow-shape]') ?? holder;
    if (!holder || !shape) return;
    const r = shape.getBoundingClientRect();
    if (r.width && r.height) {
      lastStageRect.current = { left: r.left, top: r.top, width: r.width, height: r.height, radius: Math.min(Number(holder.dataset.flowRadius ?? 18), r.width / 2) };
    }
  }, [lyricsOpen, drawer, onComments, flowUp, track.id, lyricsLayout]);

  // Native listener: React's wheel handlers are passive and cannot preventDefault.
  const barRef = useRef<HTMLDivElement>(null);
  const barHidden = useIdlePlayerBar(drawer, lyricsOpen && !onComments && !queueOpen);
  useEffect(() => {
    if (!drawer) return;
    drawer.addEventListener('wheel', onWheel, { passive: false });
    return () => drawer.removeEventListener('wheel', onWheel);
  }, [drawer, onWheel]);

  // A sideways trackpad swipe on the lyrics page opens the 封面流.
  const flowSwipe = useLatest({ enabled: !onComments && !flowUp, openFlow });
  useEffect(() => {
    if (!drawer) return;
    let pull = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onSwipe = (event: WheelEvent) => {
      if (!flowSwipe.current.enabled || event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.2) return;
      pull += event.deltaX;
      clearTimeout(idle);
      idle = setTimeout(() => { pull = 0; }, 180);
      if (Math.abs(pull) > 60) { pull = 0; flowSwipe.current.openFlow(); }
    };
    drawer.addEventListener('wheel', onSwipe, { passive: true });
    return () => { clearTimeout(idle); drawer.removeEventListener('wheel', onSwipe); };
  }, [drawer, flowSwipe]);

  // New song: back to its lyrics.
  useEffect(() => { goTo(0); }, [track.id, track.source, goTo]);

  // Bottom strips stand exactly on the bar's progress rail: measure where it is.
  const [railBottom, setRailBottom] = useState<number>();
  useEffect(() => {
    const rail = drawer?.querySelector<HTMLElement>('[data-lyrics-progress] [role="slider"]');
    const bar = barRef.current;
    if (!drawer || !rail || !bar) return;
    const place = () => {
      const box = bar.getBoundingClientRect();
      const slider = rail.getBoundingClientRect();
      // Centre of the slider = the rail line.
      setRailBottom(Math.round(box.bottom - (slider.top + slider.height / 2)));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(drawer);
    observer.observe(bar);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [drawer]);

  const useSharedFlight = !reduceMotion && lyricsLayout !== 'lyrics' && !isBackdropMode;

  return (
    <>
      <AnimatePresence>
        {lyricsOpen && (
          <motion.section
            ref={setDrawer}
            className={cn(styles.drawer, isBackdropMode && styles.drawerImmersive)}
            style={isBackdropMode ? { '--immersive-tint': backdropTint } as CSSProperties : undefined}
            data-theme="dark"
            data-player-surface
            data-lyrics-drawer
            role="dialog"
            aria-modal="true"
            aria-label="歌词"
            initial={useSharedFlight ? { opacity: 0 } : { y: '100%' }}
            animate={useSharedFlight ? { opacity: 1 } : { y: 0 }}
            exit={useSharedFlight ? { opacity: 0 } : { y: '100%' }}
            transition={useSharedFlight ? { duration: 0.32, ease: [0.22, 1, 0.36, 1] } : { type: 'spring', stiffness: 260, damping: 32 }}
          >
            {/* 沉浸封面 mode: sharp full-bleed cover feathered seamlessly into a deep artwork-tinted canvas. */}
            {isBackdropMode ? (
              <div
                className={cn(
                  styles.immersiveBackdrop,
                  lyricsLayout !== 'standard' && styles.immersiveBackdropFull,
                  (onComments || flowUp) && styles.immersiveBackdropDimmed,
                )}
                aria-hidden
              >
                <AnimatePresence mode="sync" initial={false}>
                  <motion.div
                    key={`${track.id}:${track.cover ?? ''}`}
                    className={styles.immersiveArtFrame}
                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 1.03 }}
                    animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduceMotion ? 0.15 : 0.55, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <Cover seed={track.coverSeed} src={track.cover} className={styles.immersiveArt} />
                  </motion.div>
                </AnimatePresence>
                <div className={styles.immersiveVignette} />
              </div>
            ) : lyricsBackground === 'fluid' ? (
              <FluidBackdrop src={track.cover} seed={track.coverSeed} playing={playing} reduceMotion={reduceMotion} />
            ) : (
              <div className={cn(styles.backdrop, lyricsBackground === 'plain' && styles.backdropPlain)} aria-hidden>
                {lyricsBackground === 'cover' && <Cover seed={track.coverSeed} src={track.cover} className={styles.backdropCover} />}
              </div>
            )}

          {/* Bottom strips sit on the backdrop, under the lyrics and the bar (never covering text). */}
          <motion.div className={styles.strip} style={railBottom !== undefined ? { bottom: railBottom } : undefined} animate={{ y: barHidden ? (railBottom ?? 78) : 0 }} transition={{ duration: reduceMotion ? 0 : 0.35, ease: [0.22, 1, 0.36, 1] }} aria-hidden>
            <ProgressVisualizer visible={stageVisible} />
          </motion.div>

          <div className={styles.topBar}>
            <motion.button type="button" className={styles.close} onClick={closeLyrics} aria-label="收起歌词" data-tooltip="收起" data-tooltip-placement="right" data-tooltip-shortcut="Esc" whileHover={{ y: 2 }} whileTap={{ scale: 0.9 }}>
              <ChevronDown size={24} strokeWidth={1.5} />
            </motion.button>
            <motion.div className={styles.compact} style={{ opacity: compactOpacity }} aria-hidden={!onComments} inert={!onComments}>
              <Cover seed={track.coverSeed} src={track.cover} size={32} radius={6} />
              <span className={styles.compactText}>
                <strong className={styles.compactTitle}><span className={styles.compactTitleText}>{track.title}</span><TrackTitleCopy title={track.title} /></strong>
                <small className={styles.compactArtist}>{track.artist}</small>
              </span>
            </motion.div>
            <div className={styles.topActions}>
              {!onComments && (
                <button type="button" className={styles.jump} onClick={flowUp ? closeFlow : openFlow} aria-pressed={flowUp} data-tooltip={flowUp ? '返回歌词 (Esc)' : '展开专辑流动切歌（左右滑动也可打开）'}>
                  <GalleryHorizontal size={15} strokeWidth={1.6} />
                  {flowUp ? '返回歌词' : '流动切歌'}
                </button>
              )}
              {track.songId && !flowUp && (
                <button type="button" className={styles.jump} onClick={() => goTo(onComments ? 0 : 1)}>
                  {onComments ? <ChevronsUp size={15} strokeWidth={1.6} /> : <ChevronsDown size={15} strokeWidth={1.6} />}
                  {onComments ? '回到歌词' : '查看评论'}
                </button>
              )}
              <VisualizerPicker />
            </div>
          </div>

          <div ref={bindViewport} className={styles.viewport}>
            <motion.div className={styles.track} style={{ y: snap.y }} data-page-switch={showPageSwitch || undefined}>
              <div className={styles.page} inert={onComments}>
                <Stage progress={progress} visible={stageVisible} flowActive={flowUp} hideArt={flightHiding || flight?.direction === 'out'} onOpenFlow={onComments ? undefined : openFlow} />
              </div>
              <div className={styles.page} inert={!onComments}>
                {mountComments && track.songId && <CommentsPage key={commentsIdentity} songId={track.songId} source={track.source} />}
              </div>
              {showPageSwitch && (
                <motion.div className={styles.switchZone} style={{ y: switchY }} data-reduce-motion={reduceMotion}>
                  <button
                    type="button"
                    className={styles.pageSwitch}
                    onClick={() => goTo(onComments ? 0 : 1)}
                    aria-label={switchLabel}
                    data-up={onComments}
                  >
                    <ChevronDown size={16} strokeWidth={1.8} aria-hidden />
                  </button>
                </motion.div>
              )}
            </motion.div>
          </div>

          {flowUp && (
            <CoverFlow
              drawer={drawer}
              viewport={viewportElement}
              closing={flow === 'closing'}
              onRequestClose={closeFlow}
              onClosed={finishFlow}
            />
          )}

          <motion.div
            ref={barRef}
            className={styles.playerBar}
            data-lyrics-player-bar
            inert={barHidden}
            aria-hidden={barHidden}
            initial={false}
            animate={{ y: barHidden ? '100%' : 0, opacity: barHidden ? 0 : 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <LyricsPlayerBar onComments={() => goTo(1)} />
          </motion.div>
        </motion.section>
      )}
      </AnimatePresence>
      {flight && (
        <SharedCoverFlight
          flight={flight}
          onDone={id => {
            if (flightSeq.current === id) {
              setFlight(null);
              setFlightHiding(false);
            }
          }}
        />
      )}
    </>
  );
}
