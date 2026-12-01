'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Calendar, ChevronLeft, ChevronRight, Disc3, Download, Moon, Play, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Cover } from '@/components/common/Cover';
import { usePlayer } from '@/components/player/player-store';
import { toast } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { AnnualReport, ListeningSource } from '@/lib/me-client';
import { exportAnnualPosterPng, type PosterTheme } from './poster-export';
import styles from './AnnualReportModal.module.css';

const SLIDE_COUNT = 5;

const PLATFORM_COLORS: Record<ListeningSource, string> = {
  netease: '#ef4444',
  qq: '#22c55e',
  kugou: '#3b82f6',
  'kugou-lite': '#06b6d4',
  local: '#a855f7',
};

const POSTER_THEMES: Array<{ id: PosterTheme; label: string }> = [
  { id: 'vinyl', label: '黑胶暗夜' },
  { id: 'paper', label: '暖纸唱片' },
  { id: 'aura', label: '封面弥散' },
];

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const shortDateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });

function formatHours(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`;
  const h = minutes / 60;
  return h >= 10 ? `${Math.round(h)} 小时` : `${h.toFixed(1)} 小时`;
}

/**
 * Full-screen magazine/poster-style Annual Listening Report modal.
 * Supports keyboard navigation (←/→/Esc), year switching, direct song preview,
 * 3 curated collector poster themes, and 1080×1920 PNG export.
 */
export function AnnualReportModal({ open, onClose, report, years, onSelectYear }: {
  open: boolean;
  onClose: () => void;
  report: AnnualReport | null;
  years: number[];
  onSelectYear: (year: number) => void;
}) {
  const player = usePlayer();
  const [slide, setSlide] = useState(0);
  const [direction, setDirection] = useState(1);
  const [posterTheme, setPosterTheme] = useState<PosterTheme>('vinyl');
  const [exporting, setExporting] = useState(false);

  const go = useCallback((nextIndex: number) => {
    setSlide(current => {
      const clamped = Math.max(0, Math.min(SLIDE_COUNT - 1, nextIndex));
      if (clamped !== current) setDirection(clamped > current ? 1 : -1);
      return clamped;
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      else if (event.key === 'ArrowRight' || event.key === ' ') { event.preventDefault(); go(slide + 1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); go(slide - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, go, slide]);

  const handleSavePoster = async () => {
    if (!report || exporting) return;
    setExporting(true);
    try {
      await exportAnnualPosterPng(report, posterTheme);
      toast.success(`已保存 ${report.year} 年度海报`);
    } catch {
      toast.error('海报导出失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  if (typeof document === 'undefined' || !open || !report) return null;

  const maxMonth = Math.max(1, ...report.monthly.map(m => m.count));

  return createPortal(
    <AnimatePresence>
      <motion.div
        className={styles.overlay}
        data-slide={slide}
        role="dialog"
        aria-modal="true"
        aria-label={`${report.year} 年度听歌报告`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.24 }}
      >
        {/* Ambient blurred cover aura + print grain */}
        {report.topTrack?.cover && (
          <div className={styles.backdrop} aria-hidden>
            <Cover src={report.topTrack.cover} seed={report.topTrack.title} className={styles.backdropImg} radius={0} />
          </div>
        )}
        <div className={styles.vignette} aria-hidden />

        {/* Top bar: story progress + year selector + close */}
        <header className={styles.topBar}>
          <div className={styles.progressTrack} role="tablist" aria-label="报告章节">
            {Array.from({ length: SLIDE_COUNT }, (_, idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={slide === idx}
                aria-label={`第 ${idx + 1} 页`}
                className={cn(styles.progressSeg, idx < slide && styles.progressDone, idx === slide && styles.progressActive)}
                onClick={() => go(idx)}
              />
            ))}
          </div>

          <div className={styles.topControls}>
            {years.length > 1 && (
              <div className={styles.yearSwitch}>
                {years.map(y => (
                  <button
                    key={y}
                    type="button"
                    className={cn(styles.yearPill, y === report.year && styles.yearPillActive)}
                    onClick={() => onSelectYear(y)}
                  >
                    {y}
                  </button>
                ))}
              </div>
            )}
            <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="关闭年度报告">
              <X size={20} strokeWidth={1.6} />
            </button>
          </div>
        </header>

        {/* Main animated slide stage */}
        <main className={styles.stage}>
          <button
            type="button"
            className={cn(styles.navBtn, styles.navPrev)}
            disabled={slide === 0}
            onClick={() => go(slide - 1)}
            aria-label="上一页"
          >
            <ChevronLeft size={22} strokeWidth={1.6} />
          </button>

          <div className={styles.slideViewport}>
            <AnimatePresence mode="wait" custom={direction} initial={false}>
              <motion.section
                key={`${report.year}:${slide}`}
                className={styles.slide}
                custom={direction}
                initial={{ opacity: 0, x: direction * 36 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction * -36 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                {slide === 0 && (
                  <div className={styles.coverSlide}>
                    <span className={styles.watermarkYear} aria-hidden>{report.year}</span>
                    <div className={styles.coverVinylHero}>
                      <span className={styles.heroDisc} aria-hidden />
                      <Cover
                        src={report.topTrack?.cover}
                        seed={report.topTrack?.title ?? String(report.year)}
                        size={196}
                        radius={18}
                        className={styles.heroCover}
                      />
                    </div>
                    <span className={styles.eyebrow}>
                      <Disc3 size={14} strokeWidth={1.7} />
                      COCO MUSIC · {report.year} 年度听歌印记
                    </span>
                    <h1 className={styles.displayTitle}>{report.persona.title}</h1>
                    <p className={styles.displaySub}>{report.persona.subtitle}</p>
                    <div className={styles.tagRow}>
                      {report.persona.tags.map(tag => (
                        <span key={tag} className={styles.personaTag}>{tag}</span>
                      ))}
                    </div>
                    <div className={styles.heroStats}>
                      <div><strong>{formatHours(report.totalMinutes)}</strong><span>累计聆听</span></div>
                      <div><strong>{report.totalPlays}</strong><span>播放次数</span></div>
                      <div><strong>{report.uniqueTracks}</strong><span>听过曲目</span></div>
                      <div><strong>{report.activeDays} 天</strong><span>有歌相伴</span></div>
                    </div>
                    <button type="button" className={styles.primaryCta} onClick={() => go(1)}>
                      翻开年度记忆
                      <ChevronRight size={16} strokeWidth={2} />
                    </button>
                  </div>
                )}

                {slide === 1 && (
                  <div className={styles.songSlide}>
                    <div className={styles.songArtCol}>
                      <div className={styles.songSleeve}>
                        <span className={styles.songDisc} aria-hidden />
                        <Cover
                          src={report.topTrack?.cover}
                          seed={report.topTrack?.title ?? 'song'}
                          size={260}
                          radius={16}
                          className={styles.songCover}
                        />
                      </div>
                    </div>
                    <div className={styles.songMetaCol}>
                      <span className={styles.eyebrow}>CHAPTER 01 · 年度单曲</span>
                      <h2 className={styles.slideHeading}>{report.topTrack?.title ?? '暂无年度单曲'}</h2>
                      <p className={styles.slideArtist}>{report.topTrack?.artist ?? '—'}</p>
                      {report.topTrack && (
                        <>
                          <div className={styles.bigCounter}>
                            <strong>{report.topTrack.count}</strong>
                            <span>次循环播放</span>
                          </div>
                          <p className={styles.storyCopy}>
                            你在 {shortDateFormat.format(report.topTrack.firstPlayedAt)} 第一次听见它，之后一次次把它留在了耳机里。
                          </p>
                          {report.topTrack.track && (
                            <button
                              type="button"
                              className={styles.playSongBtn}
                              onClick={() => player.play(report.topTrack!.track!)}
                            >
                              <Play size={14} fill="currentColor" strokeWidth={0} />
                              立即重温这首歌
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {slide === 2 && (
                  <div className={styles.splitSlide}>
                    <div className={styles.splitCol}>
                      <span className={styles.eyebrow}>CHAPTER 02 · 年度歌手</span>
                      <h2 className={styles.slideHeading}>{report.topArtist?.name ?? '暂无数据'}</h2>
                      {report.topArtist && (
                        <p className={styles.storyCopy}>
                          全年共聆听 <strong>{report.topArtist.count}</strong> 次，覆盖 TA 的 <strong>{report.topArtist.songCount}</strong> 首作品。
                        </p>
                      )}
                      <div className={styles.rankList}>
                        {report.topArtists.map((artist, idx) => (
                          <div key={artist.name} className={styles.rankRow}>
                            <span className={styles.rankNum}>0{idx + 1}</span>
                            <Cover src={artist.cover} seed={artist.name} size={38} radius={999} />
                            <span className={styles.rankName}>{artist.name}</span>
                            <span className={styles.rankVal}>{artist.count} 次</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className={styles.splitCol}>
                      <span className={styles.eyebrow}>CROSS-PLATFORM · 跨平台足迹</span>
                      <h3 className={styles.subHeading}>
                        跨越 {report.platforms.length} 个音源自由听歌
                      </h3>
                      <div className={styles.platformStack}>
                        {report.platforms.map(p => (
                          <div key={p.source} className={styles.platformRow}>
                            <div className={styles.platformRowHead}>
                              <span className={styles.platformName}>
                                <i style={{ backgroundColor: PLATFORM_COLORS[p.source] }} />
                                {p.label}
                              </span>
                              <span className={styles.platformPct}>{Math.round(p.share * 100)}% · {p.count} 次</span>
                            </div>
                            <div className={styles.platformTrack}>
                              <span
                                className={styles.platformFill}
                                style={{ width: `${Math.max(4, p.share * 100)}%`, backgroundColor: PLATFORM_COLORS[p.source] }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {slide === 3 && (
                  <div className={styles.timeSlide}>
                    <span className={styles.eyebrow}>CHAPTER 03 · 四季与深夜</span>
                    <h2 className={styles.slideHeading}>
                      {report.busiestMonth
                        ? `${report.busiestMonth.month} 月是你今年最爱听歌的月份`
                        : '你的年度听歌节律'}
                    </h2>

                    <div className={styles.monthChart}>
                      {report.monthly.map(m => {
                        const pct = m.count === 0 ? 8 : Math.max(16, Math.round((m.count / maxMonth) * 100));
                        const isPeak = report.busiestMonth?.month === m.month;
                        return (
                          <div key={m.month} className={styles.monthCol}>
                            <div className={styles.monthBarWrap}>
                              <span
                                className={cn(styles.monthBar, isPeak && styles.monthBarPeak)}
                                style={{ height: `${pct}%` }}
                                data-tooltip={`${m.month}月 · ${m.count} 次`}
                              />
                            </div>
                            <span className={styles.monthLabel}>{m.month}月</span>
                          </div>
                        );
                      })}
                    </div>

                    <div className={styles.momentGrid}>
                      <div className={styles.momentCard}>
                        <span className={styles.momentEyebrow}>
                          <Moon size={13} strokeWidth={1.7} />
                          {report.lateNightTrack ? '最晚的深夜单曲' : '最常听歌的时段'}
                        </span>
                        {report.lateNightTrack ? (
                          <>
                            <strong>{clockFormat.format(report.lateNightTrack.playedAt)} · 《{report.lateNightTrack.title}》</strong>
                            <small>{report.lateNightTrack.artist} · {shortDateFormat.format(report.lateNightTrack.playedAt)}</small>
                          </>
                        ) : (
                          <>
                            <strong>{String(report.peakHour).padStart(2, '0')}:00 · {report.chronotype}</strong>
                            <small>在这个时间段，你的耳机最常亮起</small>
                          </>
                        )}
                      </div>

                      <div className={styles.momentCard}>
                        <span className={styles.momentEyebrow}>
                          <Calendar size={13} strokeWidth={1.7} />
                          今年听歌最多的一天
                        </span>
                        {report.busiestDay ? (
                          <>
                            <strong>{report.busiestDay.date} · 共 {report.busiestDay.count} 次</strong>
                            <small>那天陪你最多的是《{report.busiestDay.topTitle}》</small>
                          </>
                        ) : (
                          <>
                            <strong>连续 {report.longestStreak} 天</strong>
                            <small>最长连续听歌纪录</small>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {slide === 4 && (
                  <div className={styles.posterSlide}>
                    <div className={styles.posterPreview} data-poster-theme={posterTheme}>
                      <div className={styles.posterHead}>
                        <span>COCO MUSIC · {report.year}</span>
                        <span>SOUNDPRINT</span>
                      </div>
                      <div className={styles.posterTitleBlock}>
                        <strong>{report.year}</strong>
                        <h3>{report.persona.title}</h3>
                      </div>
                      <div className={styles.posterHero}>
                        <Cover src={report.topTrack?.cover} seed={report.topTrack?.title ?? 'poster'} size={92} radius={12} />
                        <div className={styles.posterHeroMeta}>
                          <small>年度单曲</small>
                          <strong>{report.topTrack?.title ?? '—'}</strong>
                          <span>{report.topTrack?.artist ?? '—'}{report.topTrack ? ` · ${report.topTrack.count} 次` : ''}</span>
                        </div>
                      </div>
                      <div className={styles.posterMetrics}>
                        <div><small>累计时长</small><strong>{formatHours(report.totalMinutes)}</strong></div>
                        <div><small>播放次数</small><strong>{report.totalPlays}</strong></div>
                        <div><small>相伴天数</small><strong>{report.activeDays} 天</strong></div>
                        <div><small>常驻音源</small><strong>{report.platforms[0]?.label ?? '本地'}</strong></div>
                      </div>
                      <div className={styles.posterTopList}>
                        {report.topTracks.slice(0, 3).map((t, i) => (
                          <div key={t.trackId} className={styles.posterTopRow}>
                            <span>0{i + 1}</span>
                            <strong>{t.title}</strong>
                            <small>{t.count} 次</small>
                          </div>
                        ))}
                      </div>
                      <div className={styles.posterFoot}>本机跨平台听歌印记 · CoCo Music</div>
                    </div>

                    <div className={styles.posterActions}>
                      <span className={styles.eyebrow}>FINALE · 收藏你的年度海报</span>
                      <h2 className={styles.slideHeading}>把 {report.year} 的声音存下来</h2>
                      <p className={styles.storyCopy}>
                        所有统计均由本机 SQLite 跨平台播放记录本地生成，不上传云端。可切换海报质感并一键保存为 1080×1920 高清图片。
                      </p>
                      <div className={styles.themeRow}>
                        {POSTER_THEMES.map(t => (
                          <button
                            key={t.id}
                            type="button"
                            className={cn(styles.themeBtn, posterTheme === t.id && styles.themeBtnActive)}
                            onClick={() => setPosterTheme(t.id)}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={styles.primaryCta}
                        disabled={exporting}
                        onClick={handleSavePoster}
                      >
                        <Download size={16} strokeWidth={1.8} />
                        {exporting ? '正在生成高清海报…' : '保存高清海报 (PNG)'}
                      </button>
                    </div>
                  </div>
                )}
              </motion.section>
            </AnimatePresence>
          </div>

          <button
            type="button"
            className={cn(styles.navBtn, styles.navNext)}
            disabled={slide === SLIDE_COUNT - 1}
            onClick={() => go(slide + 1)}
            aria-label="下一页"
          >
            <ChevronRight size={22} strokeWidth={1.6} />
          </button>
        </main>

        <footer className={styles.footerHint}>
          <span>{slide + 1} / {SLIDE_COUNT}</span>
          <span>支持 ← / → 方向键翻页 · Esc 退出</span>
        </footer>
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}
