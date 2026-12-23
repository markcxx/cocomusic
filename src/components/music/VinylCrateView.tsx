'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Disc3, ExternalLink, Layers, LayoutGrid, ListPlus, Pause, Play, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type WheelEvent } from 'react';
import { SkeletonBlock } from '@/components/common/AsyncState';
import { Cover } from '@/components/common/Cover';
import { useNavigation } from '@/components/layout/navigation';
import { Equalizer } from '@/components/music/Equalizer';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import { formatTime, usePlayer } from '@/components/player/player-store';
import { Button, IconButton, toast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { hslToRgb, rgbTriplet } from '@/lib/color';
import { useSettings } from '@/lib/settings';
import type { SongReveal } from '@/components/music/use-song-window';
import type { Track } from '@/types/music';
import {
  buildCrateRecords,
  getCachedCoverColor,
  sampleCoverColor,
  sortCrateRecords,
  type CrateColorSample,
  type CrateLayoutMode,
  type CrateRecord,
  type CrateSortMode,
} from './vinyl-crate';
import styles from './VinylCrateView.module.css';

function formatRecordDuration(seconds: number) {
  if (!seconds) return '';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${Math.max(1, mins)} 分钟`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hours} 小时 ${rem} 分钟` : `${hours} 小时`;
}

function recordGlowRgb(record: CrateRecord, samples: ReadonlyMap<string, CrateColorSample>): string {
  const sample = record.cover ? samples.get(record.cover) : undefined;
  if (sample) return sample.rgb;
  return rgbTriplet(hslToRgb({ h: record.fallbackHue, s: 0.56, l: 0.52 }));
}

function VinylDisc({ cover, seed, spinning }: { cover?: string; seed: string; spinning: boolean }) {
  return (
    <span className={cn(styles.vinylDisc, spinning && styles.vinylSpinning)} aria-hidden>
      <span className={styles.vinylSheen} />
      <span className={styles.vinylCenter}>
        <Cover seed={seed} src={cover} radius={999} className={styles.vinylCenterArt} />
      </span>
      <span className={styles.vinylHole} />
    </span>
  );
}

/**
 * Tactile Vinyl Crate / Shelf view for playlists and local libraries.
 *
 * Groups flat track lists into physical LP / 7-inch Single sleeves with:
 * - "唱片架" (Shelf) mode: translucent record ledges, upward-sliding grooved vinyl discs,
 *   cover-coloured ambient glow, and an inline Liner Notes inspector drawer.
 * - "唱片箱" (Crate) mode: depth-stacked record bin you can flip through with scroll wheel,
 *   clicks, or arrow keys alongside a live tracklist panel.
 * - Rainbow chromatic sorting powered by cached cover-hue sampling.
 */
export function VinylCrateView({
  tracks,
  loading = false,
  formatByTrackId,
  onPlayTrack,
  reveal,
  emptyText = '暂无唱片可展示',
}: {
  tracks: Track[];
  loading?: boolean;
  /** Optional audio format badges (e.g. FLAC / MP3) keyed by `track.id` for local music. */
  formatByTrackId?: ReadonlyMap<string, string>;
  /** Custom playback callback (falls back to replacing queue with the record's tracks). */
  onPlayTrack?: (track: Track, mode: 'play' | 'list') => void;
  reveal?: SongReveal;
  emptyText?: string;
}) {
  const player = usePlayer();
  const { navigate } = useNavigation();
  const reduceMotion = useSettings().reduceMotion;
  const uid = useId();

  const [layoutMode, setLayoutMode] = useState<CrateLayoutMode>('shelf');
  const [sortMode, setSortMode] = useState<CrateSortMode>('order');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [crateIndex, setCrateIndex] = useState(0);
  const [samples, setSamples] = useState<Map<string, CrateColorSample>>(() => new Map());

  const inspectorRef = useRef<HTMLDivElement>(null);
  const crateWorkspaceRef = useRef<HTMLDivElement>(null);
  const consumedReveal = useRef<number | undefined>(undefined);
  const wheelAccum = useRef(0);
  const wheelReset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const rawRecords = useMemo(
    () => buildCrateRecords(tracks, formatByTrackId),
    [tracks, formatByTrackId],
  );

  // Sample cover artwork colours progressively (small batches, cached globally) for ambient glows & rainbow sorting.
  useEffect(() => {
    const urls = Array.from(new Set(rawRecords.map(r => r.cover).filter((u): u is string => Boolean(u))));
    if (!urls.length) return;
    let cancelled = false;

    const initialHits: Array<[string, CrateColorSample]> = [];
    const missing: string[] = [];
    for (const url of urls) {
      const hit = getCachedCoverColor(url);
      if (hit) initialHits.push([url, hit]);
      else missing.push(url);
    }

    if (initialHits.length) {
      queueMicrotask(() => {
        if (cancelled) return;
        setSamples(prev => {
          let changed = false;
          for (const [url] of initialHits) {
            if (!prev.has(url)) { changed = true; break; }
          }
          if (!changed) return prev;
          const next = new Map(prev);
          for (const [url, sample] of initialHits) next.set(url, sample);
          return next;
        });
      });
    }

    if (!missing.length) return () => { cancelled = true; };

    const limit = sortMode === 'color' ? missing.length : Math.min(missing.length, 48);
    let cursor = 0;

    const runBatch = async () => {
      while (!cancelled && cursor < limit) {
        const batch = missing.slice(cursor, cursor + 6);
        cursor += 6;
        const settled = await Promise.all(batch.map(async url => [url, await sampleCoverColor(url)] as const));
        if (cancelled) return;
        const fresh = settled.filter((pair): pair is readonly [string, CrateColorSample] => Boolean(pair[1]));
        if (fresh.length) {
          setSamples(prev => {
            const next = new Map(prev);
            for (const [url, sample] of fresh) next.set(url, sample);
            return next;
          });
        }
      }
    };

    void runBatch();
    return () => { cancelled = true; };
  }, [rawRecords, sortMode]);

  const records = useMemo(
    () => sortCrateRecords(rawRecords, sortMode, samples),
    [rawRecords, sortMode, samples],
  );

  useEffect(() => {
    if (!reveal || consumedReveal.current === reveal.request) return;
    const recordIndex = records.findIndex(record => record.tracks.some(item => item.id === reveal.trackId));
    if (recordIndex < 0) return;
    let revealFrame = 0;
    let scrollFrame = 0;
    revealFrame = requestAnimationFrame(() => {
      consumedReveal.current = reveal.request;
      if (layoutMode === 'crate') setCrateIndex(recordIndex);
      else setSelectedId(records[recordIndex].id);
      scrollFrame = requestAnimationFrame(() => {
        const target = layoutMode === 'crate' ? crateWorkspaceRef.current : inspectorRef.current;
        target?.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      });
    });
    return () => {
      cancelAnimationFrame(revealFrame);
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
    };
  }, [reveal, records, layoutMode]);

  // Find which record owns the currently playing track.
  const activeRecordId = useMemo(() => {
    const currentId = player.track.id;
    if (!currentId) return null;
    return records.find(record => record.tracks.some(item => item.id === currentId))?.id ?? null;
  }, [records, player.track.id]);

  const selectedIndex = useMemo(
    () => (selectedId ? records.findIndex(r => r.id === selectedId) : -1),
    [records, selectedId],
  );
  const selectedRecord = selectedIndex >= 0 ? records[selectedIndex] : null;

  const safeCrateIndex = records.length ? Math.max(0, Math.min(crateIndex, records.length - 1)) : 0;
  const focusedCrateRecord = records[safeCrateIndex] ?? null;

  // Close shelf inspector on Escape.
  useEffect(() => {
    if (!selectedRecord || layoutMode !== 'shelf') return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedRecord, layoutMode]);

  const playRecord = useCallback((record: CrateRecord, startTrack?: Track) => {
    const first = startTrack ?? record.tracks[0];
    if (!first) return;
    if (!startTrack && record.id === activeRecordId) {
      player.togglePlay();
      return;
    }
    if (onPlayTrack && record.tracks.length === 1 && !startTrack) {
      onPlayTrack(first, 'play');
      return;
    }
    player.play(first, record.tracks);
  }, [activeRecordId, onPlayTrack, player]);

  const enqueueRecord = useCallback((record: CrateRecord) => {
    if (!record.tracks.length) return;
    player.enqueue(record.tracks);
    toast.success(`已将「${record.title}」的 ${record.tracks.length} 首歌曲加入播放列表`);
  }, [player]);

  const openAlbumPage = useCallback((record: CrateRecord) => {
    if (!record.albumId || !record.source) return;
    navigate({ name: 'album', id: record.albumId, source: record.source, title: record.title });
  }, [navigate]);

  const inspectRecord = useCallback((record: CrateRecord) => {
    setSelectedId(prev => {
      const next = prev === record.id ? null : record.id;
      if (next) {
        requestAnimationFrame(() => {
          inspectorRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
        });
      }
      return next;
    });
  }, [reduceMotion]);

  const stepCrate = useCallback((delta: number) => {
    if (!records.length) return;
    setCrateIndex(prev => {
      const clamped = Math.max(0, Math.min(prev, records.length - 1));
      return Math.max(0, Math.min(records.length - 1, clamped + delta));
    });
  }, [records.length]);

  const onCrateWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    wheelAccum.current += delta;
    clearTimeout(wheelReset.current);
    wheelReset.current = setTimeout(() => { wheelAccum.current = 0; }, 160);
    if (Math.abs(wheelAccum.current) >= 48) {
      stepCrate(wheelAccum.current > 0 ? 1 : -1);
      wheelAccum.current = 0;
    }
  }, [stepCrate]);

  const onCrateKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); stepCrate(-1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); stepCrate(1); }
    else if (event.key === 'Enter' && focusedCrateRecord) { event.preventDefault(); playRecord(focusedCrateRecord); }
  }, [focusedCrateRecord, playRecord, stepCrate]);

  useEffect(() => () => clearTimeout(wheelReset.current), []);

  if (loading && !records.length) {
    return (
      <div className={styles.shelfGrid} aria-busy>
        {Array.from({ length: 10 }, (_, index) => (
          <div key={index} className={styles.skeletonCard}>
            <SkeletonBlock className={styles.skeletonCover} />
            <SkeletonBlock className={styles.skeletonLine} />
            <SkeletonBlock className={styles.skeletonSub} />
          </div>
        ))}
      </div>
    );
  }

  if (!records.length) {
    return (
      <div className={styles.empty}>
        <Disc3 size={34} strokeWidth={1.2} />
        <p>{emptyText}</p>
      </div>
    );
  }

  const layoutOptions: Array<{ id: CrateLayoutMode; label: string; icon: typeof LayoutGrid }> = [
    { id: 'shelf', label: '唱片架', icon: LayoutGrid },
    { id: 'crate', label: '唱片箱', icon: Layers },
  ];

  const sortOptions: Array<{ id: CrateSortMode; label: string; rainbow?: boolean }> = [
    { id: 'order', label: '默认' },
    { id: 'color', label: '虹色墙', rainbow: true },
    { id: 'tracks', label: '大碟优先' },
  ];

  const crateWindowIndices = (() => {
    const list: number[] = [];
    const start = Math.max(0, safeCrateIndex - 3);
    const end = Math.min(records.length - 1, safeCrateIndex + 3);
    for (let i = start; i <= end; i += 1) list.push(i);
    return list;
  })();

  const renderTrackRows = (record: CrateRecord) => (
    record.tracks.map((item, idx) => {
      const current = item.id === player.track.id;
      const spinning = current && player.playing;
      return (
        <div
          key={item.id}
          className={cn(styles.trackRow, current && styles.trackRowActive)}
          onDoubleClick={() => { if (!window.getSelection()?.toString()) playRecord(record, item); }}
        >
          <button type="button" className={styles.trackIndex} onClick={() => playRecord(record, item)} aria-label={`播放${item.title} - ${item.artist}`} aria-current={current || undefined}>
            {spinning ? <Equalizer /> : String(idx + 1).padStart(2, '0')}
          </button>
          <span className={styles.trackNames}>
            <span className={styles.trackTitle}><span>{item.title}</span><TrackTitleCopy title={item.title} /></span>
            <span className={styles.trackArtist}>{item.artist}</span>
          </span>
          <span className={styles.trackDuration}>{item.duration ? formatTime(item.duration) : ''}</span>
        </div>
      );
    })
  );

  return (
    <div className={styles.root}>
      {/* Top Bar: record stats + layout/sort controls */}
      <div className={styles.bar}>
        <div className={styles.summary}>
          <span>
            <strong className={styles.summaryStrong}>{records.length}</strong> 张唱片
          </span>
          <span className={styles.dot} aria-hidden>·</span>
          <span>{tracks.length} 首曲目</span>
        </div>

        <div className={styles.controls}>
          <div className={styles.segmented} role="radiogroup" aria-label="唱片排序">
            {sortOptions.map(option => {
              const active = sortMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cn(styles.segBtn, active && styles.segBtnActive)}
                  onClick={() => setSortMode(option.id)}
                >
                  {active && (
                    <motion.span
                      layoutId={`crate-sort-${uid}`}
                      className={styles.segPill}
                      transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                      aria-hidden
                    />
                  )}
                  <span className={styles.segLabel}>
                    {option.rainbow && <span className={styles.rainbowDot} aria-hidden />}
                    {option.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className={styles.segmented} role="radiogroup" aria-label="陈列方式">
            {layoutOptions.map(option => {
              const active = layoutMode === option.id;
              const Icon = option.icon;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cn(styles.segBtn, active && styles.segBtnActive)}
                  onClick={() => {
                    setLayoutMode(option.id);
                    if (option.id === 'crate' && selectedIndex >= 0) setCrateIndex(selectedIndex);
                  }}
                >
                  {active && (
                    <motion.span
                      layoutId={`crate-layout-${uid}`}
                      className={styles.segPill}
                      transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                      aria-hidden
                    />
                  )}
                  <span className={styles.segLabel}>
                    <Icon size={13} strokeWidth={1.7} aria-hidden />
                    {option.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mode 1: Shelf Grid + Expandable Liner Notes Inspector */}
      {layoutMode === 'shelf' && (
        <>
          <div ref={inspectorRef}>
            <AnimatePresence initial={false}>
              {selectedRecord && (() => {
                const isPlaying = selectedRecord.id === activeRecordId && player.playing;
                const glow = recordGlowRgb(selectedRecord, samples);
                return (
                  <motion.div
                    key="inspector"
                    className={styles.inspectorWrap}
                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -8 }}
                    animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto', y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -8 }}
                    transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <section
                      className={styles.inspector}
                      style={{ '--record-glow': glow } as CSSProperties}
                      aria-label={`唱片内页：${selectedRecord.title}`}
                    >
                      <div className={styles.inspectorWash} aria-hidden />

                      <div className={styles.inspectorVisual}>
                        <button
                          type="button"
                          className={cn(styles.inspectorStage, isPlaying && styles.inspectorStagePlaying)}
                          onClick={() => playRecord(selectedRecord)}
                          aria-label={isPlaying ? `暂停 ${selectedRecord.title}` : `播放 ${selectedRecord.title}`}
                        >
                          <span className={styles.inspectorPlatter}>
                            <VinylDisc cover={selectedRecord.cover} seed={selectedRecord.coverSeed} spinning={isPlaying && !reduceMotion} />
                          </span>
                          <span className={styles.inspectorSleeve}>
                            <Cover seed={selectedRecord.coverSeed} src={selectedRecord.cover} radius={12} className={styles.sleeveCover} />
                            <span className={styles.sleeveSpine} aria-hidden />
                            <span className={styles.sleeveOpening} aria-hidden />
                            <span className={styles.inspectorSleevePlay} aria-hidden>
                              {isPlaying
                                ? <Pause size={18} strokeWidth={0} fill="currentColor" />
                                : <Play size={18} strokeWidth={0} fill="currentColor" style={{ marginLeft: 2 }} />}
                            </span>
                          </span>
                        </button>

                        <div className={styles.inspectorMeta}>
                          <div className={styles.inspectorTags}>
                            <span className={styles.lpPill}>
                              <Disc3 size={11} strokeWidth={2.2} />
                              {selectedRecord.isSingle ? '7" SINGLE' : `LP · ${selectedRecord.tracks.length} 首`}
                            </span>
                            {selectedRecord.formatBadge && <span className={styles.lpPill}>{selectedRecord.formatBadge}</span>}
                            {selectedRecord.totalDuration > 0 && (
                              <span className={styles.metaMuted}>{formatRecordDuration(selectedRecord.totalDuration)}</span>
                            )}
                          </div>
                          <h3 className={styles.inspectorTitle}><span>{selectedRecord.title}</span></h3>
                          <span className={styles.inspectorArtist}>{selectedRecord.artist}</span>
                          <div className={styles.inspectorActions}>
                            <Button
                              variant="primary"
                              className={styles.compactBtn}
                              icon={isPlaying ? <Pause size={13} strokeWidth={0} fill="currentColor" /> : <Play size={13} strokeWidth={0} fill="currentColor" />}
                              onClick={() => playRecord(selectedRecord)}
                            >
                              {isPlaying ? '暂停' : '播放唱片'}
                            </Button>
                            <Button className={styles.compactBtn} icon={<ListPlus size={14} strokeWidth={1.6} />} onClick={() => enqueueRecord(selectedRecord)}>
                              加入队列
                            </Button>
                            {selectedRecord.albumId && selectedRecord.source && (
                              <Button className={styles.compactBtn} variant="ghost" icon={<ExternalLink size={13} strokeWidth={1.6} />} onClick={() => openAlbumPage(selectedRecord)}>
                                完整专辑
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className={styles.inspectorBody}>
                        <div className={styles.inspectorHead}>
                          <span className={styles.inspectorHeadLabel}>
                            收录曲目 · SIDE A（{selectedRecord.tracks.length}）
                          </span>
                          <div className={styles.inspectorNav}>
                            <IconButton
                              label="上一张唱片"
                              size="sm"
                              tone="muted"
                              disabled={selectedIndex <= 0}
                              onClick={() => { if (selectedIndex > 0) setSelectedId(records[selectedIndex - 1].id); }}
                            >
                              <ChevronLeft size={16} strokeWidth={1.7} />
                            </IconButton>
                            <IconButton
                              label="下一张唱片"
                              size="sm"
                              tone="muted"
                              disabled={selectedIndex < 0 || selectedIndex >= records.length - 1}
                              onClick={() => { if (selectedIndex >= 0 && selectedIndex < records.length - 1) setSelectedId(records[selectedIndex + 1].id); }}
                            >
                              <ChevronRight size={16} strokeWidth={1.7} />
                            </IconButton>
                            <IconButton label="收起内页" size="sm" tone="muted" onClick={() => setSelectedId(null)}>
                              <X size={15} strokeWidth={1.7} />
                            </IconButton>
                          </div>
                        </div>
                        <div className={styles.trackScroll} data-scroll-native>
                          {renderTrackRows(selectedRecord)}
                        </div>
                      </div>
                    </section>
                  </motion.div>
                );
              })()}
            </AnimatePresence>
          </div>

          <div className={styles.shelfGrid}>
            {records.map(record => {
              const isCurrent = record.id === activeRecordId;
              const isPlaying = isCurrent && player.playing;
              const isSelected = record.id === selectedId;
              const glow = recordGlowRgb(record, samples);

              return (
                <motion.article
                  key={record.id}
                  layout={reduceMotion ? false : 'position'}
                  transition={{ type: 'spring', stiffness: 360, damping: 32 }}
                  className={cn(
                    styles.shelfCell,
                    isPlaying && styles.shelfCellPlaying,
                    isSelected && styles.shelfCellSelected,
                  )}
                  style={{ '--record-glow': glow } as CSSProperties}
                >
                  <div className={styles.shelfVisual}>
                    <div className={styles.shelfPlatter}>
                      <VinylDisc cover={record.cover} seed={record.coverSeed} spinning={isPlaying && !reduceMotion} />
                    </div>

                    <div
                      role="button"
                      tabIndex={0}
                      className={styles.shelfSleeveBtn}
                      onClick={() => inspectRecord(record)}
                      onDoubleClick={() => playRecord(record)}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          inspectRecord(record);
                        }
                      }}
                      aria-label={`${record.title} — ${record.artist}（点击展开内页，双击播放）`}
                      aria-expanded={isSelected}
                    >
                      <Cover seed={record.coverSeed} src={record.cover} radius={12} className={styles.sleeveCover} />
                      <span className={styles.sleeveSpine} aria-hidden />
                      <span className={styles.sleeveOpening} aria-hidden />

                      {record.tracks.length > 1 && (
                        <span className={styles.shelfBadge}>
                          {isPlaying ? <Equalizer /> : `LP · ${record.tracks.length}`}
                        </span>
                      )}

                      {record.formatBadge && (
                        <span className={styles.shelfFormat}>{record.formatBadge}</span>
                      )}

                      <button
                        type="button"
                        className={cn(styles.shelfPlay, isPlaying && styles.shelfPlayActive)}
                        aria-label={isPlaying ? `暂停 ${record.title}` : `播放 ${record.title}`}
                        onClick={event => {
                          event.stopPropagation();
                          playRecord(record);
                        }}
                      >
                        {isPlaying
                          ? <Pause size={16} strokeWidth={0} fill="currentColor" />
                          : <Play size={16} strokeWidth={0} fill="currentColor" style={{ marginLeft: 2 }} />}
                      </button>
                    </div>
                  </div>

                  <div className={styles.shelfLedge} aria-hidden />

                  <div className={styles.shelfCaption}>
                    <span className={styles.shelfTitle} title={record.title}>{record.title}</span>
                    <span className={styles.shelfArtist} title={record.artist}>{record.artist}</span>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </>
      )}

      {/* Mode 2: Interactive Depth-Stacked Vinyl Crate (唱片箱翻碟) */}
      {layoutMode === 'crate' && focusedCrateRecord && (() => {
        const focusedPlaying = focusedCrateRecord.id === activeRecordId && player.playing;
        const focusedGlow = recordGlowRgb(focusedCrateRecord, samples);
        return (
          <div className={styles.crateWorkspace} ref={crateWorkspaceRef}>
            <div
              className={styles.crateBox}
              style={{ '--record-glow': focusedGlow } as CSSProperties}
              tabIndex={0}
              role="region"
              aria-label="黑胶唱片箱（滚轮或左右方向键翻碟）"
              onWheel={onCrateWheel}
              onKeyDown={onCrateKeyDown}
            >
              <div className={styles.crateBoxGlow} aria-hidden />

              <div className={styles.crateViewport}>
                {crateWindowIndices.map(index => {
                  const record = records[index];
                  const offset = index - safeCrateIndex;
                  const active = offset === 0;
                  const abs = Math.abs(offset);
                  const isPlaying = record.id === activeRecordId && player.playing;
                  const x = offset * 58;
                  const y = active ? -26 : abs * 10;
                  const scale = active ? 1 : Math.max(0.76, 1 - abs * 0.085);
                  const rotateY = offset * -14;
                  const opacity = active ? 1 : Math.max(0.35, 1 - abs * 0.22);
                  const zIndex = 20 - abs;

                  return (
                    <motion.button
                      key={record.id}
                      type="button"
                      className={cn(styles.crateCard, active && styles.crateCardActive)}
                      style={{ zIndex, '--record-glow': recordGlowRgb(record, samples) } as CSSProperties}
                      animate={{ x, y, scale, rotateY, opacity }}
                      transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 30 }}
                      onClick={() => {
                        if (active) playRecord(record);
                        else setCrateIndex(index);
                      }}
                      aria-label={active ? `播放 ${record.title}` : `抽出 ${record.title}`}
                    >
                      <span className={styles.cratePlatter}>
                        <VinylDisc cover={record.cover} seed={record.coverSeed} spinning={isPlaying && !reduceMotion} />
                      </span>
                      <span className={styles.crateSleeve}>
                        <Cover seed={record.coverSeed} src={record.cover} radius={12} className={styles.sleeveCover} />
                        <span className={styles.sleeveSpine} aria-hidden />
                        <span className={styles.sleeveOpening} aria-hidden />
                        {record.tracks.length > 1 && (
                          <span className={styles.shelfBadge}>LP · {record.tracks.length}</span>
                        )}
                        {record.formatBadge && (
                          <span className={styles.shelfFormat}>{record.formatBadge}</span>
                        )}
                      </span>
                    </motion.button>
                  );
                })}
              </div>

              <div className={styles.crateLip}>
                <div className={styles.crateLipInfo}>
                  <span className={styles.crateCounter}>
                    {String(safeCrateIndex + 1).padStart(2, '0')} / {String(records.length).padStart(2, '0')}
                  </span>
                </div>
                <div className={styles.crateArrows}>
                  <IconButton label="上一张" size="sm" disabled={safeCrateIndex <= 0} onClick={() => stepCrate(-1)}>
                    <ChevronLeft size={16} strokeWidth={1.7} />
                  </IconButton>
                  <IconButton label="下一张" size="sm" disabled={safeCrateIndex >= records.length - 1} onClick={() => stepCrate(1)}>
                    <ChevronRight size={16} strokeWidth={1.7} />
                  </IconButton>
                </div>
              </div>
            </div>

            <section className={styles.cratePanel} style={{ '--record-glow': focusedGlow } as CSSProperties}>
              <div className={styles.inspectorWash} aria-hidden />
              <div className={styles.inspectorMeta} style={{ position: 'relative', zIndex: 1 }}>
                <div className={styles.inspectorTags}>
                  <span className={styles.lpPill}>
                    <Disc3 size={11} strokeWidth={2.2} />
                    {focusedCrateRecord.isSingle ? '7" SINGLE' : `LP · ${focusedCrateRecord.tracks.length} 首`}
                  </span>
                  {focusedCrateRecord.formatBadge && <span className={styles.lpPill}>{focusedCrateRecord.formatBadge}</span>}
                  {focusedCrateRecord.totalDuration > 0 && (
                    <span className={styles.metaMuted}>{formatRecordDuration(focusedCrateRecord.totalDuration)}</span>
                  )}
                </div>
                <h3 className={styles.inspectorTitle}>{focusedCrateRecord.title}</h3>
                <span className={styles.inspectorArtist}>{focusedCrateRecord.artist}</span>
                <div className={styles.inspectorActions}>
                  <Button
                    variant="primary"
                    className={styles.compactBtn}
                    icon={focusedPlaying ? <Pause size={13} strokeWidth={0} fill="currentColor" /> : <Play size={13} strokeWidth={0} fill="currentColor" />}
                    onClick={() => playRecord(focusedCrateRecord)}
                  >
                    {focusedPlaying ? '暂停' : '落针播放'}
                  </Button>
                  <Button className={styles.compactBtn} icon={<ListPlus size={14} strokeWidth={1.6} />} onClick={() => enqueueRecord(focusedCrateRecord)}>
                    加入队列
                  </Button>
                  {focusedCrateRecord.albumId && focusedCrateRecord.source && (
                    <Button className={styles.compactBtn} variant="ghost" icon={<ExternalLink size={13} strokeWidth={1.6} />} onClick={() => openAlbumPage(focusedCrateRecord)}>
                      完整专辑
                    </Button>
                  )}
                </div>
              </div>

              <div className={styles.inspectorHead} style={{ position: 'relative', zIndex: 1 }}>
                <span className={styles.inspectorHeadLabel}>
                  曲目清单（{focusedCrateRecord.tracks.length}）
                </span>
              </div>

              <div className={styles.cratePanelTracks} style={{ position: 'relative', zIndex: 1 }} data-scroll-native>
                {renderTrackRows(focusedCrateRecord)}
              </div>
            </section>
          </div>
        );
      })()}
    </div>
  );
}
