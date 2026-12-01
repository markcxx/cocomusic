'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Languages, Lock, LockOpen, Pause, Play, SkipBack, SkipForward, Sparkles, Type, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Cover } from '@/components/common/Cover';
import { playerFollower, type PlayerMessage } from '@/components/player/player-broadcast';
import { formatTime } from '@/components/player/player-store';
import { useTrackLyrics } from '@/components/player/use-track-lyrics';
import { useCoverTint } from '@/components/player/visualizer/cover-tint';
import { cn } from '@/lib/cn';
import { desktopLyricColor, settings as appSettings, useSettings, type DesktopLyricsStyle } from '@/lib/settings';
import { activeLineIndex, lineProgress as sungFraction } from '@/server/music/lrc';
import styles from './DesktopLyrics.module.css';

type FollowedTrack = Extract<PlayerMessage, { type: 'track' }>['track'];
type Clock = { position: number; duration?: number; playing: boolean; at: number };

const FONT_MIN = 20;
const FONT_MAX = 64;
const FONT_STEP = 2;

/** Current song position, extrapolated from the last clock tick every frame. */
function useFollowedPosition(clock: Clock | null) {
  const [position, setPosition] = useState(0);
  useEffect(() => {
    if (!clock) return;
    const compute = () => clock.position + (clock.playing ? (playerFollower.now() - clock.at) / 1000 : 0);
    if (!clock.playing) { const id = requestAnimationFrame(() => setPosition(compute())); return () => cancelAnimationFrame(id); }
    let frame = 0;
    const tick = () => { setPosition(compute()); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [clock]);
  return position;
}

/** "A−" / "A+" font-size glyph: a capital A with a small sign at its top-right. */
function FontGlyph({ sign }: { sign: '+' | '−' }) {
  return (
    <span className={styles.fontGlyph} aria-hidden>
      A<sup>{sign}</sup>
    </span>
  );
}

/** Subtle 4-bar equalizer on the right edge of the Dynamic Island capsule. */
function IslandWave({ playing }: { playing: boolean }) {
  return (
    <span className={cn(styles.islandWave, playing && styles.islandWaveLive)} aria-hidden>
      <i /><i /><i /><i />
    </span>
  );
}

/** Hover-only control strip for the classic floating-text style. */
function Controls({
  locked,
  playing,
  fontSize,
  translation,
  desktopStyle,
}: {
  locked: boolean;
  playing: boolean;
  fontSize: number;
  translation: boolean;
  desktopStyle: DesktopLyricsStyle;
}) {
  const lockButton = (
    <button
      type="button"
      className={cn(styles.tool, locked && styles.on)}
      onClick={() => window.coco?.lyrics?.setLocked(!locked)}
      aria-label={locked ? '解锁' : '锁定'}
      data-tooltip={locked ? '解锁桌面歌词' : '锁定（鼠标可穿透）'}
    >
      {locked ? <Lock size={15} /> : <LockOpen size={15} />}
    </button>
  );

  // Locked: only the unlock button, centred.
  if (locked) return <div className={styles.controls}><span />{lockButton}<span /></div>;

  return (
    <div className={styles.controls}>
      <div className={styles.side}>
        <button
          type="button"
          className={cn(styles.tool, styles.modeSwitch)}
          onClick={() => appSettings.set('desktopStyle', desktopStyle === 'island' ? 'classic' : 'island')}
          aria-label="切换灵动胶囊形态"
          data-tooltip="切换为灵动胶囊形态"
        >
          <Sparkles size={14} />
        </button>
      </div>
      <div className={styles.transport}>
        <button type="button" className={styles.tool} onClick={() => playerFollower.send('previous')} aria-label="上一首" data-tooltip="上一首"><SkipBack size={16} fill="currentColor" /></button>
        <button type="button" className={cn(styles.tool, styles.play)} onClick={() => playerFollower.send('toggle')} aria-label={playing ? '暂停' : '播放'} data-tooltip={playing ? '暂停' : '播放'}>
          {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} className={styles.playGlyph} />}
        </button>
        <button type="button" className={styles.tool} onClick={() => playerFollower.send('next')} aria-label="下一首" data-tooltip="下一首"><SkipForward size={16} fill="currentColor" /></button>
      </div>
      <div className={cn(styles.side, styles.sideEnd)}>
        <button type="button" className={styles.tool} onClick={() => appSettings.set('desktopFontSize', Math.max(FONT_MIN, fontSize - FONT_STEP))} disabled={fontSize <= FONT_MIN} aria-label="缩小字号" data-tooltip={`缩小字号（${fontSize}）`}>
          <FontGlyph sign="−" />
        </button>
        <button type="button" className={styles.tool} onClick={() => appSettings.set('desktopFontSize', Math.min(FONT_MAX, fontSize + FONT_STEP))} disabled={fontSize >= FONT_MAX} aria-label="放大字号" data-tooltip={`放大字号（${fontSize}）`}>
          <FontGlyph sign="+" />
        </button>
        <span className={styles.divider} aria-hidden />
        <button type="button" className={cn(styles.tool, translation && styles.on)} onClick={() => appSettings.set('desktopShowTranslation', !translation)} aria-label="翻译" aria-pressed={translation} data-tooltip={translation ? '隐藏翻译' : '显示翻译'}>
          <Languages size={15} />
        </button>
        {lockButton}
        <button type="button" className={styles.tool} onClick={() => window.coco?.lyrics?.setDesktop(false)} aria-label="关闭桌面歌词" data-tooltip="关闭桌面歌词"><X size={16} /></button>
      </div>
    </div>
  );
}

/**
 * Desktop lyrics window content. Supports two live-switchable presentations:
 * - `classic`: transparent floating text with soft outline and hover control strip.
 * - `island`: obsidian glass Dynamic-Island-inspired capsule with spinning mini vinyl art,
 *   cover-tinted ambient glow, bottom progress filament, and spring-expanded controls on hover.
 *
 * Locked state keeps the unlock button aligned to the exact top-centre hit region
 * (`overLyricsUnlock` in electron/main/desktop-lyrics-input.ts) in both styles.
 */
export function DesktopLyrics() {
  const [track, setTrack] = useState<FollowedTrack | null>(null);
  const [trialStart, setTrialStart] = useState(0);
  const [clock, setClock] = useState<Clock | null>(null);
  const [locked, setLocked] = useState(false);
  const [hover, setHover] = useState(false);
  const prefs = useSettings();
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    document.documentElement.dataset.desktopLyrics = 'true';
    const off = playerFollower.subscribe(message => {
      if (message.type === 'track') { setTrack(message.track); setTrialStart(message.trialStart); }
      else if (message.type === 'clock') setClock({ position: message.position, duration: message.duration, playing: message.playing, at: message.at });
    });
    // Ask the main window for the current song (we may open mid-song).
    playerFollower.send('sync');
    const offLock = window.coco?.lyrics?.onLockChange(setLocked);
    return () => { off(); offLock?.(); clearTimeout(hideTimer.current); window.coco?.lyrics?.drag('end'); };
  }, []);

  const lyrics = useTrackLyrics(track ?? {});
  const position = useFollowedPosition(clock);
  const lines = useMemo(() => lyrics.data?.lines ?? [], [lyrics.data]);
  const synced = Boolean(lyrics.data?.synced);
  const time = position + trialStart + 0.15 + prefs.lyricsOffset;
  const index = synced ? activeLineIndex(lines, time) : -1;
  const line = index >= 0 ? lines[index] : undefined;
  const next = synced ? lines[index + 1] : undefined;
  // Karaoke fill: word timing when the platform has it (逐字), else spread until the next line.
  const lineProgress = sungFraction(line, next, time);
  const color = desktopLyricColor(prefs);
  const tint = useCoverTint(prefs.desktopStyle === 'island' ? track?.cover : undefined, track?.coverSeed ?? track?.id ?? 'coco');

  const playing = Boolean(clock?.playing);
  const totalDuration = clock?.duration ?? track?.duration ?? 0;
  const clampedPos = totalDuration > 0 ? Math.min(totalDuration, Math.max(0, position)) : Math.max(0, position);
  const songRatio = totalDuration > 0 ? Math.min(1, clampedPos / totalDuration) : 0;

  const primary = !track ? 'CoCo Music' : line?.text || (lyrics.loading ? track.title : lines.length && !synced ? lines[0].text : track.title);
  const translation = prefs.desktopShowTranslation ? line?.translation : undefined;
  const secondLine = prefs.desktopSecondLine === 'none' ? '' : prefs.desktopSecondLine === 'translation' ? translation || next?.text || '' : next?.text || translation || '';
  const secondary = !track ? '在主窗口播放歌曲后，歌词会显示在这里' : line ? secondLine : track.artist;
  const fill = prefs.desktopKaraoke && synced ? lineProgress : 1;

  const onEnter = () => { clearTimeout(hideTimer.current); setHover(true); };
  const onLeave = () => { hideTimer.current = setTimeout(() => setHover(false), 480); };

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    // Drag the window from anywhere except the controls.
    if (locked || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    window.coco?.lyrics?.drag('start');
  };
  const endDrag = () => window.coco?.lyrics?.drag('end');

  const cssVars = {
    '--size': `${prefs.desktopFontSize}px`,
    '--from': color.from,
    '--to': color.to,
    '--weight': prefs.desktopFontWeight,
    '--island-tint': tint,
  } as CSSProperties;

  if (prefs.desktopStyle === 'island') {
    const expanded = hover && !locked;
    const trackByline = track ? [track.title, track.artist].filter(Boolean).join(' · ') : '等待播放';
    const compactSub = secondary || (track ? track.artist : '');

    return (
      <main
        className={cn(styles.islandRoot, locked && styles.locked, styles[`align-${prefs.desktopAlign}`])}
        style={cssVars}
      >
        {/* Locked unlock control: aligned strictly to top: 6px centre (electron/main/desktop-lyrics-input.ts). */}
        <AnimatePresence>
          {locked && (
            <motion.div
              className={styles.islandLockDock}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              <button
                type="button"
                className={cn(styles.tool, styles.islandUnlockBtn)}
                onClick={() => window.coco?.lyrics?.setLocked(false)}
                aria-label="解锁桌面歌词"
                data-tooltip="解锁桌面歌词"
              >
                <Lock size={14} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.section
          layout
          className={cn(styles.island, expanded && styles.islandExpanded, locked && styles.islandLocked)}
          transition={prefs.reduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
          onMouseEnter={onEnter}
          onMouseMove={onEnter}
          onMouseLeave={onLeave}
          onPointerEnter={onEnter}
          onPointerMove={onEnter}
          onPointerLeave={onLeave}
          onPointerDown={startDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          aria-label="灵动胶囊桌面歌词"
        >
          <span className={styles.islandGlow} aria-hidden />

          {/* Top Row: Mini Vinyl Art + Lyrics + Wave/Time */}
          <div className={styles.islandMain}>
            <div className={cn(styles.islandArtWrap, expanded && styles.islandArtExpanded)}>
              <span className={cn(styles.islandVinyl, playing && !prefs.reduceMotion && styles.islandVinylSpin, !playing && styles.islandVinylPaused)}>
                <Cover
                  seed={track?.coverSeed ?? track?.id ?? 'coco'}
                  src={track?.cover}
                  radius={999}
                  empty={!track}
                  className={styles.islandCover}
                />
                <span className={styles.islandSpindle} aria-hidden />
              </span>
            </div>

            <div className={styles.islandText}>
              <div className={styles.islandPrimaryWrap}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.p
                    key={`ip:${index}:${primary}`}
                    className={styles.islandPrimary}
                    initial={prefs.reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, filter: 'blur(4px)' }}
                    animate={prefs.reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' }}
                    exit={prefs.reduceMotion ? { opacity: 0 } : { opacity: 0, y: -12, filter: 'blur(4px)' }}
                    transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <span className={styles.islandBase}>{primary}</span>
                    <span className={styles.islandFill} style={{ clipPath: `inset(0 ${100 - fill * 100}% 0 0)` }} aria-hidden>{primary}</span>
                  </motion.p>
                </AnimatePresence>
              </div>

              {(expanded || compactSub) && (
                <div className={styles.islandSubWrap}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.p
                      key={expanded ? `it:${trackByline}:${secondLine}` : `is:${index}:${compactSub}`}
                      className={styles.islandSub}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.22 }}
                    >
                      {expanded ? (secondLine || trackByline) : compactSub}
                    </motion.p>
                  </AnimatePresence>
                </div>
              )}
            </div>

            <div className={styles.islandRight}>
              <IslandWave playing={playing} />
              {expanded && totalDuration > 0 && (
                <span className={styles.islandTime}>
                  {formatTime(clampedPos)}
                  <small> / {formatTime(totalDuration)}</small>
                </span>
              )}
            </div>
          </div>

          {/* Bottom Wing: Smoothly revealed controls on hover */}
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                key="island-wing"
                className={styles.islandWing}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className={styles.islandWingInner}>
                  <div className={styles.islandSide}>
                    <button
                      type="button"
                      className={styles.islandTool}
                      onClick={() => appSettings.set('desktopStyle', 'classic')}
                      aria-label="切回经典悬浮样式"
                      data-tooltip="切回经典悬浮样式"
                    >
                      <Type size={13} />
                    </button>
                    <button
                      type="button"
                      className={cn(styles.islandTool, prefs.desktopShowTranslation && styles.on)}
                      onClick={() => appSettings.set('desktopShowTranslation', !prefs.desktopShowTranslation)}
                      aria-label="翻译"
                      aria-pressed={prefs.desktopShowTranslation}
                      data-tooltip={prefs.desktopShowTranslation ? '隐藏翻译' : '显示翻译'}
                    >
                      <Languages size={13} />
                    </button>
                  </div>

                  <div className={styles.islandTransport}>
                    <button type="button" className={styles.islandTool} onClick={() => playerFollower.send('previous')} aria-label="上一首" data-tooltip="上一首">
                      <SkipBack size={14} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      className={cn(styles.islandTool, styles.islandPlay)}
                      onClick={() => playerFollower.send('toggle')}
                      aria-label={playing ? '暂停' : '播放'}
                      data-tooltip={playing ? '暂停' : '播放'}
                    >
                      {playing ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} className={styles.playGlyph} />}
                    </button>
                    <button type="button" className={styles.islandTool} onClick={() => playerFollower.send('next')} aria-label="下一首" data-tooltip="下一首">
                      <SkipForward size={14} fill="currentColor" />
                    </button>
                  </div>

                  <div className={cn(styles.islandSide, styles.islandSideEnd)}>
                    <button
                      type="button"
                      className={styles.islandTool}
                      onClick={() => appSettings.set('desktopFontSize', Math.max(FONT_MIN, prefs.desktopFontSize - FONT_STEP))}
                      disabled={prefs.desktopFontSize <= FONT_MIN}
                      aria-label="缩小字号"
                      data-tooltip={`缩小字号（${prefs.desktopFontSize}）`}
                    >
                      <FontGlyph sign="−" />
                    </button>
                    <button
                      type="button"
                      className={styles.islandTool}
                      onClick={() => appSettings.set('desktopFontSize', Math.min(FONT_MAX, prefs.desktopFontSize + FONT_STEP))}
                      disabled={prefs.desktopFontSize >= FONT_MAX}
                      aria-label="放大字号"
                      data-tooltip={`放大字号（${prefs.desktopFontSize}）`}
                    >
                      <FontGlyph sign="+" />
                    </button>
                    <button
                      type="button"
                      className={styles.islandTool}
                      onClick={() => window.coco?.lyrics?.setLocked(true)}
                      aria-label="锁定"
                      data-tooltip="锁定（鼠标可穿透）"
                    >
                      <LockOpen size={13} />
                    </button>
                    <button
                      type="button"
                      className={styles.islandTool}
                      onClick={() => window.coco?.lyrics?.setDesktop(false)}
                      aria-label="关闭桌面歌词"
                      data-tooltip="关闭桌面歌词"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom 2px glowing playback progress filament */}
          <span className={styles.islandRail} aria-hidden>
            <span className={styles.islandRailFill} style={{ width: `${(songRatio * 100).toFixed(2)}%` }} />
          </span>
        </motion.section>
      </main>
    );
  }

  return (
    <main
      className={cn(styles.root, hover && !locked && styles.hovering, locked && styles.locked, !prefs.desktopStroke && styles.noStroke, styles[`align-${prefs.desktopAlign}`])}
      style={cssVars}
      onMouseEnter={onEnter}
      onMouseMove={onEnter}
      onMouseLeave={onLeave}
      onPointerEnter={onEnter}
      onPointerMove={onEnter}
      onPointerLeave={onLeave}
      onPointerDown={startDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <AnimatePresence>
        {(hover || locked) && (
          <motion.div className={styles.controlsWrap} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
            <Controls
              locked={locked}
              playing={playing}
              fontSize={prefs.desktopFontSize}
              translation={prefs.desktopShowTranslation}
              desktopStyle={prefs.desktopStyle}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <div className={styles.stage}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p
            key={`p:${index}:${primary}`}
            className={styles.primary}
            initial={{ opacity: 0, y: 18, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -18, filter: 'blur(6px)' }}
            transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
          >
            {/* Two layers: dim base + bright fill clipped to the sung portion. */}
            <span className={styles.base}>{primary}</span>
            <span className={styles.fill} style={{ clipPath: `inset(0 ${100 - fill * 100}% 0 0)` }} aria-hidden>{primary}</span>
          </motion.p>
        </AnimatePresence>
        <AnimatePresence mode="popLayout" initial={false}>
          {secondary && (
            <motion.p
              key={`s:${index}:${secondary}`}
              className={styles.secondary}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.3, delay: 0.04 }}
            >
              {secondary}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </main>
  );
}
