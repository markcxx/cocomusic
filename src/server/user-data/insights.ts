import type { DatabaseSync } from 'node:sqlite';
import { parseRow } from '../db/sql';
import type { Track } from '../../types/music';
import type {
  AnnualReport,
  DailyTrendPoint,
  DayPeriodShare,
  DurationBucket,
  HeatmapDay,
  InsightsRange,
  ListeningInsights,
  ListeningSource,
  ListeningSummary,
  PlatformShare,
  RankedAlbum,
  RankedArtist,
  RankedTrack,
} from './types';

type EventRow = {
  track_id: string;
  source: string;
  title: string;
  artist: string;
  album: string | null;
  duration: number;
  cover: string | null;
  played_at: number;
};

const SOURCE_LABELS: Record<ListeningSource, string> = {
  netease: '网易云音乐',
  qq: 'QQ 音乐',
  kugou: '酷狗音乐',
  'kugou-lite': '酷狗概念版',
  local: '本地音乐',
};

const DEFAULT_DURATION_SECONDS = 210;
const DAY_MS = 86_400_000;

function normalizeSource(raw: string): ListeningSource {
  if (raw === 'qq' || raw === 'kugou' || raw === 'kugou-lite' || raw === 'local') return raw;
  return 'netease';
}

function localDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function chronotypeForHour(hour: number): string {
  if (hour >= 0 && hour < 5) return '深夜漫游者';
  if (hour >= 5 && hour < 11) return '晨光听客';
  if (hour >= 11 && hour < 17) return '午后节拍手';
  if (hour >= 17 && hour < 21) return '日落旋律控';
  return '夜色收藏家';
}

function computePlatforms(events: readonly EventRow[]): PlatformShare[] {
  if (!events.length) return [];
  const counts = new Map<ListeningSource, number>();
  for (const e of events) {
    const src = normalizeSource(e.source);
    counts.set(src, (counts.get(src) ?? 0) + 1);
  }
  const total = events.length;
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([source, count]) => ({
      source,
      label: SOURCE_LABELS[source],
      count,
      share: count / total,
    }));
}

function computeHourly(events: readonly EventRow[]): { hourly: number[]; peakHour: number; chronotype: string } {
  const hourly = Array.from({ length: 24 }, () => 0);
  for (const e of events) {
    const h = new Date(e.played_at).getHours();
    if (h >= 0 && h < 24) hourly[h] += 1;
  }
  let peakHour = 21;
  let peakCount = -1;
  for (let h = 0; h < 24; h += 1) {
    if (hourly[h] > peakCount) {
      peakCount = hourly[h];
      peakHour = h;
    }
  }
  return { hourly, peakHour, chronotype: chronotypeForHour(peakHour) };
}

function computeDayPeriods(hourly: readonly number[], total: number): DayPeriodShare[] {
  const sum = (from: number, to: number) => {
    let s = 0;
    for (let h = from; h < to; h += 1) s += hourly[h] ?? 0;
    return s;
  };
  const denom = Math.max(1, total);
  const raw: Array<Omit<DayPeriodShare, 'share'>> = [
    { id: 'night', label: '凌晨', range: '00–06', count: sum(0, 6) },
    { id: 'morning', label: '上午', range: '06–12', count: sum(6, 12) },
    { id: 'afternoon', label: '下午', range: '12–18', count: sum(12, 18) },
    { id: 'evening', label: '夜晚', range: '18–24', count: sum(18, 24) },
  ];
  return raw.map(item => ({ ...item, share: item.count / denom }));
}

function computeWeekday(events: readonly EventRow[]): { weekday: number[]; weekendShare: number } {
  // Monday=0 .. Sunday=6
  const weekday = Array.from({ length: 7 }, () => 0);
  for (const e of events) {
    const idx = (new Date(e.played_at).getDay() + 6) % 7;
    weekday[idx] += 1;
  }
  const total = events.length;
  const weekend = weekday[5] + weekday[6];
  return { weekday, weekendShare: total > 0 ? weekend / total : 0 };
}

function computeDurationBuckets(events: readonly EventRow[]): DurationBucket[] {
  const counts = { short: 0, medium: 0, long: 0, epic: 0 };
  for (const e of events) {
    const sec = e.duration > 0 ? e.duration : DEFAULT_DURATION_SECONDS;
    if (sec < 180) counts.short += 1;
    else if (sec < 270) counts.medium += 1;
    else if (sec < 360) counts.long += 1;
    else counts.epic += 1;
  }
  const denom = Math.max(1, events.length);
  return [
    { id: 'short', label: '3 分以内', count: counts.short, share: counts.short / denom },
    { id: 'medium', label: '3–4.5 分', count: counts.medium, share: counts.medium / denom },
    { id: 'long', label: '4.5–6 分', count: counts.long, share: counts.long / denom },
    { id: 'epic', label: '6 分以上', count: counts.epic, share: counts.epic / denom },
  ];
}

