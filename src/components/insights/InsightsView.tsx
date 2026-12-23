'use client';

import type { EChartsCoreOption } from 'echarts/core';
import { motion } from 'framer-motion';
import { Activity, ArrowUpRight, CalendarDays, CheckCircle2, Clock3, Compass, Disc3, Layers, Play, Radar, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { Cover } from '@/components/common/Cover';
import { Tabs } from '@/components/common/Tabs';
import { AnnualReportModal } from '@/components/library/AnnualReportModal';
import { TrackTitleCopy } from '@/components/music/TrackTitleCopy';
import { usePlayer } from '@/components/player/player-store';
import { CollapsingHeader, Page, StickyBar } from '@/components/scroll';
import { Button, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { MeRequestError, meApi, type AnnualReportSource, type InsightsRange, type ListeningInsights, type ListeningSource } from '@/lib/me-client';
import { useRecentPlays } from '@/lib/recent-plays';
import { AnimatedNumber, RevealPanel } from './AnimatedNumber';
import { EChart, useChartPalette } from './EChart';
import { PlatformAnnualSection, type PlatformFetchState } from './PlatformAnnualSection';
import styles from './InsightsView.module.css';

const VIEW_TABS = ['听歌统计', '网易云年度', 'QQ 音乐年度'] as const;
type ViewTab = (typeof VIEW_TABS)[number];

const RANGE_TABS = ['全部', '今年', '近 30 天', '近 7 天'] as const;
type RangeTabLabel = (typeof RANGE_TABS)[number];

const LABEL_TO_RANGE: Record<RangeTabLabel, InsightsRange> = {
  全部: 'all',
  今年: 'year',
  '近 30 天': '30d',
  '近 7 天': '7d',
};

const PLATFORM_COLORS: Record<ListeningSource, string> = {
  netease: '#e84343',
  qq: '#22c55e',
  kugou: '#3b82f6',
  'kugou-lite': '#06b6d4',
  local: '#a855f7',
};

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);

function formatDuration(minutes: number): { value: number; decimals: number; unit: string } {
  if (minutes < 60) return { value: minutes, decimals: 0, unit: '分钟' };
  const h = minutes / 60;
  return { value: h, decimals: h >= 10 ? 0 : 1, unit: '小时' };
}

function formatSecondsCompact(seconds?: number): string {
  const sec = seconds ?? 0;
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟`;
  const h = sec / 3600;
  return h >= 10 ? `${Math.round(h)} 小时` : `${h.toFixed(1)} 小时`;
}

function shortDate(iso: string): string {
  const p = iso.split('-');
  return p.length === 3 ? `${Number(p[1])}/${Number(p[2])}` : iso;
}

/**
 * Dedicated multi-dimensional local SQLite Listening Insights studio.
 * Uses strict 12-column alignment, Apache ECharts with smooth animations & tooltips,
 * and varied visual surfaces (borderless KPI strip, corner-glow charts, open ranked lists).
 */
export function InsightsView() {
  const player = usePlayer();
  const palette = useChartPalette();
  const recent = useRecentPlays();
  const [viewTab, setViewTab] = useState<ViewTab>('听歌统计');
  const [rangeLabel, setRangeLabel] = useState<RangeTabLabel>('全部');
  const [insights, setInsights] = useState<ListeningInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportYear, setReportYear] = useState<number | undefined>(undefined);

  // Independent official annual reports for NetEase Cloud Music and QQ Music
  const [neteaseYear, setNeteaseYear] = useState<number | undefined>(undefined);
  const [neteaseRev, setNeteaseRev] = useState(0);
  const [neteaseState, setNeteaseState] = useState<PlatformFetchState>({ loading: true, data: null });

  const [qqYear, setQqYear] = useState<number | undefined>(undefined);
  const [qqRev, setQqRev] = useState(0);
  const [qqState, setQqState] = useState<PlatformFetchState>({ loading: true, data: null });

  const range = LABEL_TO_RANGE[rangeLabel];
  const latestPlayStamp = recent?.[0]?.playedAt ?? 0;

  useEffect(() => {
    let cancelled = false;
    void meApi.insights({ range, year: reportYear }).then(data => {
      if (!cancelled) {
        setInsights(data);
        setLoading(false);
      }
    }).catch(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [range, reportYear, latestPlayStamp]);

  const fetchPlatform = useCallback((
    source: AnnualReportSource,
    year: number | undefined,
    setter: Dispatch<SetStateAction<PlatformFetchState>>,
    isCancelled: () => boolean,
  ) => {
    // Keep previous data on screen during year transitions so odometer digits roll smoothly without flashing.
    setter(prev => ({ ...prev, loading: true, error: undefined }));
    void meApi.platformAnnualReport(source, year).then(
      data => { if (!isCancelled()) setter({ loading: false, data }); },
      error => {
        if (isCancelled()) return;
        if (error instanceof MeRequestError && error.status === 401) {
          setter({ loading: false, data: null, unauthorized: true });
        } else {
          setter({ loading: false, data: null, error: error instanceof Error ? error.message : '暂时无法获取该平台年度数据' });
        }
      },
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchPlatform('netease', neteaseYear, setNeteaseState, () => cancelled);
    return () => { cancelled = true; };
  }, [neteaseYear, neteaseRev, fetchPlatform]);

  useEffect(() => {
    let cancelled = false;
    fetchPlatform('qq', qqYear, setQqState, () => cancelled);
    return () => { cancelled = true; };
  }, [qqYear, qqRev, fetchPlatform]);

  const refreshNetease = useCallback(() => setNeteaseRev(v => v + 1), []);
  const refreshQq = useCallback(() => setQqRev(v => v + 1), []);

  const summary = insights?.summary;

  const baseTooltip = useMemo(() => ({
    backgroundColor: palette.tooltipBg,
    borderColor: palette.tooltipBorder,
    borderWidth: 1,
    padding: [8, 12],
    textStyle: { color: palette.textStrong, fontSize: 12 },
    extraCssText: 'border-radius: 10px; backdrop-filter: blur(14px); box-shadow: 0 8px 24px rgba(0,0,0,0.14);',
  }), [palette]);

  // 1. Full-width 12-Col Dual-Axis Combo Chart: Daily Plays (Bars) + Listening Minutes (Smooth Area Line)
  const trendOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const dates = summary.dailyTrend.map(d => shortDate(d.date));
    const counts = summary.dailyTrend.map(d => d.count);
    const mins = summary.dailyTrend.map(d => d.minutes);
    return {
      animationDuration: 650,
      animationEasing: 'cubicOut',
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `rgba(${palette.accentRgb}, 0.06)` } },
      },
      legend: {
        right: 0,
        top: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: palette.textMuted, fontSize: 11.5 },
      },
      grid: { left: 34, right: 38, top: 32, bottom: 24 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: palette.splitLine } },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 11, margin: 10 },
      },
      yAxis: [
        {
          type: 'value',
          name: '次',
          nameTextStyle: { color: palette.textMuted, fontSize: 11, padding: [0, 16, 0, 0] },
          minInterval: 1,
          splitLine: { lineStyle: { color: palette.splitLine, type: 'dashed' } },
          axisLabel: { color: palette.textMuted, fontSize: 11 },
        },
        {
          type: 'value',
          name: '分钟',
          nameTextStyle: { color: palette.textMuted, fontSize: 11, padding: [0, 0, 0, 18] },
          minInterval: 1,
          splitLine: { show: false },
          axisLabel: { color: palette.textMuted, fontSize: 11 },
        },
      ],
      series: [
        {
          name: '播放次数',
          type: 'bar',
          barMaxWidth: 14,
          data: counts,
          itemStyle: {
            borderRadius: [5, 5, 1, 1],
            color: `rgba(${palette.accentRgb}, 0.24)`,
          },
          emphasis: {
            itemStyle: { color: `rgba(${palette.accentRgb}, 0.48)` },
          },
        },
        {
          name: '聆听时长(分)',
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.42,
          symbol: 'circle',
          symbolSize: 6,
          showSymbol: summary.dailyTrend.length <= 10,
          data: mins,
          lineStyle: { width: 2.4, color: palette.accent },
          itemStyle: { color: palette.accent, borderColor: palette.cardBg, borderWidth: 1.5 },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `rgba(${palette.accentRgb}, 0.28)` },
                { offset: 1, color: `rgba(${palette.accentRgb}, 0.01)` },
              ],
            },
          },
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 2. 24-Hour Distribution Gradient Bar Chart with Peak MarkPoint
  const hourlyOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const maxVal = Math.max(0, ...summary.hourly);
    return {
      animationDuration: 650,
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `rgba(${palette.accentRgb}, 0.08)` } },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? (params[0] as { name: string; value: number }) : null;
          return first ? `<strong>${first.name}</strong><br/>播放 ${first.value} 次` : '';
        },
      },
      grid: { left: 28, right: 12, top: 28, bottom: 22 },
      xAxis: {
        type: 'category',
        data: HOURS,
        axisLine: { lineStyle: { color: palette.splitLine } },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 10.5, interval: 5 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: palette.splitLine, type: 'dashed' } },
        axisLabel: { color: palette.textMuted, fontSize: 10.5 },
      },
      series: [
        {
          type: 'bar',
          data: summary.hourly.map((v, hour) => ({
            value: v,
            itemStyle: {
              borderRadius: [4, 4, 1, 1],
              color: hour === summary.peakHour && v > 0
                ? palette.accent
                : `rgba(${palette.accentRgb}, ${v > 0 ? 0.34 : 0.08})`,
            },
          })),
          emphasis: { itemStyle: { color: palette.accent } },
          markPoint: maxVal > 0 ? {
            symbolSize: 34,
            label: { fontSize: 10, color: '#fff' },
            itemStyle: { color: palette.accent },
            data: [{ type: 'max', name: '高峰' }],
          } : undefined,
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 3. Cross-Platform Donut Chart
  const platformOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const top = summary.platforms[0];
    return {
      animationDuration: 700,
      tooltip: {
        ...baseTooltip,
        trigger: 'item',
        formatter: '{b}<br/>播放 {c} 次（{d}%）',
      },
      legend: {
        orient: 'vertical',
        right: 8,
        top: 'middle',
        itemWidth: 9,
        itemHeight: 9,
        icon: 'circle',
        itemGap: 12,
        textStyle: { color: palette.textBody, fontSize: 12.5 },
      },
      series: [
        {
          name: '音源分布',
          type: 'pie',
          radius: ['54%', '78%'],
          center: ['33%', '50%'],
          padAngle: 3,
          itemStyle: { borderRadius: 6 },
          label: {
            show: Boolean(top),
            position: 'center',
            formatter: top ? `{pct|${Math.round(top.share * 100)}%}\n{name|${top.label.replace('音乐', '')}}` : '',
            rich: {
              pct: { fontSize: 22, fontWeight: 700, color: palette.textStrong, lineHeight: 28 },
              name: { fontSize: 11.5, color: palette.textMuted, lineHeight: 18 },
            },
          },
          emphasis: {
            scale: true,
            scaleSize: 5,
          },
          data: summary.platforms.map(p => ({
            name: p.label,
            value: p.count,
            itemStyle: { color: PLATFORM_COLORS[p.source] },
          })),
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 4. Full-Width 26-Week Calendar Heatmap (ECharts HeatmapChart)
  const heatmapOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const weeksCount = Math.ceil(summary.heatmap.length / 7);
    const weekLabels: string[] = [];
    let lastMonth = -1;
    const data: Array<{ value: [number, number, number]; date: string }> = [];
    let maxVal = 1;

    for (let wi = 0; wi < weeksCount; wi += 1) {
      const firstDay = summary.heatmap[wi * 7];
      const m = firstDay ? Number(firstDay.date.split('-')[1]) : -1;
      if (m !== lastMonth && m > 0) {
        lastMonth = m;
        weekLabels.push(`${m}月`);
      } else {
        weekLabels.push('');
      }
      for (let di = 0; di < 7; di += 1) {
        const cell = summary.heatmap[wi * 7 + di];
        if (!cell) continue;
        if (cell.count > maxVal) maxVal = cell.count;
        // Invert Y so Monday is at top (row 6) and Sunday at bottom (row 0)
        data.push({ value: [wi, 6 - di, cell.count], date: cell.date });
      }
    }

    return {
      animationDuration: 550,
      tooltip: {
        ...baseTooltip,
        position: 'top',
        formatter: (params: unknown) => {
          const item = params as { data?: { date: string; value: [number, number, number] } };
          if (!item?.data) return '';
          const cnt = item.data.value[2];
          return `<strong>${item.data.date}</strong><br/>${cnt > 0 ? `播放 ${cnt} 次` : '暂无听歌记录'}`;
        },
      },
      grid: { left: 34, right: 16, top: 24, bottom: 8 },
      xAxis: {
        type: 'category',
        position: 'top',
        data: weekLabels,
        splitArea: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 11, interval: 0 },
      },
      yAxis: {
        type: 'category',
        data: ['日', '六', '五', '四', '三', '二', '一'],
        splitArea: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 10.5 },
      },
      visualMap: {
        show: false,
        min: 0,
        max: maxVal,
        pieces: [
          { value: 0, color: palette.dark ? 'rgba(255,255,255,0.06)' : 'rgba(20,20,30,0.055)' },
          { min: 1, max: Math.max(1, Math.ceil(maxVal * 0.25)), color: `rgba(${palette.accentRgb}, 0.28)` },
          { min: Math.max(2, Math.ceil(maxVal * 0.25) + 1), max: Math.max(2, Math.ceil(maxVal * 0.55)), color: `rgba(${palette.accentRgb}, 0.52)` },
          { min: Math.max(3, Math.ceil(maxVal * 0.55) + 1), max: Math.max(3, Math.ceil(maxVal * 0.8)), color: `rgba(${palette.accentRgb}, 0.76)` },
          { min: Math.max(4, Math.ceil(maxVal * 0.8) + 1), color: palette.accent },
        ],
      },
      series: [
        {
          type: 'heatmap',
          data,
          itemStyle: {
            borderRadius: 3.5,
            borderColor: palette.cardBg,
            borderWidth: 3.5,
          },
          emphasis: {
            itemStyle: {
              borderColor: palette.textStrong,
              borderWidth: 1.5,
            },
          },
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 5. 7-Axis Weekday Radar Chart
  const radarOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const maxVal = Math.max(2, ...summary.weekday);
    return {
      animationDuration: 700,
      tooltip: { ...baseTooltip, trigger: 'item' },
      radar: {
        radius: '68%',
        center: ['50%', '52%'],
        indicator: WEEKDAY_LABELS.map(name => ({ name, max: maxVal })),
        axisName: { color: palette.textMuted, fontSize: 11.5 },
        splitNumber: 3,
        splitLine: { lineStyle: { color: palette.splitLine } },
        splitArea: { show: false },
        axisLine: { lineStyle: { color: palette.splitLine } },
      },
      series: [
        {
          name: '周内播放分布',
          type: 'radar',
          symbol: 'circle',
          symbolSize: 6,
          lineStyle: { width: 2.2, color: palette.accent },
          itemStyle: { color: palette.accent },
          areaStyle: { color: `rgba(${palette.accentRgb}, 0.22)` },
          data: [{ value: summary.weekday, name: '播放次数' }],
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 6. 7 × 24 Punch-Card Bubble Scatter Chart (Weekday × Hour Listening Density)
  const punchCardOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const maxVal = Math.max(1, ...summary.punchCard.map(p => p[2]));
    return {
      animationDuration: 700,
      tooltip: {
        ...baseTooltip,
        formatter: (params: unknown) => {
          const item = params as { value?: [number, number, number] };
          if (!item?.value) return '';
          const [hour, wd, cnt] = item.value;
          return `<strong>${WEEKDAY_LABELS[wd]} ${String(hour).padStart(2, '0')}:00</strong><br/>播放 ${cnt} 次`;
        },
      },
      grid: { left: 36, right: 16, top: 14, bottom: 24 },
      xAxis: {
        type: 'category',
        data: HOURS.map(h => h.slice(0, 2)),
        boundaryGap: false,
        splitLine: { show: true, lineStyle: { color: palette.splitLine, type: 'dashed' } },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 10.5, interval: 5 },
      },
      yAxis: {
        type: 'category',
        data: WEEKDAY_LABELS,
        inverse: true,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: true, lineStyle: { color: palette.splitLine } },
        axisLabel: { color: palette.textMuted, fontSize: 11 },
      },
      series: [
        {
          type: 'scatter',
          data: summary.punchCard,
          symbolSize: (val: number[]) => {
            const count = val[2] ?? 0;
            return Math.max(6, Math.min(20, 6 + (count / maxVal) * 14));
          },
          itemStyle: {
            color: (params: unknown) => {
              const p = params as { value?: [number, number, number] };
              const ratio = (p.value?.[2] ?? 1) / maxVal;
              return `rgba(${palette.accentRgb}, ${(0.3 + ratio * 0.7).toFixed(2)})`;
            },
          },
          emphasis: {
            scale: 1.3,
          },
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 7. 12-Month Seasonal Rhythm Bar Chart
  const monthlyOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const maxVal = Math.max(0, ...summary.monthly.map(m => m.count));
    return {
      animationDuration: 650,
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `rgba(${palette.accentRgb}, 0.07)` } },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? (params[0] as { dataIndex: number }) : null;
          if (!first) return '';
          const m = summary.monthly[first.dataIndex];
          return m ? `<strong>${m.month} 月</strong><br/>播放 ${m.count} 次 · 约 ${m.minutes} 分钟` : '';
        },
      },
      grid: { left: 28, right: 12, top: 20, bottom: 22 },
      xAxis: {
        type: 'category',
        data: summary.monthly.map(m => `${m.month}月`),
        axisLine: { lineStyle: { color: palette.splitLine } },
        axisTick: { show: false },
        axisLabel: { color: palette.textMuted, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: palette.splitLine, type: 'dashed' } },
        axisLabel: { color: palette.textMuted, fontSize: 10.5 },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 20,
          data: summary.monthly.map(m => ({
            value: m.count,
            itemStyle: {
              borderRadius: [6, 6, 1, 1],
              color: m.count === maxVal && maxVal > 0
                ? palette.accent
                : `rgba(${palette.accentRgb}, ${m.count > 0 ? 0.36 : 0.08})`,
            },
          })),
          emphasis: { itemStyle: { color: palette.accent } },
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  // 8. Track Length Preference Horizontal Bar Chart
  const durationOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    return {
      animationDuration: 650,
      tooltip: {
        ...baseTooltip,
        trigger: 'axis',
        axisPointer: { type: 'none' },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? (params[0] as { dataIndex: number }) : null;
          if (!first) return '';
          const b = summary.durationBuckets[first.dataIndex];
          return b ? `<strong>${b.label}</strong><br/>${b.count} 次（${Math.round(b.share * 100)}%）` : '';
        },
      },
      grid: { left: 66, right: 44, top: 6, bottom: 6 },
      xAxis: { type: 'value', show: false, max: 100 },
      yAxis: {
        type: 'category',
        inverse: true,
        data: summary.durationBuckets.map(b => b.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.textBody, fontSize: 12 },
      },
      series: [
        {
          type: 'bar',
          barWidth: 10,
          showBackground: true,
          backgroundStyle: { color: palette.splitLine, borderRadius: 99 },
          data: summary.durationBuckets.map(b => Math.round(b.share * 100)),
          itemStyle: {
            borderRadius: 99,
            color: palette.accent,
          },
          label: {
            show: true,
            position: 'right',
            formatter: '{c}%',
            color: palette.textMuted,
            fontSize: 11.5,
          },
        },
      ],
    };
  }, [summary, palette, baseTooltip]);

  const durationDisplay = summary ? formatDuration(summary.totalMinutes) : { value: 0, decimals: 0, unit: '分钟' };
  const dailyAvg = summary && summary.activeDays > 0 ? (summary.totalPlays / summary.activeDays).toFixed(1) : '0';
  const discoveryPct = summary ? Math.round(summary.discoveryRate * 100) : 0;
  const avgReplays = summary && summary.uniqueTracks > 0 ? (summary.totalPlays / summary.uniqueTracks).toFixed(1) : '1.0';
  const weekendPct = summary ? Math.round(summary.weekendShare * 100) : 0;

  return (
    <Page gap="md">
      <CollapsingHeader
        title="听歌印记"
        subtitle="记录你的跨平台听歌轨迹，汇聚网易云、QQ 音乐、酷狗与本地曲库"
        actions={insights && insights.isYearEndSeason && insights.report.totalPlays > 0 ? (
          <Button variant="primary" icon={<Disc3 size={15} strokeWidth={1.6} />} onClick={() => setReportOpen(true)}>
            {insights.report.year} 年度报告
          </Button>
        ) : undefined}
      />

      <StickyBar compactTitle="听歌印记">
        <div className={styles.stickyRow}>
          <Tabs items={VIEW_TABS} value={viewTab} onChange={setViewTab} label="听歌印记视角" size="sm" />
          {viewTab === '听歌统计' ? (
            <div className={styles.rangeSwitch} role="tablist" aria-label="统计时间范围">
              {RANGE_TABS.map(label => {
                const active = label === rangeLabel;
                return (
                  <button
                    key={label}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={cn(styles.rangePill, active && styles.rangePillActive)}
                    onClick={() => setRangeLabel(label)}
                  >
                    {active && (
                      <motion.span
                        layoutId="insights-range-active"
                        className={styles.rangePillBg}
                        transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                        aria-hidden
                      />
                    )}
                    <span className={styles.rangePillText}>{label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <span className={styles.stickyMeta}>
              <Clock3 size={13} strokeWidth={1.7} />
              <span>{viewTab === '网易云年度' ? '同步自已登录的网易云音乐账号' : '同步自已登录的 QQ 音乐账号'}</span>
            </span>
          )}
        </div>
      </StickyBar>

      {viewTab === '网易云年度' ? (
        <PlatformAnnualSection
          key="netease-annual"
          source="netease"
          state={neteaseState}
          selectedYear={neteaseYear}
          onSelectYear={setNeteaseYear}
          onRefresh={refreshNetease}
        />
      ) : viewTab === 'QQ 音乐年度' ? (
        <PlatformAnnualSection
          key="qq-annual"
          source="qq"
          state={qqState}
          selectedYear={qqYear}
          onSelectYear={setQqYear}
          onRefresh={refreshQq}
        />
      ) : loading ? (
        <div className={styles.emptyState}><Spinner size={22} /><span>正在整理你的听歌印记…</span></div>
      ) : !summary || summary.totalPlays === 0 ? (
        <div className={styles.emptyState}>
          <Activity size={34} strokeWidth={1.2} />
          <strong>当前时间范围内暂无听歌记录</strong>
          <span>去放几首歌，或切换顶部标签查看网易云与 QQ 音乐的官方年度足迹。</span>
        </div>
      ) : (
        <div className={styles.grid12}>
          {/* Seasonal banner only during Dec 25 – Jan 10 */}
          {insights.isYearEndSeason && insights.report.totalPlays > 0 && (
            <button type="button" className={cn(styles.span12, styles.seasonBanner)} onClick={() => setReportOpen(true)}>
              <div className={styles.seasonArt} aria-hidden>
                <span className={styles.seasonDisc} />
                <Cover src={insights.report.topTrack?.cover} seed={insights.report.topTrack?.title ?? String(insights.report.year)} size={50} radius={8} className={styles.seasonCover} />
              </div>
              <div className={styles.seasonBody}>
                <span className={styles.seasonEyebrow}><Disc3 size={12} strokeWidth={1.8} /> {insights.report.year} 年度听歌报告</span>
                <strong>{insights.report.persona.title} · 今年累计聆听 {formatSecondsCompact(insights.report.totalMinutes * 60)}</strong>
              </div>
              <span className={styles.seasonCta}>查看报告 <ArrowUpRight size={14} strokeWidth={1.8} /></span>
            </button>
          )}

          {/* ───────── Section 1: Borderless Typographic Hero KPI Band (12 cols) ───────── */}
          <RevealPanel index={0} className={cn(styles.span12, styles.kpiBand)}>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>累计聆听时长</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={durationDisplay.value} decimals={durationDisplay.decimals} />
                <small>{durationDisplay.unit}</small>
              </strong>
              <span className={styles.kpiSub}>日均 {dailyAvg} 首</span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>总播放次数</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={summary.totalPlays} />
                <small>次</small>
              </strong>
              <span className={styles.kpiSub}>曲均循环 {avgReplays} 次</span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>听过曲目</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={summary.uniqueTracks} />
                <small>首</small>
              </strong>
              <span className={styles.kpiSub}>探索度 {discoveryPct}%</span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>听过歌手</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={summary.uniqueArtists} />
                <small>位</small>
              </strong>
              <span className={styles.kpiSub}>涵盖 {summary.uniqueAlbums} 张专辑</span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>活跃天数</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={summary.activeDays} />
                <small>天</small>
              </strong>
              <span className={styles.kpiSub}>
                {summary.longestStreak > 1 ? (
                  <span className={styles.streakInline}><CheckCircle2 size={11} strokeWidth={2} /> 最长连听 {summary.longestStreak} 天</span>
                ) : '持续记录中'}
              </span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>跨平台音源</span>
              <strong className={styles.kpiValue}>
                <AnimatedNumber value={summary.platforms.length} />
                <small>个</small>
              </strong>
              <span className={styles.kpiSub}>主力：{summary.platforms[0]?.label ?? '—'}</span>
            </div>
          </RevealPanel>

          {/* ───────── Section 2: Full-Width 12-Col Combo Trend Chart ───────── */}
          <RevealPanel index={1} className={cn(styles.span12, styles.panel, styles.glowRainbow)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><TrendingUp size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>每日听歌趋势</h3>
                  <p>播放次数与聆听时长双轴变化</p>
                </div>
              </div>
              <span className={styles.panelTag}>{rangeLabel === '近 7 天' ? '近 7 天逐日' : '近 30 天逐日'}</span>
            </div>
            <EChart option={trendOption} height={224} />
          </RevealPanel>

          {/* ───────── Section 3: Strictly Aligned 6 + 6 Row ───────── */}
          <RevealPanel index={2} className={cn(styles.span6, styles.panel, styles.glowViolet)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><Clock3 size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>24 小时时段节律</h3>
                  <p>全天各时段播放热度分布</p>
                </div>
              </div>
              <span className={styles.panelTag}>{summary.chronotype}</span>
            </div>
            <EChart option={hourlyOption} height={192} />
            <div className={styles.periodStrip}>
              {summary.dayPeriods.map(p => (
                <div key={p.id} className={styles.periodCell}>
                  <span>{p.label} <small>{p.range}</small></span>
                  <strong>{Math.round(p.share * 100)}%</strong>
                </div>
              ))}
            </div>
          </RevealPanel>

          <RevealPanel index={3} className={cn(styles.span6, styles.panel, styles.glowPeach)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><Layers size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>跨平台音源分布</h3>
                  <p>各音乐平台与本地文件播放占比</p>
                </div>
              </div>
              <span className={styles.panelTag}>{summary.platforms.length} 个音源</span>
            </div>
            <EChart option={platformOption} height={240} />
          </RevealPanel>

          {/* ───────── Section 4: Full-Width 12-Col 26-Week Calendar Heatmap ───────── */}
          <RevealPanel index={4} className={cn(styles.span12, styles.panel, styles.glowMint)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><CalendarDays size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>近半年活跃日历热力图</h3>
                  <p>近 26 周每日听歌密度记录</p>
                </div>
              </div>
              <div className={styles.heatLegend} aria-hidden>
                <span>少</span>
                {[0, 1, 2, 3, 4].map(lvl => <i key={lvl} data-level={lvl} />)}
                <span>多</span>
              </div>
            </div>
            <EChart option={heatmapOption} height={172} />
          </RevealPanel>

          {/* ───────── Section 5: Strictly Aligned 6 + 6 Row (Radar + Punch-Card) ───────── */}
          <RevealPanel index={5} className={cn(styles.span6, styles.panel, styles.glowSky)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><Radar size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>周内听歌偏好</h3>
                  <p>周一至周日播放频率分布</p>
                </div>
              </div>
              <span className={styles.panelTag}>工作日 {100 - weekendPct}% · 周末 {weekendPct}%</span>
            </div>
            <EChart option={radarOption} height={232} />
          </RevealPanel>

          <RevealPanel index={6} className={cn(styles.span6, styles.panel, styles.glowViolet)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><Activity size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>星期 × 时段听歌气泡图</h3>
                  <p>气泡大小映射每周不同时段的听歌密集度</p>
                </div>
              </div>
              <span className={styles.panelTag}>二维节律</span>
            </div>
            <EChart option={punchCardOption} height={232} />
          </RevealPanel>

          {/* ───────── Section 6: Strictly Aligned 6 + 6 Row (12-Month + Taste/Duration) ───────── */}
          <RevealPanel index={7} className={cn(styles.span6, styles.panel, styles.glowMint)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><CalendarDays size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>全年 12 月听歌分布</h3>
                  <p>各月份累计播放次数与时长波动</p>
                </div>
              </div>
              <span className={styles.panelTag}>月度节律</span>
            </div>
            <EChart option={monthlyOption} height={212} />
          </RevealPanel>

          <RevealPanel index={8} className={cn(styles.span6, styles.panel, styles.glowAmber)}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitleGroup}>
                <span className={styles.iconBox}><Compass size={15} strokeWidth={1.8} /></span>
                <div>
                  <h3>探索倾向与曲长偏好</h3>
                  <p>听歌口味的重复循环与时长分布</p>
                </div>
              </div>
              <span className={styles.panelTag}>探索度 {discoveryPct}%</span>
            </div>

            <div className={styles.spectrumBox}>
              <div className={styles.spectrumLabels}>
                <span>偏爱单曲循环</span>
                <strong>平均每首播放 {avgReplays} 次</strong>
                <span>偏爱探索新歌</span>
              </div>
              <div className={styles.spectrumTrack}>
                <span className={styles.spectrumFill} style={{ width: `${Math.max(6, discoveryPct)}%` }} />
                <span className={styles.spectrumThumb} style={{ left: `${Math.min(96, Math.max(4, discoveryPct))}%` }} />
              </div>
            </div>

            <EChart option={durationOption} height={138} />
          </RevealPanel>

          {/* ───────── Section 7: Open Editorial 4 + 4 + 4 Ranked Lists (No Heavy Card Boxes) ───────── */}
          <section className={cn(styles.span4, styles.openRankCol)} aria-label="最常听单曲">
            <div className={styles.openRankHead}>
              <h3>单曲循环 TOP {summary.topTracks.length}</h3>
              <span>点击直接播放</span>
            </div>
            <div className={styles.openList}>
              {summary.topTracks.map((item, idx) => {
                const max = Math.max(1, summary.topTracks[0]?.count ?? 1);
                return (
                  <div
                    key={item.trackId}
                    className={cn(styles.openRow, styles.openRowClickable)}
                  >
                    <span className={styles.openBar} style={{ width: `${Math.round((item.count / max) * 100)}%` }} aria-hidden />
                    <span className={cn(styles.openNum, idx < 3 && styles.openNumTop)}>{String(idx + 1).padStart(2, '0')}</span>
                    <span className={styles.openCoverWrap}>
                      {item.track ? (
                        <button type="button" className={styles.openCoverButton} onClick={() => player.play(item.track!)} aria-label={`播放${item.title}`}>
                          <Cover src={item.cover} seed={item.title} size={34} radius={6} />
                          <span className={styles.openPlay}><Play size={11} fill="currentColor" strokeWidth={0} /></span>
                        </button>
                      ) : <Cover src={item.cover} seed={item.title} size={34} radius={6} />}
                    </span>
                    <span className={styles.openMeta}>
                      <strong><span className={styles.openTitleText}>{item.title}</span><TrackTitleCopy title={item.title} /></strong>
                      <small>{item.artist}</small>
                    </span>
                    <span className={styles.openVal}>{item.count} 次</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className={cn(styles.span4, styles.openRankCol)} aria-label="最常听歌手">
            <div className={styles.openRankHead}>
              <h3>最常听歌手 TOP {summary.topArtists.length}</h3>
              <span>累计播放</span>
            </div>
            <div className={styles.openList}>
              {summary.topArtists.map((artist, idx) => {
                const max = Math.max(1, summary.topArtists[0]?.count ?? 1);
                return (
                  <div key={artist.name} className={styles.openRow}>
                    <span className={styles.openBar} style={{ width: `${Math.round((artist.count / max) * 100)}%` }} aria-hidden />
                    <span className={cn(styles.openNum, idx < 3 && styles.openNumTop)}>{String(idx + 1).padStart(2, '0')}</span>
                    <Cover src={artist.cover} seed={artist.name} size={34} radius={999} className={styles.openCover} />
                    <span className={styles.openMeta}>
                      <strong>{artist.name}</strong>
                      <small>听过 {artist.songCount} 首作品</small>
                    </span>
                    <span className={styles.openVal}>{artist.count} 次</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className={cn(styles.span4, styles.openRankCol)} aria-label="最常听专辑">
            <div className={styles.openRankHead}>
              <h3>最常听专辑 TOP {summary.topAlbums.length}</h3>
              <span>累计播放</span>
            </div>
            <div className={styles.openList}>
              {summary.topAlbums.length > 0 ? summary.topAlbums.map((album, idx) => {
                const max = Math.max(1, summary.topAlbums[0]?.count ?? 1);
                return (
                  <div key={`${album.name}:${album.artist}`} className={styles.openRow}>
                    <span className={styles.openBar} style={{ width: `${Math.round((album.count / max) * 100)}%` }} aria-hidden />
                    <span className={cn(styles.openNum, idx < 3 && styles.openNumTop)}>{String(idx + 1).padStart(2, '0')}</span>
                    <Cover src={album.cover} seed={album.name} size={34} radius={6} className={styles.openCover} />
                    <span className={styles.openMeta}>
                      <strong>{album.name}</strong>
                      <small>{album.artist}</small>
                    </span>
                    <span className={styles.openVal}>{album.count} 次</span>
                  </div>
                );
              }) : <p className={styles.openEmpty}>暂无专辑播放数据</p>}
            </div>
          </section>
        </div>
      )}

      <AnnualReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        report={insights?.report ?? null}
        years={insights?.years ?? []}
        onSelectYear={setReportYear}
      />
    </Page>
  );
}
