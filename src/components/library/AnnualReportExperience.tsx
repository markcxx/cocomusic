'use client';

import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  type PanInfo,
} from 'framer-motion';
import localFont from 'next/font/local';
import {
  ArrowRight,
  ChevronsUp,
  Download,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cover } from '@/components/common/Cover';
import { AnimatedNumber } from '@/components/insights/AnimatedNumber';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import { toast } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { AnnualReport } from '@/lib/me-client';
import { useSettings } from '@/lib/settings';
import type { Track } from '@/types/music';
import {
  CHINESE_MONTHS,
  SOURCE_BAR_COLORS,
  SOURCE_SHORT_LABELS,
  buildAnnualSlides,
  formatClock24,
  formatDurationParts,
  formatIsoDateZh,
  formatMmDdDot,
  formatMonthDayZh,
} from './annual-slides';
import { exportAnnualSlidePng } from './poster-export';
import styles from './AnnualReportExperience.module.css';

const geo = localFont({ src: '../../../public/fonts/Geo-Regular.ttf', display: 'swap' });

const EASE_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const AUTO_ADVANCE_MS = 6500;

const overlayContainer = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.068,
      delayChildren: 0.12,
    },
  },
};

const overlayItem = {
  hidden: { opacity: 0, y: 16, filter: 'blur(3px)' },
  visible: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.54, ease: EASE_EXPO },
  },
};

const overlayItemReduced = {
  hidden: { opacity: 1, y: 0, filter: 'blur(0px)' },
  visible: { opacity: 1, y: 0, filter: 'blur(0px)' },
};

export interface AnnualReportExperienceProps {
  report: AnnualReport;
  years: number[];
  onSelectYear?: (year: number) => void;
  onClose?: () => void;
  onPlayTrack?: (track: Track) => void;
  playingTrackId?: string | null;
  previewLoadingId?: string | null;
}

/**
 * Single-page vertical cinematic story experience for CoCo Music's 12-chapter Annual Report.
 *
 * - Focuses on ONE crisp 9:16 illustrated poster at a time with all typography, rolling
 *   odometer numbers, and interactive micro-charts composed directly on the poster sky.
 * - Replaces traditional `<` `>` carousel buttons with tactile vertical drag/flick,
 *   inertial wheel/trackpad scrolling, optional story auto-advance with live progress bars,
 *   and a minimal vertical chapter scrubber rail.
 * - Surrounds the poster with a luminous, palette-matched living aurora backdrop (no black void).
 */
