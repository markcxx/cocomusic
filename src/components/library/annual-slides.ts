import type { AnnualReport, ListeningSource } from '@/lib/me-client';

export type AnnualSlideId =
  | 'cover'
  | 'listening'
  | 'library'
  | 'days'
  | 'months'
  | 'peak-day'
  | 'hours'
  | 'night'
  | 'song'
  | 'artist'
  | 'sources'
  | 'persona';

export interface AnnualSlideSpec {
  id: AnnualSlideId;
  chapterName: string;
  englishKicker: string;
  artSrc: string;
  align: 'left' | 'center' | 'right';
  dark: boolean;
  /** Primary display ink color harmonized with the illustration sky. */
  ink: string;
  /** Secondary copy ink color harmonized with the illustration sky. */
  subInk: string;
  /** Luminous ambient backdrop base color matching the illustration palette. */
  bg: string;
  /** Accent highlight color for subtle interactive elements. */
  accent: string;
}

export const CHINESE_MONTHS = [
  '', '一月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '十一月', '十二月',
] as const;

export const SOURCE_BAR_COLORS: Record<ListeningSource, string> = {
  netease: '#c45b5a',
  qq: '#3a9868',
  kugou: '#4c74b8',
  'kugou-lite': '#3798aa',
  local: '#8c5fb8',
};

export const SOURCE_SHORT_LABELS: Record<ListeningSource, string> = {
  netease: '网易云音乐',
  qq: 'QQ 音乐',
  kugou: '酷狗音乐',
  'kugou-lite': '酷狗概念版',
  local: '本地曲库',
};

const ALL_SLIDES: AnnualSlideSpec[] = [
  { id: 'cover', chapterName: '年度启幕', englishKicker: 'ANNUAL SOUNDPRINT', artSrc: '/images/annual-report/01-cover.webp', align: 'center', dark: false, ink: '#1e275f', subInk: '#2f3a75', bg: '#b6ccff', accent: '#4b6ce0' },
  { id: 'listening', chapterName: '聆听时光', englishKicker: 'TIME IN SOUND', artSrc: '/images/annual-report/02-listening.webp', align: 'left', dark: false, ink: '#4a3114', subInk: '#694a24', bg: '#f8e6c2', accent: '#c9852e' },
  { id: 'library', chapterName: '曲库广度', englishKicker: 'SONIC HORIZON', artSrc: '/images/annual-report/03-library.webp', align: 'left', dark: false, ink: '#154745', subInk: '#2c615f', bg: '#c4efe6', accent: '#239487' },
  { id: 'days', chapterName: '相伴日子', englishKicker: 'DAYS TOGETHER', artSrc: '/images/annual-report/04-days.webp', align: 'center', dark: false, ink: '#572a4f', subInk: '#734269', bg: '#f3d8ea', accent: '#b8569c' },
  { id: 'months', chapterName: '四季旋律', englishKicker: 'MONTHLY RHYTHM', artSrc: '/images/annual-report/05-months.webp', align: 'left', dark: false, ink: '#164636', subInk: '#2c5c4c', bg: '#cdeee2', accent: '#24946a' },
  { id: 'peak-day', chapterName: '难忘的一天', englishKicker: 'PEAK MEMORY', artSrc: '/images/annual-report/06-peak-day.webp', align: 'right', dark: false, ink: '#542131', subInk: '#703647', bg: '#f7ccb4', accent: '#cc5c56' },
  { id: 'hours', chapterName: '听歌时钟', englishKicker: 'LISTENING CLOCK', artSrc: '/images/annual-report/07-hours.webp', align: 'center', dark: false, ink: '#262d66', subInk: '#3e4680', bg: '#c6cefb', accent: '#5564d4' },
  { id: 'night', chapterName: '深夜微光', englishKicker: 'MIDNIGHT ECHO', artSrc: '/images/annual-report/08-night.webp', align: 'left', dark: true, ink: '#fff3d6', subInk: '#d2dcf6', bg: '#10184a', accent: '#ffe19c' },
  { id: 'song', chapterName: '年度单曲', englishKicker: 'SONG OF THE YEAR', artSrc: '/images/annual-report/09-song.webp', align: 'left', dark: false, ink: '#15463c', subInk: '#2b5d52', bg: '#c2f0e6', accent: '#1e967d' },
  { id: 'artist', chapterName: '年度歌手', englishKicker: 'ARTIST OF THE YEAR', artSrc: '/images/annual-report/10-artist.webp', align: 'center', dark: true, ink: '#fff4e6', subInk: '#e3cddc', bg: '#3b1c3d', accent: '#f6b3cf' },
  { id: 'sources', chapterName: '跨平台音源', englishKicker: 'WHERE MUSIC LIVES', artSrc: '/images/annual-report/11-sources.webp', align: 'left', dark: false, ink: '#1a3d5a', subInk: '#355673', bg: '#c8e1fa', accent: '#3c7cc7' },
  { id: 'persona', chapterName: '听歌人格', englishKicker: 'YOUR PERSONA', artSrc: '/images/annual-report/12-persona.webp', align: 'center', dark: false, ink: '#34235e', subInk: '#4e3c78', bg: '#dfd4fb', accent: '#7553c7' },
];

/**
 * Filters the 12 chapters to those that have data for the selected year.
 * A zero-play year renders only the cover in empty state.
 */
export function buildAnnualSlides(report: AnnualReport): AnnualSlideSpec[] {
  if (report.totalPlays <= 0) return [ALL_SLIDES[0]];
  return ALL_SLIDES.filter(slide => {
    switch (slide.id) {
      case 'months': return Boolean(report.busiestMonth);
      case 'peak-day': return Boolean(report.busiestDay);
      case 'night': return Boolean(report.lateNightTrack);
      case 'song': return Boolean(report.topTrack);
      case 'artist': return Boolean(report.topArtist);
      case 'sources': return report.platforms.length > 0;
      default: return true;
    }
  });
}

export function formatMmDdDot(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[1].padStart(2, '0')}.${parts[2].padStart(2, '0')}`;
}

export function formatIsoDateZh(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${Number(parts[1])} 月 ${Number(parts[2])} 日`;
}

export function formatMonthDayZh(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function formatClock24(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatDurationParts(minutes: number): { value: number; decimals: number; unit: string } {
  if (minutes < 60) return { value: minutes, decimals: 0, unit: '分钟' };
  const hours = minutes / 60;
  return hours >= 100
    ? { value: Math.round(hours), decimals: 0, unit: '小时' }
    : { value: Number(hours.toFixed(1)), decimals: 1, unit: '小时' };
}