function buildDailyTrend(events: readonly EventRow[], nowMs: number, days = 30): DailyTrendPoint[] {
  const byDay = new Map<string, { count: number; seconds: number }>();
  for (const e of events) {
    const key = localDateKey(e.played_at);
    const cur = byDay.get(key) ?? { count: 0, seconds: 0 };
    cur.count += 1;
    cur.seconds += e.duration > 0 ? e.duration : DEFAULT_DURATION_SECONDS;
    byDay.set(key, cur);
  }
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const start = new Date(today.getTime() - (days - 1) * DAY_MS);
  const out: DailyTrendPoint[] = [];
  for (let i = 0; i < days; i += 1) {
    const key = localDateKey(start.getTime() + i * DAY_MS);
    const entry = byDay.get(key);
    out.push({
      date: key,
      count: entry?.count ?? 0,
      minutes: entry ? Math.round(entry.seconds / 60) : 0,
    });
  }
  return out;
}

function computePunchCard(events: readonly EventRow[]): Array<[number, number, number]> {
  const buckets = new Map<string, number>();
  for (const e of events) {
    const d = new Date(e.played_at);
    const hour = d.getHours();
    const weekday = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const key = `${hour}:${weekday}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const out: Array<[number, number, number]> = [];
  for (const [key, count] of buckets.entries()) {
    const [hour, weekday] = key.split(':').map(Number);
    out.push([hour, weekday, count]);
  }
  return out;
}

function computeMonthly(events: readonly EventRow[]): Array<{ month: number; count: number; minutes: number }> {
  const raw = Array.from({ length: 12 }, (_, idx) => ({ month: idx + 1, count: 0, seconds: 0 }));
  for (const e of events) {
    const m = new Date(e.played_at).getMonth();
    raw[m].count += 1;
    raw[m].seconds += e.duration > 0 ? e.duration : DEFAULT_DURATION_SECONDS;
  }
  return raw.map(r => ({ month: r.month, count: r.count, minutes: Math.round(r.seconds / 60) }));
}

function filterEventsByRange(events: readonly EventRow[], range: InsightsRange, nowMs: number): EventRow[] {
  if (range === 'all') return [...events];
  const today = new Date(nowMs);
  if (range === 'year') {
    const start = new Date(today.getFullYear(), 0, 1).getTime();
    return events.filter(e => e.played_at >= start);
  }
  const days = range === '7d' ? 7 : 30;
  today.setHours(0, 0, 0, 0);
  const cutoff = today.getTime() - (days - 1) * DAY_MS;
  return events.filter(e => e.played_at >= cutoff);
}

function rankAlbums(events: readonly EventRow[], limit = 8): { topAlbums: RankedAlbum[]; uniqueAlbums: number } {
  const map = new Map<string, RankedAlbum>();
  for (const e of events) {
    const name = e.album?.trim();
    if (!name) continue;
    const key = `${name}::${e.artist}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (!existing.cover && e.cover) existing.cover = e.cover;
    } else {
      map.set(key, { name, artist: e.artist, count: 1, cover: e.cover ?? undefined });
    }
  }
  return {
    topAlbums: [...map.values()].sort((a, b) => b.count - a.count).slice(0, limit),
    uniqueAlbums: map.size,
  };
}

function computeStreaks(dayKeys: readonly string[], nowMs: number): { current: number; longest: number } {
  if (!dayKeys.length) return { current: 0, longest: 0 };
  const unique = [...new Set(dayKeys)].sort();
  const toDayNum = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
  };
  const nums = unique.map(toDayNum);
  let longest = 1;
  let run = 1;
  for (let i = 1; i < nums.length; i += 1) {
    if (nums[i] === nums[i - 1] + 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }
  const todayNum = toDayNum(localDateKey(nowMs));
  const lastNum = nums[nums.length - 1];
  let current = 0;
  if (lastNum === todayNum || lastNum === todayNum - 1) {
    current = 1;
    for (let i = nums.length - 2; i >= 0; i -= 1) {
      if (nums[i] === nums[i + 1] - 1) current += 1;
      else break;
    }
  }
  return { current, longest };
}

