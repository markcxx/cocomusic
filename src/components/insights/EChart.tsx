'use client';

import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart, PieChart, RadarChart, ScatterChart } from 'echarts/charts';
import { GridComponent, LegendComponent, MarkPointComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import { useEffect, useRef, useState } from 'react';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  RadarChart,
  HeatmapChart,
  ScatterChart,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  VisualMapComponent,
  MarkPointComponent,
  CanvasRenderer,
]);

export interface ChartPalette {
  dark: boolean;
  accent: string;
  accentRgb: string;
  textStrong: string;
  textBody: string;
  textMuted: string;
  splitLine: string;
  cardBg: string;
  tooltipBg: string;
  tooltipBorder: string;
}

function readPalette(): ChartPalette {
  if (typeof window === 'undefined') {
    return {
      dark: false,
      accent: '#7c5cff',
      accentRgb: '124, 92, 255',
      textStrong: '#1c1c22',
      textBody: '#484856',
      textMuted: '#8a8a98',
      splitLine: 'rgba(20, 20, 30, 0.08)',
      cardBg: '#ffffff',
      tooltipBg: 'rgba(255, 255, 255, 0.94)',
      tooltipBorder: 'rgba(20, 20, 30, 0.1)',
    };
  }
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const dark = root.dataset.theme === 'dark';
  const accent = cs.getPropertyValue('--accent').trim() || '#7c5cff';
  const accentRgb = cs.getPropertyValue('--accent-rgb').trim() || '124, 92, 255';
  const inkRgb = cs.getPropertyValue('--ink-rgb').trim() || (dark ? '255, 255, 255' : '24, 24, 34');
  return {
    dark,
    accent,
    accentRgb,
    textStrong: cs.getPropertyValue('--text-strong').trim() || (dark ? '#f5f5f7' : '#1c1c22'),
    textBody: cs.getPropertyValue('--text-body').trim() || (dark ? '#d1d1dc' : '#484856'),
    textMuted: cs.getPropertyValue('--text-muted').trim() || (dark ? '#8c8c9c' : '#7b7b8a'),
    splitLine: `rgba(${inkRgb}, ${dark ? '0.09' : '0.07'})`,
    cardBg: cs.getPropertyValue('--card').trim() || (dark ? '#1c1c24' : '#ffffff'),
    tooltipBg: dark ? 'rgba(24, 24, 32, 0.94)' : 'rgba(255, 255, 255, 0.96)',
    tooltipBorder: `rgba(${inkRgb}, ${dark ? '0.14' : '0.1'})`,
  };
}

/** Subscribes to CoCo Music's live theme & accent CSS variables for ECharts options. */
export function useChartPalette(): ChartPalette {
  const [palette, setPalette] = useState<ChartPalette>(readPalette);
  useEffect(() => {
    const sync = () => setPalette(readPalette());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    return () => observer.disconnect();
  }, []);
  return palette;
}

/**
 * Responsive Apache ECharts canvas wrapper with automatic ResizeObserver
 * and smooth option transitions.
 */
export function EChart({ option, height = 240, className, onClick }: {
  option: EChartsCoreOption;
  height?: number;
  className?: string;
  onClick?: (params: { name?: string; dataIndex?: number }) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const onClickRef = useRef(onClick);

  useEffect(() => {
    onClickRef.current = onClick;
  }, [onClick]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = echarts.init(host, undefined, { renderer: 'canvas' });
    instanceRef.current = chart;

    chart.on('click', params => {
      onClickRef.current?.({
        name: typeof params.name === 'string' ? params.name : undefined,
        dataIndex: typeof params.dataIndex === 'number' ? params.dataIndex : undefined,
      });
    });

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    instanceRef.current?.setOption(option, { notMerge: true, lazyUpdate: false });
  }, [option]);

  return <div ref={hostRef} className={className} style={{ width: '100%', height }} />;
}