export function AnnualReportExperience({
  report,
  years,
  onSelectYear,
  onClose,
  onPlayTrack,
  playingTrackId,
  previewLoadingId,
}: AnnualReportExperienceProps) {
  const { reduceMotion } = useSettings();
  const slides = useMemo(() => buildAnnualSlides(report), [report]);
  const [indexState, setIndexState] = useState({ year: report.year, index: 0, dir: 1 });
  const [autoPlay, setAutoPlay] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const wheelLock = useRef(0);
  const dragConsumed = useRef(false);

  const index = indexState.year === report.year ? Math.min(indexState.index, slides.length - 1) : 0;
  const direction = indexState.year === report.year ? indexState.dir : 1;
  const current = slides[index] ?? slides[0];

  // Smooth spring-driven subtle 3D physical card tilt & specular sheen on mouse move
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const smoothX = useSpring(pointerX, { stiffness: 165, damping: 24, mass: 0.45 });
  const smoothY = useSpring(pointerY, { stiffness: 165, damping: 24, mass: 0.45 });
  const rotateY = useTransform(smoothX, [-0.5, 0.5], [-3, 3]);
  const rotateX = useTransform(smoothY, [-0.5, 0.5], [3, -3]);
  const sheenX = useTransform(smoothX, [-0.5, 0.5], ['18%', '82%']);
  const sheenY = useTransform(smoothY, [-0.5, 0.5], ['16%', '84%']);

  const handleCardPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (reduceMotion || event.pointerType !== 'mouse') return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerX.set((event.clientX - rect.left) / rect.width - 0.5);
    pointerY.set((event.clientY - rect.top) / rect.height - 0.5);
  };

  const handleCardPointerLeave = () => {
    pointerX.set(0);
    pointerY.set(0);
    setIsHolding(false);
  };

  const go = useCallback((nextIdx: number) => {
    setIndexState(prev => {
      const cur = prev.year === report.year ? prev.index : 0;
      const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
      if (clamped === cur && prev.year === report.year) return prev;
      return { year: report.year, index: clamped, dir: clamped >= cur ? 1 : -1 };
    });
    setProgress(0);
    setHoveredMonth(null);
    setHoveredHour(null);
  }, [report.year, slides.length]);

  const startStory = useCallback(() => {
    if (slides.length <= 1) return;
    setAutoPlay(true);
    go(1);
  }, [go, slides.length]);

  const toggleAutoPlay = useCallback(() => {
    setAutoPlay(prev => {
      const next = !prev;
      if (next && index === slides.length - 1 && slides.length > 1) {
        go(0);
      }
      return next;
    });
  }, [go, index, slides.length]);

  // Smooth auto-advance story timer (pauses on cover, finale, hover over charts, or hold)
  const storyRunning =
    autoPlay
    && slides.length > 1
    && index < slides.length - 1
    && !isHolding
    && hoveredMonth === null
    && hoveredHour === null;

  useEffect(() => {
    if (!storyRunning) return;
    let frame = 0;
    let lastTime = performance.now();
    let elapsed = progress * AUTO_ADVANCE_MS;

    const tick = (now: number) => {
      const dt = Math.min(100, now - lastTime);
      lastTime = now;
      elapsed += dt;
      if (elapsed >= AUTO_ADVANCE_MS) {
        go(index + 1);
        return;
      }
      setProgress(elapsed / AUTO_ADVANCE_MS);
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Intentionally omit `progress` so RAF maintains smooth continuity across pause/resume.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyRunning, index, go]);

  // Preload adjacent illustrations so transitions never flicker
  useEffect(() => {
    const nearby = [slides[index + 1], slides[index - 1], slides[index + 2]].filter(Boolean);
    for (const s of nearby) {
      const img = new Image();
      img.src = s.artSrc;
    }
  }, [index, slides]);

  // Keyboard navigation
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && onClose) { event.preventDefault(); onClose(); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); go(index + 1); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
      else if (event.key === ' ') { event.preventDefault(); toggleAutoPlay(); }
      else if (event.key === 'Home') { event.preventDefault(); go(0); }
      else if (event.key === 'End') { event.preventDefault(); go(slides.length - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, index, onClose, slides.length, toggleAutoPlay]);

  // Smooth debounced wheel / trackpad scrolling (vertical & horizontal)
  const handleWheel = (event: React.WheelEvent) => {
    if (Math.max(Math.abs(event.deltaY), Math.abs(event.deltaX)) < 18) return;
    const now = Date.now();
    if (now - wheelLock.current < 460) return;
    wheelLock.current = now;
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    go(delta > 0 ? index + 1 : index - 1);
  };

  // Tactile vertical flick/drag on the poster itself
  const handleDragStart = () => {
    dragConsumed.current = true;
    setIsHolding(true);
  };

  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    setIsHolding(false);
    window.setTimeout(() => { dragConsumed.current = false; }, 120);
    if (info.offset.y < -54 || info.velocity.y < -360) {
      go(index + 1);
    } else if (info.offset.y > 54 || info.velocity.y > 360) {
      go(index - 1);
    }
  };

  // Tap poster to advance (left 25% goes back, right 75% goes forward — like Stories)
  const handleCardTap = (event: React.MouseEvent<HTMLElement>) => {
    if (dragConsumed.current) return;
    const target = event.target as HTMLElement;
    if (target.closest('button') || target.closest('[data-interactive="true"]')) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const relX = (event.clientX - rect.left) / rect.width;
    if (relX < 0.26) {
      if (index > 0) go(index - 1);
    } else if (index < slides.length - 1) {
      go(index + 1);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportAnnualSlidePng(report, current);
      toast.success(`已保存「${current.chapterName}」高清海报`);
    } catch {
      toast.error('海报保存失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  const stopInteractive = (event: React.PointerEvent) => {
    event.stopPropagation();
  };

  const duration = useMemo(() => formatDurationParts(report.totalMinutes), [report.totalMinutes]);
  const maxMonthCount = useMemo(() => Math.max(1, ...report.monthly.map(m => m.count)), [report.monthly]);
  const maxHourCount = useMemo(() => Math.max(1, ...report.hourly), [report.hourly]);
  const yearCoveragePct = Math.min(100, Math.round((report.activeDays / 365) * 100));
  const dailyAvgPlays = report.activeDays > 0 ? (report.totalPlays / report.activeDays).toFixed(1) : '0';
  const albumEquivalent = Math.max(1, Math.round(report.totalMinutes / 42));
  const avgReplays = report.uniqueTracks > 0 ? (report.totalPlays / report.uniqueTracks).toFixed(1) : '1.0';
  const coverSamples = useMemo(() => report.topTracks.filter(t => t.cover).slice(0, 4), [report.topTracks]);

  const itemVar = reduceMotion ? overlayItemReduced : overlayItem;
  const topTrackId = report.topTrack?.track?.id ?? report.topTrack?.trackId ?? null;
  const isTopTrackPlaying = Boolean(topTrackId && playingTrackId === topTrackId);
  const isTopTrackLoading = Boolean(topTrackId && previewLoadingId === topTrackId);

  return (
    <div
      className={cn(styles.stage, current.dark ? styles.stageDark : styles.stageLight)}
      onWheel={handleWheel}
      style={{
        '--slide-bg': current.bg,
        '--chrome-ink': current.ink,
        '--chrome-sub': current.subInk,
        '--chrome-accent': current.accent,
      } as React.CSSProperties}
    >
      {/* Living Luminous Atmosphere (bright pastel mist on light chapters, starry glow on dark chapters) */}
      <AnimatePresence mode="sync">
        <motion.img
          key={current.artSrc}
          src={current.artSrc}
          alt=""
          aria-hidden
          className={styles.ambientImg}
          initial={reduceMotion ? false : { opacity: 0, scale: 1.14 }}
          animate={{ opacity: 1, scale: 1.05 }}
          exit={reduceMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.78, ease: EASE_EXPO }}
        />
      </AnimatePresence>
      <div className={styles.ambientOrbA} aria-hidden />
      <div className={styles.ambientOrbB} aria-hidden />
      <div className={styles.ambientVeil} aria-hidden />

      {/* Minimal Floating Top Header Chrome */}
      <header className={styles.topChrome}>
        <div className={styles.brandChip}>
          <img src="/images/logo.svg?v=wisteria-v1" alt="" className={styles.chromeLogo} draggable={false} />
          <span className={cn(geo.className, styles.chromeWord)}>CoCo</span>
          <span className={styles.chromeSep} aria-hidden />
          <span className={styles.chromeMeta}>
            {String(index + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')} · {current.chapterName}
          </span>
        </div>

        <div className={styles.topRight}>
          {years.length > 1 && onSelectYear && (
            <div className={styles.yearSwitch} role="tablist" aria-label="切换年份">
              {years.map(y => (
                <button
                  key={y}
                  type="button"
                  role="tab"
                  aria-selected={y === report.year}
                  className={cn(styles.yearBtn, y === report.year && styles.yearBtnActive)}
                  onClick={() => onSelectYear(y)}
                >
                  {y}
                </button>
              ))}
            </div>
          )}

          {slides.length > 1 && (
            <button
              type="button"
              className={cn(styles.chromePill, autoPlay && styles.chromePillActive)}
              onClick={toggleAutoPlay}
              title={autoPlay ? '暂停自动翻页 (空格)' : '开启电影式自动播放 (空格)'}
            >
              {autoPlay ? <Pause size={13} strokeWidth={2} /> : <Play size={13} fill="currentColor" strokeWidth={0} />}
              <span>{autoPlay ? '自动放映中' : '自动放映'}</span>
            </button>
          )}

          <button
            type="button"
            className={styles.chromePill}
            disabled={exporting}
            onClick={handleExport}
            title="导出当前页 900×1600 高清海报"
          >
            <Download size={14} strokeWidth={1.8} />
            <span>{exporting ? '保存中…' : '保存海报'}</span>
          </button>

          {onClose && (
            <button type="button" className={styles.chromeIconBtn} onClick={onClose} aria-label="关闭年度报告">
              <X size={18} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </header>

      {/* Center Single-Poster Stage + Minimal Right Vertical Story Scrubber */}
      <main className={styles.centerStage}>
        <div className={styles.posterCluster}>
          {/* Single Centered 9:16 Poster with Physical 3D Tilt & Vertical Drag-to-Flip */}
          <motion.div
            className={styles.posterTilt}
            onPointerMove={handleCardPointerMove}
            onPointerLeave={handleCardPointerLeave}
            style={reduceMotion ? undefined : { rotateX, rotateY }}
          >
            <div className={styles.posterShell}>
              {/* Sleek Story Progress Bars tucked seamlessly inside top of poster */}
              <div className={styles.storyBarsInside} role="tablist" aria-label="章节进度">
                {slides.map((s, i) => {
                  const done = i < index;
                  const active = i === index;
                  const fillScale = done ? 1 : active ? (autoPlay && index < slides.length - 1 ? Math.max(0.04, progress) : 1) : 0;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={`${i + 1}. ${s.chapterName}`}
                      className={cn(styles.storySegTrack, current.dark && styles.storySegDark)}
                      onClick={() => go(i)}
                    >
                      <span
                        className={styles.storySegFill}
                        style={{
                          transform: `scaleX(${fillScale})`,
                          opacity: active || done ? 1 : 0,
                        }}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Vertical Depth-Glide Slide Transition */}
              <AnimatePresence mode="wait" custom={direction} initial={false}>
                <motion.article
                  key={`${report.year}:${current.id}`}
                  className={cn(styles.slideCanvas, current.dark && styles.slideDark)}
                  style={{
                    '--ink': current.ink,
                    '--sub-ink': current.subInk,
                  } as React.CSSProperties}
                  custom={direction}
                  initial={reduceMotion ? false : {
                    opacity: 0,
                    y: direction > 0 ? 52 : -48,
                    scale: 0.96,
                  }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    scale: 1,
                  }}
                  exit={reduceMotion ? undefined : {
                    opacity: 0,
                    y: direction > 0 ? -40 : 44,
                    scale: 0.95,
                    transition: { duration: 0.28, ease: [0.4, 0, 1, 1] },
                  }}
                  transition={{ duration: 0.48, ease: EASE_EXPO }}
                  drag={slides.length > 1 ? 'y' : false}
                  dragConstraints={{ top: 0, bottom: 0 }}
                  dragElastic={0.22}
                  onDragStart={handleDragStart}
                  onDragEnd={handleDragEnd}
                  onPointerDown={() => setIsHolding(true)}
                  onPointerUp={() => setIsHolding(false)}
                  onClick={handleCardTap}
                >
                  {/* Full-bleed 9:16 3D illustration with gentle Ken Burns breath */}
                  <motion.img
                    src={current.artSrc}
                    alt={current.chapterName}
                    className={styles.slideArt}
                    draggable={false}
                    initial={reduceMotion ? false : { scale: 1.065 }}
                    animate={{ scale: 1 }}
                    transition={{ duration: 7.4, ease: 'easeOut' }}
                  />

                  {/* Subtle specular glass reflection following mouse pointer */}
                  {!reduceMotion && (
                    <motion.div
                      className={styles.specularSheen}
                      aria-hidden
                      style={{
                        '--sheen-x': sheenX,
                        '--sheen-y': sheenY,
                      } as React.CSSProperties}
                    />
                  )}

                  {/* CoCo BrandMark positioned cleanly under the story progress strip */}
                  <div className={styles.brandOverlay} aria-hidden>
                    <img src="/images/logo.svg?v=wisteria-v1" alt="" className={styles.brandLogo} draggable={false} />
                    <span className={cn(geo.className, styles.brandWord)}>CoCo</span>
                  </div>

                  {/* ALL Data, Typography & Interactive Micro-Charts ON the Poster Sky */}
                  <motion.div
                    className={cn(
                      styles.contentBox,
                      current.align === 'center' && styles.alignCenter,
                      current.align === 'right' && styles.alignRight,
                    )}
                    variants={overlayContainer}
                    initial={reduceMotion ? 'visible' : 'hidden'}
                    animate="visible"
                  >
                    {/* 01 · COVER */}
                    {current.id === 'cover' && (
                      <>
                        <motion.span className={styles.kickerPill} variants={itemVar}>
                          ANNUAL SOUNDPRINT
                        </motion.span>
                        <motion.h1 className={cn(geo.className, styles.coverYear)} variants={itemVar}>
                          {report.year}
                        </motion.h1>
                        <motion.p className={styles.coverTitle} variants={itemVar}>
                          年度听歌报告
                        </motion.p>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          {report.totalPlays > 0
                            ? `${report.activeDays} 天有歌相伴 · ${report.totalPlays.toLocaleString('zh-CN')} 次旋律响起`
                            : '这一年还没有留下播放记录'}
                        </motion.p>
                      </>
                    )}

                    {/* 02 · LISTENING */}
                    {current.id === 'listening' && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>聆听时光</motion.span>
                        <motion.div className={styles.statLine} variants={itemVar}>
                          <span className={styles.bigNumber}>
                            <AnimatedNumber value={duration.value} decimals={duration.decimals} />
                          </span>
                          <span className={styles.bigUnit}>{duration.unit}</span>
                        </motion.div>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          约 {report.totalMinutes.toLocaleString('zh-CN')} 分钟，按下了{' '}
                          <strong>{report.totalPlays.toLocaleString('zh-CN')} 次</strong> 播放。
                        </motion.p>
                        <motion.div className={styles.pillRow} variants={itemVar}>
                          <span className={styles.infoPill}>≈ {albumEquivalent} 张完整专辑</span>
                          <span className={styles.infoPill}>日均 {dailyAvgPlays} 首</span>
                        </motion.div>
                      </>
                    )}

                    {/* 03 · LIBRARY */}
                    {current.id === 'library' && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>耳机里的新天地</motion.span>
                        <motion.h2 className={styles.serifHero} variants={itemVar}>
                          <AnimatedNumber value={report.uniqueTracks} /> 首歌
                        </motion.h2>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          来自 <strong>{report.uniqueArtists.toLocaleString('zh-CN')} 位</strong> 歌手 · 平均重温 {avgReplays} 次
                        </motion.p>
                        {coverSamples.length > 0 && (
                          <motion.div className={styles.coverStrip} variants={itemVar}>
                            {coverSamples.map((t, ci) => (
                              <motion.span
                                key={t.trackId}
                                className={styles.miniCover}
                                initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.9 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                transition={{ duration: 0.45, delay: 0.22 + ci * 0.06, ease: EASE_EXPO }}
                              >
                                <Cover src={t.cover} seed={t.title} size={40} radius={9} />
                              </motion.span>
                            ))}
                          </motion.div>
                        )}
                      </>
                    )}

                    {/* 04 · DAYS */}
                    {current.id === 'days' && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>有歌相伴的日子</motion.span>
                        <motion.h2 className={styles.serifHero} variants={itemVar}>
                          <AnimatedNumber value={report.activeDays} /> 天
                        </motion.h2>
                        <motion.div className={styles.yearMeter} variants={itemVar}>
                          <div className={styles.yearMeterTrack}>
                            <motion.span
                              className={styles.yearMeterFill}
                              initial={reduceMotion ? { width: `${Math.max(6, yearCoveragePct)}%` } : { width: '0%' }}
                              animate={{ width: `${Math.max(6, yearCoveragePct)}%` }}
                              transition={{ duration: 0.85, delay: 0.2, ease: EASE_EXPO }}
                            />
                          </div>
                          <span className={styles.yearMeterLabel}>覆盖全年 {yearCoveragePct}%</span>
                        </motion.div>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          {report.longestStreak > 1
                            ? <>最长连续听歌 <strong>{report.longestStreak} 天</strong>，旋律成了你的日常</>
                            : '每一个有歌相伴的日子都值得被记住'}
                        </motion.p>
                      </>
                    )}

                    {/* 05 · MONTHS */}
                    {current.id === 'months' && report.busiestMonth && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>十二个月的旋律</motion.span>
                        <motion.h2 className={styles.serifHero} variants={itemVar}>
                          {CHINESE_MONTHS[report.busiestMonth.month]}
                        </motion.h2>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          {hoveredMonth !== null
                            ? `${CHINESE_MONTHS[hoveredMonth]}共播放了 ${report.monthly[hoveredMonth - 1]?.count ?? 0} 次`
                            : `播放了 ${report.busiestMonth.count} 次，是今年听歌最多的月份`}
                        </motion.p>
                        <motion.div
                          className={styles.monthChart}
                          data-interactive="true"
                          variants={itemVar}
                          onPointerDown={stopInteractive}
                          onPointerLeave={() => setHoveredMonth(null)}
                        >
                          <div className={styles.monthBars}>
                            {report.monthly.map((m, mi) => {
                              const pct = m.count === 0 ? 14 : Math.max(20, Math.round((m.count / maxMonthCount) * 100));
                              const isPeak = report.busiestMonth?.month === m.month;
                              const isHover = hoveredMonth === m.month;
                              return (
                                <span
                                  key={m.month}
                                  className={styles.monthBarSlot}
                                  onPointerEnter={() => setHoveredMonth(m.month)}
                                >
                                  <motion.i
                                    className={cn(styles.monthBar, (isPeak || isHover) && styles.monthBarPeak)}
                                    initial={reduceMotion ? { height: `${pct}%` } : { height: '8%' }}
                                    animate={{ height: `${pct}%` }}
                                    transition={{ duration: 0.54, delay: 0.14 + mi * 0.028, ease: EASE_EXPO }}
                                  />
                                </span>
                              );
                            })}
                          </div>
                          <div className={styles.monthAxis}>
                            <span>1 月</span>
                            <span>6 月</span>
                            <span>12 月</span>
                          </div>
                        </motion.div>
                      </>
                    )}

                    {/* 06 · PEAK DAY */}
                    {current.id === 'peak-day' && report.busiestDay && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>最热闹的那一天</motion.span>
                        <motion.div className={cn(geo.className, styles.bigDate)} variants={itemVar}>
                          {formatMmDdDot(report.busiestDay.date)}
                        </motion.div>
                        <motion.div className={styles.pillRow} variants={itemVar}>
                          <span className={styles.infoPill}>{formatIsoDateZh(report.busiestDay.date)}</span>
                          <span className={styles.infoPill}>
                            单日 <AnimatedNumber value={report.busiestDay.count} /> 次
                          </span>
                        </motion.div>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          那天循环最多的是 <strong className={styles.peakTrackTitle}><span>《{report.busiestDay.topTitle}》</span><TrackTitleCopy title={report.busiestDay.topTitle} /></strong>
                        </motion.p>
                      </>
                    )}

                    {/* 07 · HOURS */}
                    {current.id === 'hours' && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>你的听歌时钟</motion.span>
                        <motion.div className={styles.clockLine} variants={itemVar}>
                          <span className={cn(geo.className, styles.bigDate)}>
                            {String(report.peakHour).padStart(2, '0')}:00
                          </span>
                          <span className={styles.infoPill}>{report.chronotype}</span>
                        </motion.div>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          {hoveredHour !== null
                            ? `${String(hoveredHour).padStart(2, '0')}:00 时段共播放 ${report.hourly[hoveredHour] ?? 0} 次`
                            : '一天里，你最常在这个时刻戴上耳机'}
                        </motion.p>
                        <motion.div
                          className={styles.hourWave}
                          data-interactive="true"
                          variants={itemVar}
                          onPointerDown={stopInteractive}
                          onPointerLeave={() => setHoveredHour(null)}
                        >
                          <div className={styles.hourBars}>
                            {report.hourly.map((cnt, hr) => {
                              const pct = cnt === 0 ? 12 : Math.max(20, Math.round((cnt / maxHourCount) * 100));
                              const isPeak = hr === report.peakHour;
                              const isHover = hoveredHour === hr;
                              return (
                                <span
                                  key={hr}
                                  className={styles.hourSlot}
                                  onPointerEnter={() => setHoveredHour(hr)}
                                >
                                  <motion.i
                                    className={cn(styles.hourBar, (isPeak || isHover) && styles.hourBarPeak)}
                                    initial={reduceMotion ? { height: `${pct}%` } : { height: '10%' }}
                                    animate={{ height: `${pct}%` }}
                                    transition={{ duration: 0.48, delay: 0.14 + hr * 0.014, ease: EASE_EXPO }}
                                  />
                                </span>
                              );
                            })}
                          </div>
                          <div className={styles.monthAxis}>
                            <span>00:00</span>
                            <span>12:00</span>
                            <span>23:00</span>
                          </div>
                        </motion.div>
                      </>
                    )}

                    {/* 08 · NIGHT */}
                    {current.id === 'night' && report.lateNightTrack && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>夜深时的那首歌</motion.span>
                        <motion.div className={styles.clockLine} variants={itemVar}>
                          <span className={cn(geo.className, styles.bigDate)}>
                            {formatClock24(report.lateNightTrack.playedAt)}
                          </span>
                          <span className={styles.infoPill}>{formatMonthDayZh(report.lateNightTrack.playedAt)} 凌晨</span>
                        </motion.div>
                        <motion.div className={styles.trackGlassPill} data-interactive="true" variants={itemVar} onPointerDownCapture={stopInteractive}>
                          <Cover
                            src={report.lateNightTrack.cover}
                            seed={report.lateNightTrack.title}
                            size={44}
                            radius={10}
                          />
                          <div className={styles.trackGlassMeta}>
                            <div className={styles.reportTrackTitle}>
                              <strong>《{report.lateNightTrack.title}》</strong>
                              <TrackTitleCopy title={report.lateNightTrack.title} />
                            </div>
                            <span>{report.lateNightTrack.artist}</span>
                          </div>
                        </motion.div>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          城市睡去时，这首歌还在耳边亮着微光
                        </motion.p>
                      </>
                    )}

                    {/* 09 · SONG OF THE YEAR */}
                    {current.id === 'song' && report.topTrack && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>年度单曲</motion.span>
                        <motion.div className={styles.songHeroCard} variants={itemVar}>
                          <div className={cn(styles.songCoverWrap, isTopTrackPlaying && styles.songCoverSpin)}>
                            <Cover
                              src={report.topTrack.cover}
                              seed={report.topTrack.title}
                              size={54}
                              radius={12}
                            />
                          </div>
                          <div className={styles.songCardMeta} data-interactive="true" onPointerDownCapture={stopInteractive}>
                            <div className={styles.reportTrackTitle}>
                              <h2 className={styles.songCardTitle}>{report.topTrack.title}</h2>
                              <TrackTitleCopy title={report.topTrack.title} />
                            </div>
                            <span className={styles.songCardArtist}>{report.topTrack.artist}</span>
                          </div>
                        </motion.div>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          从 {formatMonthDayZh(report.topTrack.firstPlayedAt)}初遇起，共循环{' '}
                          <strong><AnimatedNumber value={report.topTrack.count} /> 次</strong>。
                        </motion.p>
                        {report.topTrack.track && onPlayTrack && (
                          <motion.div
                            className={styles.interactiveRow}
                            data-interactive="true"
                            variants={itemVar}
                            onPointerDown={stopInteractive}
                          >
                            <button
                              type="button"
                              className={cn(styles.playPreviewBtn, isTopTrackPlaying && styles.playPreviewActive)}
                              disabled={isTopTrackLoading}
                              onClick={() => onPlayTrack(report.topTrack!.track!)}
                            >
                              {isTopTrackPlaying ? (
                                <>
                                  <Pause size={12} fill="currentColor" strokeWidth={0} />
                                  <span>暂停试听</span>
                                  <span className={styles.miniEq} aria-hidden><i /><i /><i /></span>
                                </>
                              ) : (
                                <>
                                  <Play size={12} fill="currentColor" strokeWidth={0} />
                                  <span>{isTopTrackLoading ? '加载中…' : '听听这首歌'}</span>
                                </>
                              )}
                            </button>
                          </motion.div>
                        )}
                      </>
                    )}

                    {/* 10 · ARTIST OF THE YEAR */}
                    {current.id === 'artist' && report.topArtist && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>年度歌手</motion.span>
                        <motion.div className={styles.artistAvatarRow} variants={itemVar}>
                          <Cover
                            src={report.topArtist.cover}
                            seed={report.topArtist.name}
                            size={52}
                            radius={999}
                            className={styles.artistCircle}
                          />
                        </motion.div>
                        <motion.h2 className={styles.serifHeroWrap} variants={itemVar}>
                          {report.topArtist.name}
                        </motion.h2>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          听过 TA 的 <strong>{report.topArtist.songCount} 首歌</strong>，累计{' '}
                          <strong><AnimatedNumber value={report.topArtist.count} /> 次</strong>
                        </motion.p>
                        {report.topArtists.length > 1 && (
                          <motion.div className={styles.pillRow} variants={itemVar}>
                            {report.topArtists.slice(1, 4).map((a, ai) => (
                              <span key={a.name} className={styles.infoPill}>
                                0{ai + 2} {a.name}
                              </span>
                            ))}
                          </motion.div>
                        )}
                      </>
                    )}

                    {/* 11 · SOURCES */}
                    {current.id === 'sources' && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>音乐从哪里来</motion.span>
                        <motion.h2 className={styles.serifHero} variants={itemVar}>
                          <AnimatedNumber value={report.platforms.length} /> 个音源
                        </motion.h2>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          跨越平台，把喜欢的歌都收在了一起
                        </motion.p>
                        <motion.div className={styles.sourceBar} variants={itemVar}>
                          {report.platforms.map((p, pi) => (
                            <motion.span
                              key={p.source}
                              className={styles.sourceSeg}
                              style={{ backgroundColor: SOURCE_BAR_COLORS[p.source] }}
                              initial={reduceMotion ? { width: `${Math.max(4, p.share * 100)}%` } : { width: '0%' }}
                              animate={{ width: `${Math.max(4, p.share * 100)}%` }}
                              transition={{ duration: 0.65, delay: 0.16 + pi * 0.06, ease: EASE_EXPO }}
                            />
                          ))}
                        </motion.div>
                        <motion.div className={styles.sourceLegend} variants={itemVar}>
                          {report.platforms.slice(0, 4).map(p => (
                            <span key={p.source} className={styles.sourceItem}>
                              <i style={{ backgroundColor: SOURCE_BAR_COLORS[p.source] }} />
                              <span>{SOURCE_SHORT_LABELS[p.source] ?? p.label}</span>
                              <small>{Math.round(p.share * 100)}%</small>
                            </span>
                          ))}
                        </motion.div>
                      </>
                    )}

                    {/* 12 · PERSONA FINALE */}
                    {current.id === 'persona' && (
                      <>
                        <motion.span className={styles.eyebrow} variants={itemVar}>
                          {report.year} 听歌人格
                        </motion.span>
                        <motion.h2 className={styles.serifHeroWrap} variants={itemVar}>
                          {report.persona.title}
                        </motion.h2>
                        <motion.p className={styles.bodyText} variants={itemVar}>
                          {report.persona.subtitle}
                        </motion.p>
                        <motion.div className={styles.pillRow} variants={itemVar}>
                          {report.persona.tags.map((tag, ti) => (
                            <motion.span
                              key={tag}
                              className={styles.infoPill}
                              initial={reduceMotion ? false : { opacity: 0, scale: 0.88 }}
                              animate={{ opacity: 1, scale: 1 }}
                              transition={{ duration: 0.42, delay: 0.24 + ti * 0.06, ease: EASE_EXPO }}
                            >
                              # {tag}
                            </motion.span>
                          ))}
                        </motion.div>
                      </>
                    )}
                  </motion.div>

                  {/* Cover Bottom CTA (starts cinematic story playback!) */}
                  {current.id === 'cover' && slides.length > 1 && (
                    <motion.div
                      className={styles.bottomActionRow}
                      data-interactive="true"
                      onPointerDown={stopInteractive}
                      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.5, delay: 0.34, ease: EASE_EXPO }}
                    >
                      <button type="button" className={styles.coverCta} onClick={startStory}>
                        <span>开启年度报告</span>
                        <ArrowRight size={15} strokeWidth={1.9} />
                      </button>
                    </motion.div>
                  )}

                  {/* Middle chapters: subtle floating swipe-up cue (replaces clunky `<` `>` buttons) */}
                  {current.id !== 'cover' && current.id !== 'persona' && slides.length > 1 && (
                    <motion.button
                      type="button"
                      className={styles.swipeUpCue}
                      data-interactive="true"
                      onPointerDown={stopInteractive}
                      onClick={() => go(index + 1)}
                      aria-label="进入下一章"
                      initial={reduceMotion ? false : { opacity: 0 }}
                      animate={reduceMotion ? { opacity: 0.9 } : { opacity: 0.92, y: [0, -4, 0] }}
                      transition={reduceMotion ? undefined : { opacity: { delay: 0.45, duration: 0.4 }, y: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' } }}
                    >
                      <ChevronsUp size={14} strokeWidth={2} />
                      <span>上滑或滚轮继续</span>
                    </motion.button>
                  )}

                  {/* Persona Finale Bottom Centered Action Row (zero clipping!) */}
                  {current.id === 'persona' && slides.length > 1 && (
                    <motion.div
                      className={styles.bottomActionRow}
                      data-interactive="true"
                      onPointerDown={stopInteractive}
                      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.5, delay: 0.34, ease: EASE_EXPO }}
                    >
                      <button
                        type="button"
                        className={styles.finalePrimaryBtn}
                        disabled={exporting}
                        onClick={handleExport}
                      >
                        <Download size={13} strokeWidth={1.8} />
                        <span>{exporting ? '生成中…' : '保存纪念海报'}</span>
                      </button>
                      <button
                        type="button"
                        className={styles.finaleGhostBtn}
                        onClick={() => {
                          setAutoPlay(false);
                          go(0);
                        }}
                      >
                        <RotateCcw size={13} strokeWidth={1.8} />
                        <span>再看一遍</span>
                      </button>
                    </motion.div>
                  )}
                </motion.article>
              </AnimatePresence>
            </div>
          </motion.div>

          {/* Minimal Vertical Story Chapter Scrubber beside the poster (hover reveals chapter names) */}
          {slides.length > 1 && (
            <nav className={styles.verticalRail} aria-label="年度报告章节">
              {slides.map((s, i) => {
                const active = i === index;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={cn(styles.railRow, active && styles.railRowActive)}
                    onClick={() => go(i)}
                    aria-current={active ? 'step' : undefined}
                  >
                    <span className={styles.railTick} />
                    <span className={styles.railText}>
                      <em>{String(i + 1).padStart(2, '0')}</em>
                      <span>{s.chapterName}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </main>
    </div>
  );
}
