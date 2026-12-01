import type { AnnualReport } from '@/lib/me-client';

export type PosterTheme = 'vinyl' | 'paper' | 'aura';

const PALETTES: Record<PosterTheme, {
  bgTop: string;
  bgBottom: string;
  orbA: string;
  orbB: string;
  ink: string;
  muted: string;
  accent: string;
  cardBg: string;
  cardBorder: string;
  barBg: string;
}> = {
  vinyl: {
    bgTop: '#141319',
    bgBottom: '#0b0a0e',
    orbA: 'rgba(245, 158, 11, 0.22)',
    orbB: 'rgba(225, 29, 72, 0.14)',
    ink: '#f8f6f2',
    muted: 'rgba(248, 246, 242, 0.62)',
    accent: '#f5b864',
    cardBg: 'rgba(255, 255, 255, 0.055)',
    cardBorder: 'rgba(255, 255, 255, 0.12)',
    barBg: 'rgba(255, 255, 255, 0.12)',
  },
  paper: {
    bgTop: '#f6f1e7',
    bgBottom: '#eae1d2',
    orbA: 'rgba(217, 70, 56, 0.14)',
    orbB: 'rgba(180, 120, 60, 0.12)',
    ink: '#1d1a16',
    muted: 'rgba(29, 26, 22, 0.58)',
    accent: '#c84231',
    cardBg: 'rgba(29, 26, 22, 0.045)',
    cardBorder: 'rgba(29, 26, 22, 0.12)',
    barBg: 'rgba(29, 26, 22, 0.11)',
  },
  aura: {
    bgTop: '#241b3f',
    bgBottom: '#11162a',
    orbA: 'rgba(139, 92, 246, 0.34)',
    orbB: 'rgba(56, 189, 248, 0.22)',
    ink: '#f7f8fc',
    muted: 'rgba(247, 248, 252, 0.64)',
    accent: '#a78bfa',
    cardBg: 'rgba(255, 255, 255, 0.07)',
    cardBorder: 'rgba(255, 255, 255, 0.14)',
    barBg: 'rgba(255, 255, 255, 0.14)',
  },
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function loadCoverImage(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function formatHours(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`;
  const h = minutes / 60;
  return h >= 10 ? `${Math.round(h)} 小时` : `${h.toFixed(1)} 小时`;
}

/**
 * Renders a 1080×1920 high-DPI annual listening poster to a downloadable PNG.
 */
export async function exportAnnualPosterPng(report: AnnualReport, theme: PosterTheme): Promise<void> {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  const p = PALETTES[theme];
  const sans = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif';

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, p.bgTop);
  bg.addColorStop(1, p.bgBottom);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Soft editorial aura orbs
  const orb1 = ctx.createRadialGradient(W * 0.85, H * 0.12, 40, W * 0.85, H * 0.12, 620);
  orb1.addColorStop(0, p.orbA);
  orb1.addColorStop(1, 'transparent');
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, W, H);

  const orb2 = ctx.createRadialGradient(W * 0.15, H * 0.78, 40, W * 0.15, H * 0.78, 560);
  orb2.addColorStop(0, p.orbB);
  orb2.addColorStop(1, 'transparent');
  ctx.fillStyle = orb2;
  ctx.fillRect(0, 0, W, H);

  // Outer editorial hairline frame
  ctx.strokeStyle = p.cardBorder;
  ctx.lineWidth = 2;
  roundRect(ctx, 48, 48, W - 96, H - 96, 36);
  ctx.stroke();

  // Header eyebrow
  ctx.fillStyle = p.muted;
  ctx.font = `600 26px ${sans}`;
  ctx.fillText(`COCO MUSIC · ${report.year} 年度听歌印记`, 96, 128);

  // Giant watermark year
  ctx.fillStyle = p.accent;
  ctx.font = `800 132px ${sans}`;
  ctx.fillText(String(report.year), 92, 268);

  // Persona badge & subtitle
  ctx.fillStyle = p.ink;
  ctx.font = `700 56px ${sans}`;
  ctx.fillText(truncateText(ctx, report.persona.title, W - 192), 96, 354);

  ctx.fillStyle = p.muted;
  ctx.font = `400 28px ${sans}`;
  ctx.fillText(truncateText(ctx, report.persona.subtitle, W - 192), 96, 406);

  // Cover + vinyl hero card
  const heroY = 468;
  const heroH = 440;
  roundRect(ctx, 96, heroY, W - 192, heroH, 32);
  ctx.fillStyle = p.cardBg;
  ctx.fill();
  ctx.strokeStyle = p.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Subtle vinyl disc behind cover
  const coverSize = 310;
  const coverX = 148;
  const coverY = heroY + (heroH - coverSize) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(coverX + coverSize - 10, coverY + coverSize / 2, coverSize * 0.46, 0, Math.PI * 2);
  ctx.fillStyle = '#121216';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Album cover
  const img = await loadCoverImage(report.topTrack?.cover);
  ctx.save();
  roundRect(ctx, coverX, coverY, coverSize, coverSize, 22);
  ctx.clip();
  if (img) {
    ctx.drawImage(img, coverX, coverY, coverSize, coverSize);
  } else {
    const fallback = ctx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
    fallback.addColorStop(0, p.accent);
    fallback.addColorStop(1, p.bgTop);
    ctx.fillStyle = fallback;
    ctx.fillRect(coverX, coverY, coverSize, coverSize);
  }
  ctx.restore();

  // Song of the year metadata
  const textX = coverX + coverSize + 92;
  const textMaxW = W - 96 - textX - 36;
  ctx.fillStyle = p.accent;
  ctx.font = `600 24px ${sans}`;
  ctx.fillText('年度单曲', textX, coverY + 56);

  ctx.fillStyle = p.ink;
  ctx.font = `700 42px ${sans}`;
  ctx.fillText(truncateText(ctx, report.topTrack?.title ?? '暂无记录', textMaxW), textX, coverY + 122);

  ctx.fillStyle = p.muted;
  ctx.font = `500 28px ${sans}`;
  ctx.fillText(truncateText(ctx, report.topTrack?.artist ?? '—', textMaxW), textX, coverY + 170);

  if (report.topTrack) {
    ctx.fillStyle = p.ink;
    ctx.font = `700 54px ${sans}`;
    ctx.fillText(`${report.topTrack.count} 次`, textX, coverY + 266);
    ctx.fillStyle = p.muted;
    ctx.font = `400 24px ${sans}`;
    ctx.fillText('全年循环最多', textX, coverY + 304);
  }

  // 2x2 Metrics Grid
  const metrics = [
    { label: '累计聆听时长', value: formatHours(report.totalMinutes) },
    { label: '全年播放次数', value: `${report.totalPlays} 次` },
    { label: '有歌相伴的日子', value: `${report.activeDays} 天` },
    { label: '年度常驻音源', value: report.platforms[0]?.label ?? '本地音乐' },
  ];
  const gridY = 952;
  const cellW = (W - 192 - 28) / 2;
  const cellH = 156;
  metrics.forEach((m, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 96 + col * (cellW + 28);
    const y = gridY + row * (cellH + 24);
    roundRect(ctx, x, y, cellW, cellH, 24);
    ctx.fillStyle = p.cardBg;
    ctx.fill();
    ctx.strokeStyle = p.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = p.muted;
    ctx.font = `500 24px ${sans}`;
    ctx.fillText(m.label, x + 32, y + 54);

    ctx.fillStyle = p.ink;
    ctx.font = `700 44px ${sans}`;
    ctx.fillText(truncateText(ctx, m.value, cellW - 64), x + 32, y + 116);
  });

  // 12-Month Rhythm Bars
  const chartY = 1326;
  ctx.fillStyle = p.muted;
  ctx.font = `600 24px ${sans}`;
  ctx.fillText('全年 12 月听歌节律', 96, chartY);

  const maxMonth = Math.max(1, ...report.monthly.map(m => m.count));
  const barAreaW = W - 192;
  const barGap = 16;
  const barW = (barAreaW - barGap * 11) / 12;
  const barMaxH = 128;
  const barBaseY = chartY + 168;
  report.monthly.forEach((m, i) => {
    const h = m.count === 0 ? 12 : Math.max(20, Math.round((m.count / maxMonth) * barMaxH));
    const x = 96 + i * (barW + barGap);
    const y = barBaseY - h;
    roundRect(ctx, x, y, barW, h, 8);
    ctx.fillStyle = report.busiestMonth?.month === m.month ? p.accent : p.barBg;
    ctx.fill();

    ctx.fillStyle = p.muted;
    ctx.font = `500 20px ${sans}`;
    ctx.textAlign = 'center';
    ctx.fillText(`${m.month}月`, x + barW / 2, barBaseY + 32);
    ctx.textAlign = 'left';
  });

  // Top 3 Songs List
  const listY = 1584;
  ctx.fillStyle = p.muted;
  ctx.font = `600 24px ${sans}`;
  ctx.fillText('年度单曲 TOP 3', 96, listY);

  report.topTracks.slice(0, 3).forEach((t, i) => {
    const y = listY + 56 + i * 56;
    ctx.fillStyle = p.accent;
    ctx.font = `700 26px ${sans}`;
    ctx.fillText(`0${i + 1}`, 96, y);

    ctx.fillStyle = p.ink;
    ctx.font = `600 28px ${sans}`;
    ctx.fillText(truncateText(ctx, `${t.title} — ${t.artist}`, W - 340), 152, y);

    ctx.fillStyle = p.muted;
    ctx.font = `500 24px ${sans}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${t.count} 次`, W - 96, y);
    ctx.textAlign = 'left';
  });

  // Footer colophon
  ctx.fillStyle = p.muted;
  ctx.font = `500 22px ${sans}`;
  ctx.fillText('本地跨平台听歌印记 · 仅由本机 SQLite 生成', 96, H - 88);

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('海报导出失败');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CoCoMusic-${report.year}-年度听歌报告.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