function buildHeatmap(dayCounts: Map<string, number>, nowMs: number, weeks = 16): HeatmapDay[] {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  // Align end of grid to the Sunday of the current week (Mon=0 .. Sun=6)
  const weekday = (today.getDay() + 6) % 7;
  const endSunday = new Date(today.getTime() + (6 - weekday) * DAY_MS);
  const totalDays = weeks * 7;
  const startMonday = new Date(endSunday.getTime() - (totalDays - 1) * DAY_MS);

  const raw: Array<{ date: string; count: number }> = [];
  let max = 0;
  for (let i = 0; i < totalDays; i += 1) {
    const d = new Date(startMonday.getTime() + i * DAY_MS);
    const key = localDateKey(d.getTime());
    const count = dayCounts.get(key) ?? 0;
    if (count > max) max = count;
    raw.push({ date: key, count });
  }

  return raw.map(({ date, count }) => {
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count > 0) {
      const ratio = max <= 1 ? 1 : count / max;
      if (ratio >= 0.75) level = 4;
      else if (ratio >= 0.5) level = 3;
      else if (ratio >= 0.25) level = 2;
      else level = 1;
    }
    return { date, count, level };
  });
}

function splitArtists(artist: string): string[] {
  return artist
    .split(/\s*[/、,&]\s*/)
    .map(name => name.trim())
    .filter(name => Boolean(name) && name !== '未知歌手');
}

function rankTracksAndArtists(
  events: readonly EventRow[],
  trackLookup: Map<string, Track>,
  limit = 5,
): { topTracks: RankedTrack[]; topArtists: RankedArtist[]; uniqueTracks: number; uniqueArtists: number } {
  const trackMap = new Map<string, RankedTrack>();
  const artistMap = new Map<string, { count: number; songs: Set<string>; cover?: string }>();

  for (const e of events) {
    const src = normalizeSource(e.source);
    const existing = trackMap.get(e.track_id);
    if (existing) {
      existing.count += 1;
      if (e.played_at < existing.firstPlayedAt) existing.firstPlayedAt = e.played_at;
      if (e.played_at > existing.lastPlayedAt) {
        existing.lastPlayedAt = e.played_at;
        if (e.cover) existing.cover = e.cover;
      }
    } else {
      trackMap.set(e.track_id, {
        trackId: e.track_id,
        title: e.title,
        artist: e.artist,
        album: e.album ?? undefined,
        cover: e.cover ?? undefined,
        source: src,
        count: 1,
        firstPlayedAt: e.played_at,
        lastPlayedAt: e.played_at,
        track: trackLookup.get(e.track_id),
      });
    }

    const artists = splitArtists(e.artist);
    for (const name of artists.length ? artists : [e.artist]) {
      const entry = artistMap.get(name);
      if (entry) {
        entry.count += 1;
        entry.songs.add(e.track_id);
        if (!entry.cover && e.cover) entry.cover = e.cover;
      } else {
        artistMap.set(name, { count: 1, songs: new Set([e.track_id]), cover: e.cover ?? undefined });
      }
    }
  }

  const topTracks = [...trackMap.values()]
    .sort((a, b) => b.count - a.count || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, limit);

  const topArtists: RankedArtist[] = [...artistMap.entries()]
    .map(([name, info]) => ({ name, count: info.count, songCount: info.songs.size, cover: info.cover }))
    .sort((a, b) => b.count - a.count || b.songCount - a.songCount)
    .slice(0, limit);

  return {
    topTracks,
    topArtists,
    uniqueTracks: trackMap.size,
    uniqueArtists: artistMap.size,
  };
}

