import { CatalogError } from '../music/errors';
import { validId } from '../music/ids';
import { neteaseEapi, neteaseRequest } from '../music/netease/client';
import { mapTrack as mapNeteaseTrack } from '../music/netease/mappers';
import { auth as qqAuth, qqBatch, QQError } from '../music/qq/client';
import { mapTrack, record, rows } from '../music/qq/mappers';
import { session } from '../music/session';
import type { AnnualReportSource, PlatformAnnualReport, PlatformAnnualYearItem, PlatformPersonalProfile, PlatformPersonalRankingItem } from './types';

function nonnegativeInt(value: unknown): number | undefined {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function availableYears(values: unknown[]) {
  const years = values.map(nonnegativeInt).filter((year): year is number => year !== undefined && year >= 2000 && year <= 2100);
  return [...new Set(years)].sort((a, b) => b - a);
}

function mapNeteaseRecordList(rawList: unknown): PlatformPersonalRankingItem[] | undefined {
  if (!Array.isArray(rawList)) return undefined;
  const items = rows(rawList).slice(0, 30).flatMap(entry => {
    const song = record(entry.song);
    const track = mapNeteaseTrack(song, 200);
    if (!validId('netease', 'song', track.id)) return [];
    const rawPlayCount = nonnegativeInt(entry.playCount);
    const rawScore = nonnegativeInt(entry.score);
    const playCount = rawPlayCount && rawPlayCount > 0 ? rawPlayCount : undefined;
    const score = rawScore && rawScore > 0 ? Math.min(100, rawScore) : undefined;
    return [{ track, playCount, score }];
  });
  return items.length ? items : undefined;
}

/**
 * Fetches the signed-in NetEase user's own personal play history (all-time & recent week)
 * and cumulative account listening totals. Strictly bound to the authenticated session's uid.
 */
async function fetchNeteasePersonal(uid: string, loginCookie: string): Promise<PlatformPersonalProfile | undefined> {
  const [allRes, weekRes, detailRes] = await Promise.allSettled([
    neteaseRequest<Record<string, unknown>>('/v1/play/record', { uid, type: 0 }),
    neteaseRequest<Record<string, unknown>>('/v1/play/record', { uid, type: 1 }),
    neteaseRequest<Record<string, unknown>>(`/v1/user/detail/${uid}`),
  ]);
  // Abort if the signed-in account changed mid-request.
  if (session.get('netease')?.cookie.MUSIC_U !== loginCookie) return undefined;

  const allTimeTracks = allRes.status === 'fulfilled' ? mapNeteaseRecordList(allRes.value.allData) : undefined;
  const weekTracks = weekRes.status === 'fulfilled' ? mapNeteaseRecordList(weekRes.value.weekData) : undefined;
  const detail = detailRes.status === 'fulfilled' ? record(detailRes.value) : {};
  const listenSongs = nonnegativeInt(detail.listenSongs);
  const accountDays = nonnegativeInt(detail.createDays);
  const level = nonnegativeInt(detail.level);

  if (!allTimeTracks && !weekTracks && listenSongs === undefined && accountDays === undefined && level === undefined) {
    return undefined;
  }
  return { listenSongs, accountDays, level, allTimeTracks, weekTracks };
}

async function neteaseAnnualReport(year?: number): Promise<PlatformAnnualReport> {
  const currentSession = session.get('netease');
  const login = currentSession?.cookie.MUSIC_U;
  const loginError = () => new CatalogError('请先登录网易云音乐账号', 401);
  if (!login) throw loginError();

  const uid = currentSession?.profile?.id;
  const [result, personal] = await Promise.all([
    neteaseEapi('/api/content/activity/listen/data/year/report'),
    uid ? fetchNeteasePersonal(uid, login).catch(() => undefined) : Promise.resolve(undefined),
  ]);
  if (session.get('netease')?.cookie.MUSIC_U !== login) throw loginError();
  const { yearItems } = record(result.data);
  if (!Array.isArray(yearItems)) throw new CatalogError('网易云音乐返回的年度听歌足迹无效');
  const items = rows(yearItems);
  const years = availableYears(items.map(item => item.year));

  const yearlyHistory: PlatformAnnualYearItem[] = items
    .flatMap(item => {
      const y = nonnegativeInt(item.year);
      if (y === undefined || y < 2000 || y > 2100) return [];
      return [{
        year: y,
        listenSeconds: nonnegativeInt(item.playDuration),
        listenCount: nonnegativeInt(item.playNum),
      }];
    })
    .sort((a, b) => a.year - b.year);

  const selected = year ?? years[0];
  if (selected === undefined || !years.includes(selected)) {
    return {
      source: 'netease',
      years,
      ...(yearlyHistory.length ? { yearlyHistory } : {}),
      ...(personal ? { personal } : {}),
      report: null,
    };
  }
  const item = items.find(entry => nonnegativeInt(entry.year) === selected);
  const listenSeconds = nonnegativeInt(item?.playDuration);
  const listenCount = nonnegativeInt(item?.playNum);
  return {
    source: 'netease',
    years,
    ...(yearlyHistory.length ? { yearlyHistory } : {}),
    ...(personal ? { personal } : {}),
    report: { year: selected, listenSeconds, listenCount },
  };
}

async function qqAnnualReport(year?: number): Promise<PlatformAnnualReport> {
  const login = qqAuth();
  const loginError = () => new CatalogError('请先登录 QQ 音乐账号', 401);
  if (!login) throw loginError();
  const reportModule = 'music.individuation.ListenReportSvr';
  // With no date QQ returns the newest completed year along with availableDates.
  const param = { type: 4, ...(year === undefined ? {} : { date: String(year) }), optionType: 1, token: '', uin: '', version: 'v2' };
  const result = await qqBatch({
    summary: { module: reportModule, method: 'GetBar', param },
    ranking: { module: reportModule, method: 'GetRank', param },
  });
  const current = qqAuth();
  if (current?.uin !== login.uin || current.key !== login.key) throw loginError();
  const summary = record(result.summary);
  const ranking = record(result.ranking);
  const summaryCode = nonnegativeInt(summary.code);
  if (summaryCode === 1000 || nonnegativeInt(ranking.code) === 1000) throw loginError();
  const data = record(summary.data);
  const years = availableYears(Array.isArray(data.availableDates) ? data.availableDates : []);
  const selected = year ?? years[0];
  if (summaryCode === 1 && !years.includes(selected)) return { source: 'qq', years, report: null };
  if (summaryCode !== 0) throw new QQError('QQ 音乐暂时无法获取年度听歌报告', 502, summaryCode);
  if (!years.includes(selected)) return { source: 'qq', years, report: null };

  const listenTime = record(data.listenTime);
  const activeHour = nonnegativeInt(listenTime.activeHour);
  const highlights = rows(data.highLights).flatMap(({ title, subtitle }) =>
    typeof title === 'string' && title ? [{ title, subtitle: typeof subtitle === 'string' && subtitle ? subtitle : undefined }] : []);
  const rank = record(ranking.data).rank;
  const topTracks = nonnegativeInt(ranking.code) === 0 && Array.isArray(rank)
    ? rows(rank).flatMap(item => {
      const track = mapTrack(record(item.track));
      const listenCount = nonnegativeInt(item.listenCnt);
      return validId('qq', 'song', track.id) && listenCount !== undefined ? [{ track, listenCount }] : [];
    })
    : undefined;
  return {
    source: 'qq',
    years,
    report: {
      year: selected,
      listenSeconds: nonnegativeInt(listenTime.listenTimeSec),
      listenCount: nonnegativeInt(listenTime.listenCnt),
      activeHour: activeHour !== undefined && activeHour < 24 ? activeHour : undefined,
      topTracks,
      highlights,
    },
  };
}

export function getPlatformAnnualReport(source: AnnualReportSource, year?: number): Promise<PlatformAnnualReport> {
  return source === 'netease' ? neteaseAnnualReport(year) : qqAnnualReport(year);
}
