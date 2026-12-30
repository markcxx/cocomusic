'use client';

import type { EChartsCoreOption } from 'echarts/core';
import { motion } from 'framer-motion';
import { BarChart3, Clock3, Disc3, Mic2, Play, RefreshCw, TrendingUp, Trophy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Cover } from '@/components/common/Cover';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import { usePlayer } from '@/components/player/player-store';
import { Button, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { AnnualReportSource, PlatformAnnualReport } from '@/lib/me-client';
import { toTrack } from '@/lib/to-track';
import { AnimatedNumber, RevealPanel } from './AnimatedNumber';
import { EChart, useChartPalette } from './EChart';
import styles from './PlatformAnnualSection.module.css';

export interface PlatformFetchState {
  loading: boolean;
  data: PlatformAnnualReport | null;
  error?: string;
  unauthorized?: boolean;
}

const PLATFORM_META: Record<AnnualReportSource, {
  name: string;
  color: string;
  colorRgb: string;
  glowClass: string;
}> = {
  netease: {
    name: '网易云音乐',
    color: '#e84343',
    colorRgb: '232, 67, 67',
    glowClass: styles.glowNetease,
  },
  qq: {
    name: 'QQ 音乐',
    color: '#22c55e',
    colorRgb: '34, 197, 94',
    glowClass: styles.glowQq,
  },
};

const ARTIST_PALETTE = ['#e84343', '#f97316', '#f59e0b', '#ec4899', '#8b5cf6', '#3b82f6'];

function secondsToHoursValue(seconds?: number): { value: number; decimals: number; unit: string } {
  const sec = seconds ?? 0;
  if (sec < 3600) return { value: Math.round(sec / 60), decimals: 0, unit: '分钟' };
  const hours = sec / 3600;
  return { value: hours, decimals: hours >= 10 ? 0 : 1, unit: '小时' };
}

/**
 * Independent single-platform official annual report view (either NetEase Cloud Music
 * OR QQ Music — completely separated, each with its own year selector, brand accent,
 * vertical odometer numbers, and tailored ECharts visualizations).
 */
export function PlatformAnnualSection({
  source,
  state,
  selectedYear,
  onSelectYear,
  onRefresh,
}: {
  source: AnnualReportSource;
  state: PlatformFetchState;
  selectedYear?: number;
  onSelectYear: (year: number) => void;
  onRefresh: () => void;
}) {
  const player = usePlayer();
  const palette = useChartPalette();
  const meta = PLATFORM_META[source];
  const [neteaseRankScope, setNeteaseRankScope] = useState<'all' | 'week'>('all');

  const years = state.data?.years ?? [];
  const report = state.data?.report ?? null;
  const personal = state.data?.personal;
  const yearlyHistory = useMemo(() => state.data?.yearlyHistory ?? [], [state.data?.yearlyHistory]);
  const displayYear = selectedYear ?? report?.year ?? years[0];

  const listenSeconds = report?.listenSeconds ?? 0;
  const listenCount = report?.listenCount ?? 0;
  const durationDisplay = secondsToHoursValue(listenSeconds);
  const dailyMinutes = Math.round(listenSeconds / 365 / 60);
  const dailySongs = listenCount > 0 ? Number((listenCount / 365).toFixed(1)) : 0;
  const equivalentDays = (listenSeconds / 86400).toFixed(1);
  const equivalentAlbums = Math.max(0, Math.round(listenSeconds / (42 * 60)));
  const equivalentMovies = Math.max(0, Math.round(listenSeconds / (120 * 60)));

  // Year-over-year comparison for NetEase (changes dynamically as the user switches years)
  const prevYearItem = useMemo(
    () => (report ? yearlyHistory.find(item => item.year === report.year - 1) : undefined),
    [yearlyHistory, report],
  );
  const yoyDurationPct = prevYearItem?.listenSeconds && prevYearItem.listenSeconds > 0
    ? Math.round(((listenSeconds - prevYearItem.listenSeconds) / prevYearItem.listenSeconds) * 100)
    : null;

  const qqTopTracks = useMemo(() => report?.topTracks ?? [], [report]);

  // NetEase personal play records (all-time vs recent week)
  const hasAllTime = Boolean(personal?.allTimeTracks?.length);
  const hasWeek = Boolean(personal?.weekTracks?.length);
  const activeScope = neteaseRankScope === 'week' && hasWeek ? 'week' : hasAllTime ? 'all' : 'week';
  const neteaseRankTracks = useMemo(
    () => (activeScope === 'week' ? personal?.weekTracks ?? [] : personal?.allTimeTracks ?? []),
    [activeScope, personal],
  );
  const neteaseUsesExactCount = useMemo(
    () => neteaseRankTracks.some(item => item.playCount !== undefined),
    [neteaseRankTracks],
  );

  // Aggregate personal Top Artists from the user's own NetEase play record list
  const neteaseTopArtists = useMemo(() => {
    const map = new Map<string, { name: string; weight: number; songs: number }>();
    for (const item of neteaseRankTracks) {
      const weight = item.playCount ?? item.score ?? 1;
      const names = item.track.artists?.map(a => a.name).filter(Boolean) ?? [item.track.artist];
      for (const name of names) {
        if (!name || name === '未知歌手') continue;
        const prev = map.get(name);
        if (prev) {
          prev.weight += weight;
          prev.songs += 1;
        } else {
          map.set(name, { name, weight, songs: 1 });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.weight - a.weight || b.songs - a.songs).slice(0, 6);
  }, [neteaseRankTracks]);

  const baseTooltip = useMemo(() => ({
    backgroundColor: palette.tooltipBg,
    borderColor: palette.tooltipBorder,
    borderWidth: 1,
    padding: [8, 12],
    textStyle: { color: palette.textStrong, fontSize: 12 },
    extraCssText: 'border-radius: 10px; backdrop-filter: blur(14px);',
  }), [palette]);

  // NetEase: Multi-Year Combo Chart (Yearly Play Count Bars + Listening Hours Smooth Area)
  const neteaseYearlyOption = useMemo<EChartsCoreOption>(() => {
    if (!yearlyHistory.length) return {};
    const labels = yearlyHistory.map(item => `${item.year}年`);
    const counts = yearlyHistory.map(item => item.listenCount ?? 0);
    const hours = yearlyHistory.map(item => Number(((item.listenSeconds ?? 0) / 3600).toFixed(1)));
    return {
      animationDuration: 700,
      animationEasing: 'cubicOut',
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `rgba(${meta.colorRgb}, 0.06)` } },
      },
      legend: {
        right: 0,
        top: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: palette.textMuted, fontSize: 11.5 },
      },
      grid: { left: 42, right: 44, top: 32, bottom: 24 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: palette.splitLine } },
        axisTick: { show: false },
        axisLabel: { color: palette.textBody, fontSize: 11.5, margin: 10 },
      },
      yAxis: [
        {
          type: 'value',
          name: '次',
          nameTextStyle: { color: palette.textMuted, fontSize: 11, padding: [0, 18, 0, 0] },
          splitLine: { lineStyle: { color: palette.splitLine, type: 'dashed' } },
          axisLabel: { color: palette.textMuted, fontSize: 11 },
        },
        {
          type: 'value',
          name: '小时',
          nameTextStyle: { color: palette.textMuted, fontSize: 11, padding: [0, 0, 0, 18] },
          splitLine: { show: false },
          axisLabel: { color: palette.textMuted, fontSize: 11 },
        },
      ],
      series: [
        {
          name: '年度播放(次)',
          type: 'bar',
          barMaxWidth: 28,
          data: counts.map((v, idx) => ({
            value: v,
            itemStyle: {
              borderRadius: [7, 7, 1, 1],
              color: yearlyHistory[idx]?.year === displayYear
                ? `rgba(${meta.colorRgb}, 0.82)`
                : `rgba(${meta.colorRgb}, 0.25)`,
            },
          })),
        },
        {
          name: '收听时长(小时)',
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.4,
          symbol: 'circle',
          symbolSize: 7,
          data: hours,
          lineStyle: { width: 2.5, color: meta.color },
          itemStyle: { color: meta.color, borderColor: palette.cardBg, borderWidth: 1.5 },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `rgba(${meta.colorRgb}, 0.26)` },
                { offset: 1, color: `rgba(${meta.colorRgb}, 0.01)` },
              ],
            },
          },
        },
      ],
    };
  }, [yearlyHistory, displayYear, baseTooltip, palette, meta.color, meta.colorRgb]);

  // NetEase: Personal Top 8 Songs Horizontal Bar Chart
  const neteaseTopChartOption = useMemo<EChartsCoreOption>(() => {
    const slice = neteaseRankTracks.slice(0, 8);
    return {
      animationDuration: 700,
      animationEasing: 'cubicOut',
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `rgba(${meta.colorRgb}, 0.07)` } },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? (params[0] as { dataIndex: number }) : null;
          if (!first) return '';
          const entry = slice[first.dataIndex];
          if (!entry) return '';
          const metric = entry.playCount !== undefined
            ? `播放 ${entry.playCount} 次`
            : entry.score !== undefined
              ? `听歌热度 ${entry.score}`
              : '';
          return `<strong>${entry.track.title}</strong><br/>${entry.track.artist}${metric ? ` · ${metric}` : ''}`;
        },
      },
      grid: { left: 104, right: 54, top: 8, bottom: 8 },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        inverse: true,
        data: slice.map(item => (item.track.title.length > 8 ? `${item.track.title.slice(0, 8)}…` : item.track.title)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textBody, fontSize: 12 },
      },
      series: [
        {
          type: 'bar',
          barWidth: 12,
          showBackground: true,
          backgroundStyle: { color: palette.splitLine, borderRadius: 99 },
          data: slice.map(item => item.playCount ?? item.score ?? 1),
          itemStyle: {
            borderRadius: 99,
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 1,
              y2: 0,
              colorStops: [
                { offset: 0, color: `rgba(${meta.colorRgb}, 0.44)` },
                { offset: 1, color: meta.color },
              ],
            },
          },
          label: {
            show: true,
            position: 'right',
            formatter: neteaseUsesExactCount ? '{c} 次' : '{c}',
            color: palette.textMuted,
            fontSize: 11.5,
          },
        },
      ],
    };
  }, [neteaseRankTracks, neteaseUsesExactCount, baseTooltip, palette, meta.color, meta.colorRgb]);

  // NetEase: Personal Top Artists Donut Chart (derived from user's personal play records)
  const neteaseArtistsOption = useMemo<EChartsCoreOption>(() => {
    const top = neteaseTopArtists[0];
    return {
      animationDuration: 700,
      tooltip: {
        ...baseTooltip,
        trigger: 'item',
        formatter: (params: unknown) => {
          const item = params as { dataIndex: number; percent: number };
          const artist = neteaseTopArtists[item.dataIndex];
          if (!artist) return '';
          return `<strong>${artist.name}</strong><br/>上榜 ${artist.songs} 首 · 占比 ${item.percent}%`;
        },
      },
      legend: {
        orient: 'vertical',
        right: 6,
        top: 'middle',
        itemWidth: 9,
        itemHeight: 9,
        icon: 'circle',
        itemGap: 10,
        textStyle: { color: palette.textBody, fontSize: 12 },
      },
      series: [
        {
          type: 'pie',
          radius: ['52%', '76%'],
          center: ['34%', '50%'],
          padAngle: 3,
          itemStyle: { borderRadius: 6 },
          label: {
            show: Boolean(top),
            position: 'center',
            formatter: top ? `{name|${top.name.length > 6 ? `${top.name.slice(0, 6)}…` : top.name}}\n{sub|最常听歌手}` : '',
            rich: {
              name: { fontSize: 15, fontWeight: 700, color: palette.textStrong, lineHeight: 22 },
              sub: { fontSize: 11, color: palette.textMuted, lineHeight: 16 },
            },
          },
          emphasis: { scale: true, scaleSize: 5 },
          data: neteaseTopArtists.map((a, idx) => ({
            name: a.name,
            value: a.weight,
            itemStyle: { color: ARTIST_PALETTE[idx % ARTIST_PALETTE.length] },
          })),
        },
      ],
    };
  }, [neteaseTopArtists, baseTooltip, palette]);

  // NetEase fallback: Listening scale equivalence bar chart when personal play record is private
  const neteaseScaleOption = useMemo<EChartsCoreOption>(() => {
    const items = [
      { label: '完整专辑 (42m)', value: equivalentAlbums, unit: '张' },
      { label: '长片电影 (2h)', value: equivalentMovies, unit: '部' },
      { label: '持续收听 (小时)', value: Math.round(listenSeconds / 3600), unit: '小时' },
    ];
    return {
      animationDuration: 680,
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'none' },
      },
      grid: { left: 108, right: 56, top: 14, bottom: 14 },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        inverse: true,
        data: items.map(i => i.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textBody, fontSize: 12 },
      },
      series: [
        {
          type: 'bar',
          barWidth: 14,
          showBackground: true,
          backgroundStyle: { color: palette.splitLine, borderRadius: 99 },
          data: items.map(i => i.value),
          itemStyle: { borderRadius: 99, color: meta.color },
          label: {
            show: true,
            position: 'right',
            color: palette.textStrong,
            fontSize: 12,
            fontWeight: 600,
            formatter: (p: unknown) => {
              const item = p as { dataIndex: number };
              const it = items[item.dataIndex];
              return it ? `${it.value} ${it.unit}` : '';
            },
          },
        },
      ],
    };
  }, [equivalentAlbums, equivalentMovies, listenSeconds, baseTooltip, palette, meta.color]);

  // QQ Music: Top 8 Annual Songs horizontal bar chart
  const qqTopChartOption = useMemo<EChartsCoreOption>(() => {
    const slice = qqTopTracks.slice(0, 8);
    return {
      animationDuration: 700,
      animationEasing: 'cubicOut',
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `rgba(${meta.colorRgb}, 0.07)` } },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? (params[0] as { dataIndex: number }) : null;
          if (!first) return '';
          const entry = slice[first.dataIndex];
          return entry ? `<strong>${entry.track.title}</strong><br/>${entry.track.artist} · 播放 ${entry.listenCount} 次` : '';
        },
      },
      grid: { left: 104, right: 44, top: 8, bottom: 8 },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        inverse: true,
        data: slice.map(item => (item.track.title.length > 8 ? `${item.track.title.slice(0, 8)}…` : item.track.title)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textBody, fontSize: 12 },
      },
      series: [
        {
          type: 'bar',
          barWidth: 12,
          showBackground: true,
          backgroundStyle: { color: palette.splitLine, borderRadius: 99 },
          data: slice.map(item => item.listenCount),
          itemStyle: {
            borderRadius: 99,
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 1,
              y2: 0,
              colorStops: [
                { offset: 0, color: `rgba(${meta.colorRgb}, 0.45)` },
                { offset: 1, color: meta.color },
              ],
            },
          },
          label: {
            show: true,
            position: 'right',
            formatter: '{c} 次',
            color: palette.textMuted,
            fontSize: 11.5,
          },
        },
      ],
    };
  }, [qqTopTracks, baseTooltip, palette, meta.color, meta.colorRgb]);

  // QQ Music: 24h Active Hour spotlight chart
  const qqHourOption = useMemo<EChartsCoreOption>(() => {
    const peak = report?.activeHour;
    const hours = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
    const values = hours.map((_, h) => {
      if (peak === undefined) return 1;
      const dist = Math.min(Math.abs(h - peak), 24 - Math.abs(h - peak));
      if (dist === 0) return 10;
      if (dist === 1) return 6.2;
      if (dist === 2) return 3.4;
      if (dist === 3) return 2.1;
      return 1.2;
    });
    return {
      animationDuration: 700,
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'none' },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? (params[0] as { dataIndex: number }) : null;
          if (!first) return '';
          const h = first.dataIndex;
          return h === peak
            ? `<strong>${String(h).padStart(2, '0')}:00</strong><br/>你的年度最活跃听歌时段`
            : `${String(h).padStart(2, '0')}:00`;
        },
      },
      grid: { left: 12, right: 12, top: 28, bottom: 24 },
      xAxis: {
        type: 'category',
        data: hours,
        axisLine: { lineStyle: { color: palette.splitLine } },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 10.5, interval: 5 },
      },
      yAxis: { type: 'value', show: false, max: 11 },
      series: [
        {
          type: 'bar',
          data: values.map((v, h) => ({
            value: v,
            itemStyle: {
              borderRadius: [4, 4, 1, 1],
              color: h === peak
                ? meta.color
                : `rgba(${meta.colorRgb}, ${v > 2 ? 0.34 : 0.1})`,
            },
          })),
          markPoint: peak !== undefined ? {
            symbolSize: 38,
            label: { fontSize: 10, color: '#fff', formatter: `${String(peak).padStart(2, '0')}时` },
            itemStyle: { color: meta.color },
            data: [{ coord: [peak, 10] }],
          } : undefined,
        },
      ],
    };
  }, [report?.activeHour, baseTooltip, palette, meta.color, meta.colorRgb]);

  const playAllQqTracks = () => {
    const tracks = qqTopTracks.map(item => toTrack(item.track));
    if (tracks.length) player.play(tracks[0], tracks);
  };

  const playAllNeteaseTracks = () => {
    const tracks = neteaseRankTracks.map(item => toTrack(item.track));
    if (tracks.length) player.play(tracks[0], tracks);
  };

  return (
    <div className={styles.grid12}>
      {/* Interactive Year Bar scoped exclusively to this platform */}
      <div className={cn(styles.span12, styles.yearBar)}>
        <div className={styles.yearLeft}>
          <span className={styles.platformTag}>
            <i style={{ backgroundColor: meta.color }} />
            <strong>{meta.name}</strong>
          </span>
          <div className={styles.yearPills} role="tablist" aria-label={`${meta.name}年度选择`}>
            {years.length > 0 ? years.map(year => {
              const active = year === displayYear;
              return (
                <button
                  key={year}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={cn(styles.yearPill, active && styles.yearPillActive)}
                  onClick={() => onSelectYear(year)}
                >
                  {active && (
                    <motion.span
                      layoutId={`platform-year-${source}`}
                      className={styles.yearPillBg}
                      style={{ backgroundColor: meta.color }}
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      aria-hidden
                    />
                  )}
                  <span className={styles.yearPillLabel}>{year} 年</span>
                </button>
              );
            }) : (
              !state.loading && <span className={styles.yearPlaceholder}>暂无可选年份</span>
            )}
          </div>
        </div>
        <div className={styles.yearRight}>
          {source === 'netease' && personal?.level !== undefined && (
            <span className={styles.levelBadge}>
              Lv.{personal.level}
              {personal.accountDays !== undefined ? ` · 村龄 ${(personal.accountDays / 365).toFixed(1)} 年` : ''}
            </span>
          )}
          <button type="button" className={styles.refreshBtn} disabled={state.loading} onClick={onRefresh}>
            <RefreshCw size={13} strokeWidth={1.8} className={cn(state.loading && styles.spinning)} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {state.loading && !report ? (
        <div className={cn(styles.span12, styles.emptyState)}>
          <Spinner size={22} />
          <span>正在获取{meta.name}年度听歌数据…</span>
        </div>
      ) : state.unauthorized ? (
        <div className={cn(styles.span12, styles.emptyState)}>
          <Disc3 size={34} strokeWidth={1.2} />
          <strong>尚未登录{meta.name}</strong>
          <span>登录后即可在这里查看你在{meta.name}的历年官方年度听歌足迹。</span>
        </div>
      ) : state.error ? (
        <div className={cn(styles.span12, styles.emptyState)}>
          <Disc3 size={34} strokeWidth={1.2} />
          <strong>暂时无法读取{meta.name}年度数据</strong>
          <span>{state.error}</span>
        </div>
      ) : !report ? (
        <div className={cn(styles.span12, styles.emptyState)}>
          <Disc3 size={34} strokeWidth={1.2} />
          <strong>{displayYear ? `${displayYear} 年报告暂未开放` : '暂无可用的年度报告'}</strong>
          <span>可以切换到上方其他已开放的年份查看。</span>
        </div>
      ) : (
        <>
          {/* Section 1: Borderless Rolling Odometer KPI Band (12 cols) */}
          <RevealPanel index={0} className={cn(styles.span12, styles.kpiBand)}>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>{report.year} 年度收听时长</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={durationDisplay.value} decimals={durationDisplay.decimals} />
                <small>{durationDisplay.unit}</small>
              </strong>
              <span className={styles.kpiSub}>折合连续听歌 {equivalentDays} 天</span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>{report.year} 年度播放量</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={listenCount} />
                <small>次</small>
              </strong>
              <span className={styles.kpiSub}>平均每天约 {dailySongs} 首</span>
            </div>
            {source === 'qq' ? (
              <>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>最活跃听歌时段</span>
                  <strong className={styles.kpiValue}>
                    {report.activeHour !== undefined ? (
                      <>
                        <AnimatedNumber value={report.activeHour} format={v => String(Math.round(v)).padStart(2, '0')} />
                        <small>:00</small>
                      </>
                    ) : '—'}
                  </strong>
                  <span className={styles.kpiSub}>全年最常响起音乐的时刻</span>
                </div>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>年度最常听单曲</span>
                  <strong className={styles.kpiSong} title={qqTopTracks[0]?.track.title}>
                    <span>{qqTopTracks[0]?.track.title ?? '—'}</span>
                    {qqTopTracks[0] && <TrackTitleCopy title={qqTopTracks[0].track.title} />}
                  </strong>
                  <span className={styles.kpiSub}>
                    {qqTopTracks[0] ? `${qqTopTracks[0].track.artist} · 播放 ${qqTopTracks[0].listenCount} 次` : '官方年度排行'}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>{report.year} 日均收听</span>
                  <strong className={styles.kpiValue}>
                    <AnimatedNumber value={dailyMinutes} />
                    <small>分钟</small>
                  </strong>
                  <span className={styles.kpiSub}>按 {report.year} 全年 365 天平摊</span>
                </div>
                <div className={styles.kpiItem}>
                  <span className={styles.kpiLabel}>较上一年时长变化</span>
                  <strong className={styles.kpiValue}>
                    {yoyDurationPct !== null ? (
                      <>
                        {yoyDurationPct > 0 ? '+' : yoyDurationPct < 0 ? '-' : ''}
                        <AnimatedNumber value={Math.abs(yoyDurationPct)} />
                        <small>%</small>
                      </>
                    ) : (
                      <>
                        <AnimatedNumber value={equivalentAlbums} />
                        <small>张专辑</small>
                      </>
                    )}
                  </strong>
                  <span className={styles.kpiSub}>
                    {yoyDurationPct !== null
                      ? `对比 ${report.year - 1} 年收听时长`
                      : `折合完整专辑约 ${equivalentAlbums} 张`}
                  </span>
                </div>
              </>
            )}
          </RevealPanel>

          {/* ───────── NetEase Dedicated Sections ───────── */}
          {source === 'netease' && (
            <>
              {/* Multi-Year Trend Chart (Full-Width 12 cols — clicking any year bar selects that year!) */}
              {yearlyHistory.length >= 2 && (
                <RevealPanel index={1} className={cn(styles.span12, styles.panel, meta.glowClass)}>
                  <div className={styles.panelHead}>
                    <div className={styles.panelTitleGroup}>
                      <span className={styles.iconBox}><TrendingUp size={15} strokeWidth={1.8} /></span>
                      <div>
                        <h3>历年听歌趋势</h3>
                        <p>{yearlyHistory[0].year}–{yearlyHistory[yearlyHistory.length - 1].year} 年播放次数与收听时长 · 点击任意年份柱体可直接切换</p>
                      </div>
                    </div>
                    <span className={styles.panelTag}>当前选中 {report.year} 年</span>
                  </div>
                  <EChart
                    option={neteaseYearlyOption}
                    height={226}
                    onClick={({ dataIndex }) => {
                      if (dataIndex !== undefined && yearlyHistory[dataIndex]) {
                        onSelectYear(yearlyHistory[dataIndex].year);
                      }
                    }}
                  />
                </RevealPanel>
              )}

              {/* Clear section divider: below is account-lifetime / recent-week history (independent of year filter) */}
              {(personal?.listenSongs !== undefined || neteaseRankTracks.length > 0) && (
                <div className={cn(styles.span12, styles.lifetimeDivider)}>
                  <div className={styles.lifetimeHead}>
                    <h3>账号累计与个人听歌排行</h3>
                    <span className={styles.lifetimeNote}>以下为网易云账号全时期 / 近一周历史，不随上方年份切换</span>
                  </div>
                  <div className={styles.lifetimeStats}>
                    {personal?.listenSongs !== undefined && (
                      <span>累计听歌 <strong>{personal.listenSongs.toLocaleString('zh-CN')} 首</strong></span>
                    )}
                    {personal?.accountDays !== undefined && (
                      <span>网易云村龄 <strong>{personal.accountDays.toLocaleString('zh-CN')} 天</strong></span>
                    )}
                    {personal?.level !== undefined && (
                      <span>等级 <strong>Lv.{personal.level}</strong></span>
                    )}
                  </div>
                </div>
              )}

              {/* Personal Top Songs & Artists ECharts Row (6 + 6) */}
              {neteaseRankTracks.length > 0 ? (
                <>
                  <RevealPanel index={2} className={cn(styles.span6, styles.panel, meta.glowClass)}>
                    <div className={styles.panelHead}>
                      <div className={styles.panelTitleGroup}>
                        <span className={styles.iconBox}><BarChart3 size={15} strokeWidth={1.8} /></span>
                        <div>
                          <h3>个人听歌排行 TOP {Math.min(8, neteaseRankTracks.length)}</h3>
                          <p>来自你网易云账号的个人历史听歌排行</p>
                        </div>
                      </div>
                      {hasAllTime && hasWeek && (
                        <div className={styles.scopeSwitch} role="tablist" aria-label="听歌排行范围">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={activeScope === 'all'}
                            className={cn(styles.scopeBtn, activeScope === 'all' && styles.scopeBtnActive)}
                            onClick={() => setNeteaseRankScope('all')}
                          >
                            所有时间
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={activeScope === 'week'}
                            className={cn(styles.scopeBtn, activeScope === 'week' && styles.scopeBtnActive)}
                            onClick={() => setNeteaseRankScope('week')}
                          >
                            最近一周
                          </button>
                        </div>
                      )}
                    </div>
                    <EChart option={neteaseTopChartOption} height={240} />
                  </RevealPanel>

                  <RevealPanel index={3} className={cn(styles.span6, styles.panel, meta.glowClass)}>
                    <div className={styles.panelHead}>
                      <div className={styles.panelTitleGroup}>
                        <span className={styles.iconBox}><Mic2 size={15} strokeWidth={1.8} /></span>
                        <div>
                          <h3>个人常听歌手分布</h3>
                          <p>根据你{activeScope === 'week' ? '最近一周' : '所有时间'}的听歌排行聚合</p>
                        </div>
                      </div>
                      <span className={styles.panelTag}>TOP {neteaseTopArtists.length}</span>
                    </div>
                    <EChart option={neteaseArtistsOption} height={240} />
                  </RevealPanel>

                  {/* Full-Width Playable Personal NetEase Ranking List */}
                  <RevealPanel index={4} className={cn(styles.span12, styles.topTracksSection)}>
                    <div className={styles.topTracksHead}>
                      <div className={styles.topTracksTitle}>
                        <Trophy size={16} strokeWidth={1.8} style={{ color: meta.color }} />
                        <h3>网易云个人听歌排行（{activeScope === 'week' ? '最近一周' : '所有时间'}）</h3>
                        <span>共 {neteaseRankTracks.length} 首 · 点击直接播放</span>
                      </div>
                      <Button
                        variant="primary"
                        icon={<Play size={14} strokeWidth={0} fill="currentColor" />}
                        onClick={playAllNeteaseTracks}
                      >
                        播放全部
                      </Button>
                    </div>

                    <div className={styles.topTracksGrid}>
                      {neteaseRankTracks.map((entry, idx) => {
                        const val = entry.playCount ?? entry.score ?? 1;
                        const max = Math.max(1, neteaseRankTracks[0]?.playCount ?? neteaseRankTracks[0]?.score ?? 1);
                        const playable = toTrack(entry.track);
                        return (
                          <div
                            key={`${entry.track.id}:${idx}`}
                            className={styles.trackRow}
                            onDoubleClick={() => { if (!window.getSelection()?.toString()) player.play(playable, neteaseRankTracks.map(item => toTrack(item.track))); }}
                          >
                            <span
                              className={cn(styles.trackBar, styles.trackBarNetease)}
                              style={{ width: `${Math.round((val / max) * 100)}%` }}
                              aria-hidden
                            />
                            <span className={cn(styles.trackRank, idx < 3 && styles.trackRankNetease)}>
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className={styles.trackCoverWrap}>
                              <button type="button" className={styles.trackCoverButton} onClick={() => player.play(playable, neteaseRankTracks.map(item => toTrack(item.track)))} aria-label={`播放${entry.track.title}`}>
                                <Cover src={entry.track.cover} seed={entry.track.title} size={40} radius={7} />
                                <span className={styles.trackPlayIcon} aria-hidden><Play size={13} fill="currentColor" strokeWidth={0} /></span>
                              </button>
                            </span>
                            <span className={styles.trackMeta}>
                              <strong><span className={styles.trackTitleText}>{entry.track.title}</span><TrackTitleCopy title={entry.track.title} /></strong>
                              <small>{entry.track.artist}{entry.track.album ? ` · ${entry.track.album}` : ''}</small>
                            </span>
                            <span className={styles.trackCount}>
                              {entry.playCount !== undefined
                                ? `${entry.playCount} 次`
                                : entry.score !== undefined
                                  ? `热度 ${entry.score}`
                                  : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </RevealPanel>
                </>
              ) : (
                <>
                  <RevealPanel index={2} className={cn(styles.span6, styles.panel, meta.glowClass)}>
                    <div className={styles.panelHead}>
                      <div className={styles.panelTitleGroup}>
                        <span className={styles.iconBox}><BarChart3 size={15} strokeWidth={1.8} /></span>
                        <div>
                          <h3>年度收听量级换算</h3>
                          <p>将 {report.year} 年的听歌时长换算为日常尺度</p>
                        </div>
                      </div>
                      <span className={styles.panelTag}>{report.year} 年度</span>
                    </div>
                    <EChart option={neteaseScaleOption} height={192} />
                  </RevealPanel>

                  <RevealPanel index={3} className={cn(styles.span6, styles.panel, meta.glowClass)}>
                    <div className={styles.panelHead}>
                      <div className={styles.panelTitleGroup}>
                        <span className={styles.iconBox}><Disc3 size={15} strokeWidth={1.8} /></span>
                        <div>
                          <h3>网易云年度摘要</h3>
                          <p>来自网易云音乐官方年度听歌足迹</p>
                        </div>
                      </div>
                      <span className={styles.panelTag}>共 {years.length} 个年度</span>
                    </div>
                    <div className={styles.neteaseSummary}>
                      <p>
                        在 <strong>{report.year}</strong> 年，你在网易云音乐累计播放了{' '}
                        <strong>{listenCount.toLocaleString('zh-CN')}</strong> 次歌曲，总时长达到{' '}
                        <strong>{durationDisplay.value.toFixed(durationDisplay.decimals)} {durationDisplay.unit}</strong>，
                        相当于连续不间断听歌 <strong>{equivalentDays}</strong> 天，或完整听完约{' '}
                        <strong>{equivalentAlbums}</strong> 张录音室专辑。
                      </p>
                      <span className={styles.summaryNote}>
                        若账号开启了「听歌排行隐私隐藏」，此处仅展示官方年度汇总数据。
                      </span>
                    </div>
                  </RevealPanel>
                </>
              )}
            </>
          )}

          {/* ───────── QQ Music Dedicated Sections ───────── */}
          {source === 'qq' && (
            <>
              {report.highlights && report.highlights.length > 0 && (
                <RevealPanel index={1} className={cn(styles.span12, styles.highlightsRow)}>
                  {report.highlights.map((h, i) => (
                    <div key={`${h.title}:${i}`} className={cn(styles.highlightCard, styles.glowQq)}>
                      <strong>{h.title}</strong>
                      {h.subtitle && <span>{h.subtitle}</span>}
                    </div>
                  ))}
                </RevealPanel>
              )}

              {qqTopTracks.length > 0 && (
                <RevealPanel index={2} className={cn(styles.span6, styles.panel, meta.glowClass)}>
                  <div className={styles.panelHead}>
                    <div className={styles.panelTitleGroup}>
                      <span className={styles.iconBox}><BarChart3 size={15} strokeWidth={1.8} /></span>
                      <div>
                        <h3>年度热歌播放次数</h3>
                        <p>播放量最高的 {Math.min(8, qqTopTracks.length)} 首单曲对比</p>
                      </div>
                    </div>
                    <span className={styles.panelTag}>TOP {Math.min(8, qqTopTracks.length)}</span>
                  </div>
                  <EChart option={qqTopChartOption} height={240} />
                </RevealPanel>
              )}

              <RevealPanel index={3} className={cn(qqTopTracks.length > 0 ? styles.span6 : styles.span12, styles.panel, meta.glowClass)}>
                <div className={styles.panelHead}>
                  <div className={styles.panelTitleGroup}>
                    <span className={styles.iconBox}><Clock3 size={15} strokeWidth={1.8} /></span>
                    <div>
                      <h3>年度最活跃时段</h3>
                      <p>全年最常在 QQ 音乐听歌的 24 小时坐标</p>
                    </div>
                  </div>
                  <span className={styles.panelTag}>
                    {report.activeHour !== undefined ? `高峰 ${String(report.activeHour).padStart(2, '0')}:00` : '全天分布'}
                  </span>
                </div>
                <EChart option={qqHourOption} height={184} />
                <div className={styles.qqQuickStats}>
                  <span>日均收听 <strong>{dailyMinutes} 分钟</strong></span>
                  <span>日均播放 <strong>{dailySongs} 首</strong></span>
                  <span>折合完整专辑 <strong>{equivalentAlbums} 张</strong></span>
                </div>
              </RevealPanel>

              {qqTopTracks.length > 0 && (
                <RevealPanel index={4} className={cn(styles.span12, styles.topTracksSection)}>
                  <div className={styles.topTracksHead}>
                    <div className={styles.topTracksTitle}>
                      <Trophy size={16} strokeWidth={1.8} />
                      <h3>QQ 音乐 {report.year} 年度单曲排行</h3>
                      <span>共 {qqTopTracks.length} 首 · 点击直接播放</span>
                    </div>
                    <Button
                      variant="primary"
                      icon={<Play size={14} strokeWidth={0} fill="currentColor" />}
                      onClick={playAllQqTracks}
                    >
                      播放全部年度热歌
                    </Button>
                  </div>

                  <div className={styles.topTracksGrid}>
                    {qqTopTracks.map((entry, idx) => {
                      const max = Math.max(1, qqTopTracks[0]?.listenCount ?? 1);
                      const playable = toTrack(entry.track);
                      return (
                        <div
                          key={`${entry.track.id}:${idx}`}
                          className={styles.trackRow}
                          onDoubleClick={() => { if (!window.getSelection()?.toString()) player.play(playable, qqTopTracks.map(item => toTrack(item.track))); }}
                        >
                          <span
                            className={styles.trackBar}
                            style={{ width: `${Math.round((entry.listenCount / max) * 100)}%` }}
                            aria-hidden
                          />
                          <span className={cn(styles.trackRank, idx < 3 && styles.trackRankTop)}>
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className={styles.trackCoverWrap}>
                            <button type="button" className={styles.trackCoverButton} onClick={() => player.play(playable, qqTopTracks.map(item => toTrack(item.track)))} aria-label={`播放${entry.track.title}`}>
                              <Cover src={entry.track.cover} seed={entry.track.title} size={40} radius={7} />
                              <span className={styles.trackPlayIcon} aria-hidden><Play size={13} fill="currentColor" strokeWidth={0} /></span>
                            </button>
                          </span>
                          <span className={styles.trackMeta}>
                            <strong><span className={styles.trackTitleText}>{entry.track.title}</span><TrackTitleCopy title={entry.track.title} /></strong>
                            <small>{entry.track.artist}{entry.track.album ? ` · ${entry.track.album}` : ''}</small>
                          </span>
                          <span className={styles.trackCount}>
                            {entry.listenCount} 次
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </RevealPanel>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