function buildPersona(args: {
  chronotype: string;
  platforms: PlatformShare[];
  totalPlays: number;
  uniqueTracks: number;
  topTrack: RankedTrack | null;
  lateNightCount: number;
}): AnnualReport['persona'] {
  const { chronotype, platforms, totalPlays, uniqueTracks, topTrack, lateNightCount } = args;
  const repeatRatio = uniqueTracks > 0 ? totalPlays / uniqueTracks : 1;
  const multiPlatform = platforms.length >= 2 && (platforms[1]?.share ?? 0) >= 0.15;

  let title = chronotype;
  let subtitle = '每一段旋律，都在你的本机留下了安静的回响。';

  if (multiPlatform && repeatRatio < 2.2) {
    title = '跨平台寻声旅人';
    subtitle = `在 ${platforms.length} 个音源之间自由穿梭，只为找到最对味的那一版。`;
  } else if (lateNightCount >= Math.max(3, Math.floor(totalPlays * 0.18))) {
    title = '午夜频率收藏家';
    subtitle = '城市安静下来的时候，耳机里的声音才真正亮起来。';
  } else if (repeatRatio >= 2.8 && topTrack) {
    title = '偏爱单曲循环派';
    subtitle = `遇到真正喜欢的旋律，愿意把《${topTrack.title}》一遍遍听进记忆里。`;
  } else if (uniqueTracks >= 40) {
    title = '广角旋律探索者';
    subtitle = '不设边界的听歌半径，总能在新歌里邂逅惊喜。';
  }

  const tags: string[] = [chronotype];
  if (multiPlatform) tags.push('多平台通听');
  if (repeatRatio >= 2.4) tags.push('长情循环');
  else if (uniqueTracks >= 20) tags.push('曲库猎手');
  if (platforms[0]) tags.push(`常驻${platforms[0].label}`);

  return { title, subtitle, tags: tags.slice(0, 4) };
}

function readTrackLookup(db: DatabaseSync): Map<string, Track> {
  const map = new Map<string, Track>();
  const rows = db.prepare('SELECT track_id, track FROM recent_plays').all() as Array<{ track_id: string; track: string }>;
  for (const row of rows) {
    const parsed = parseRow<Track>(row.track);
    if (parsed) map.set(row.track_id, parsed);
  }
  return map;
}

export function getListeningInsights(
  db: DatabaseSync,
  requestedYear?: number,
  nowMs = Date.now(),
  range: InsightsRange = 'all',
): ListeningInsights {
  const events = db
    .prepare('SELECT track_id, source, title, artist, album, duration, cover, played_at FROM play_events ORDER BY played_at ASC')
    .all() as EventRow[];
  const trackLookup = readTrackLookup(db);

  const now = new Date(nowMs);
  const currentYear = now.getFullYear();
  const month = now.getMonth() + 1; // 1..12
  const day = now.getDate();
  // Only surface the annual report during the year-end window (Dec 25 – Jan 10).
  const isYearEndSeason = (month === 12 && day >= 25) || (month === 1 && day <= 10);

  const yearSet = new Set<number>([currentYear]);
  for (const e of events) yearSet.add(new Date(e.played_at).getFullYear());

  // Range-scoped summary for the dedicated 听歌印记 studio
  const scopedEvents = filterEventsByRange(events, range, nowMs);
  const scopedDayCounts = new Map<string, number>();
  let totalSeconds = 0;
  for (const e of scopedEvents) {
    const key = localDateKey(e.played_at);
    scopedDayCounts.set(key, (scopedDayCounts.get(key) ?? 0) + 1);
    totalSeconds += e.duration > 0 ? e.duration : DEFAULT_DURATION_SECONDS;
  }

  const trendDays = range === '7d' ? 7 : range === '30d' ? 30 : 30;
  const scopedStreaks = computeStreaks([...scopedDayCounts.keys()], nowMs);
  const scopedHourly = computeHourly(scopedEvents);
  const scopedWeekday = computeWeekday(scopedEvents);
  const scopedRanked = rankTracksAndArtists(scopedEvents, trackLookup, 10);
  const scopedAlbums = rankAlbums(scopedEvents, 8);
  const summary: ListeningSummary = {
    range,
    totalPlays: scopedEvents.length,
    uniqueTracks: scopedRanked.uniqueTracks,
    uniqueArtists: scopedRanked.uniqueArtists,
    uniqueAlbums: scopedAlbums.uniqueAlbums,
    totalMinutes: Math.round(totalSeconds / 60),
    activeDays: scopedDayCounts.size,
    streakDays: scopedStreaks.current > 0 ? scopedStreaks.current : scopedStreaks.longest,
    longestStreak: scopedStreaks.longest,
    heatmap: buildHeatmap(scopedDayCounts, nowMs, 26),
    dailyTrend: buildDailyTrend(scopedEvents, nowMs, trendDays),
    monthly: computeMonthly(scopedEvents),
    hourly: scopedHourly.hourly,
    dayPeriods: computeDayPeriods(scopedHourly.hourly, scopedEvents.length),
    weekday: scopedWeekday.weekday,
    punchCard: computePunchCard(scopedEvents),
    weekendShare: scopedWeekday.weekendShare,
    durationBuckets: computeDurationBuckets(scopedEvents),
    discoveryRate: scopedEvents.length > 0 ? scopedRanked.uniqueTracks / scopedEvents.length : 0,
    peakHour: scopedHourly.peakHour,
    chronotype: scopedHourly.chronotype,
    platforms: computePlatforms(scopedEvents),
    topTracks: scopedRanked.topTracks,
    topArtists: scopedRanked.topArtists.slice(0, 8),
    topAlbums: scopedAlbums.topAlbums,
  };

  const years = [...yearSet].sort((a, b) => b - a);
  const defaultYear = month === 1 && day <= 10 && yearSet.has(currentYear - 1) ? currentYear - 1 : currentYear;
  const targetYear = requestedYear && yearSet.has(requestedYear) ? requestedYear : defaultYear;
  const yearEvents = events.filter(e => new Date(e.played_at).getFullYear() === targetYear);

  // Annual report for targetYear
  const monthlyCounts = Array.from({ length: 12 }, (_, idx) => ({ month: idx + 1, count: 0 }));
  const yearDayCounts = new Map<string, { count: number; titles: Map<string, number> }>();
  let yearSeconds = 0;
  let lateNightCount = 0;
  let latestNightEvent: { event: EventRow; minuteOfDay: number } | null = null;

  for (const e of yearEvents) {
    const d = new Date(e.played_at);
    monthlyCounts[d.getMonth()].count += 1;
    yearSeconds += e.duration > 0 ? e.duration : DEFAULT_DURATION_SECONDS;

    const key = localDateKey(e.played_at);
    const dayEntry = yearDayCounts.get(key) ?? { count: 0, titles: new Map<string, number>() };
    dayEntry.count += 1;
    dayEntry.titles.set(e.title, (dayEntry.titles.get(e.title) ?? 0) + 1);
    yearDayCounts.set(key, dayEntry);

    const h = d.getHours();
    if (h >= 0 && h < 5) {
      lateNightCount += 1;
      const mod = h * 60 + d.getMinutes();
      if (!latestNightEvent || mod > latestNightEvent.minuteOfDay) {
        latestNightEvent = { event: e, minuteOfDay: mod };
      }
    }
  }

  let busiestMonth: { month: number; count: number } | null = null;
  for (const m of monthlyCounts) {
    if (m.count > 0 && (!busiestMonth || m.count > busiestMonth.count)) busiestMonth = m;
  }

  let busiestDay: AnnualReport['busiestDay'] = null;
  for (const [date, info] of yearDayCounts.entries()) {
    if (!busiestDay || info.count > busiestDay.count) {
      let topTitle = '';
      let topCount = 0;
      for (const [title, cnt] of info.titles.entries()) {
        if (cnt > topCount) { topCount = cnt; topTitle = title; }
      }
      busiestDay = { date, count: info.count, topTitle };
    }
  }

  const yearRanked = rankTracksAndArtists(yearEvents, trackLookup, 5);
  const yearHourly = computeHourly(yearEvents);
  const yearPlatforms = computePlatforms(yearEvents);
  const yearStreaks = computeStreaks([...yearDayCounts.keys()], nowMs);

  const report: AnnualReport = {
    year: targetYear,
    totalPlays: yearEvents.length,
    uniqueTracks: yearRanked.uniqueTracks,
    uniqueArtists: yearRanked.uniqueArtists,
    totalMinutes: Math.round(yearSeconds / 60),
    activeDays: yearDayCounts.size,
    longestStreak: yearStreaks.longest,
    monthly: monthlyCounts,
    busiestMonth,
    topTrack: yearRanked.topTracks[0] ?? null,
    topTracks: yearRanked.topTracks,
    topArtist: yearRanked.topArtists[0] ?? null,
    topArtists: yearRanked.topArtists,
    platforms: yearPlatforms,
    hourly: yearHourly.hourly,
    peakHour: yearHourly.peakHour,
    chronotype: yearHourly.chronotype,
    lateNightTrack: latestNightEvent
      ? {
          title: latestNightEvent.event.title,
          artist: latestNightEvent.event.artist,
          cover: latestNightEvent.event.cover ?? undefined,
          playedAt: latestNightEvent.event.played_at,
        }
      : null,
    busiestDay,
    persona: buildPersona({
      chronotype: yearHourly.chronotype,
      platforms: yearPlatforms,
      totalPlays: yearEvents.length,
      uniqueTracks: yearRanked.uniqueTracks,
      topTrack: yearRanked.topTracks[0] ?? null,
      lateNightCount,
    }),
  };

  return { summary, years, report, isYearEndSeason };
}
