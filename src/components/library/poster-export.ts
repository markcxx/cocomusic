import type { AnnualReport } from '@/lib/me-client';
import {
  CHINESE_MONTHS,
  SOURCE_BAR_COLORS,
  SOURCE_SHORT_LABELS,
  formatClock24,
  formatMmDdDot,
  formatMonthDayZh,
  type AnnualSlideSpec,
} from './annual-slides';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Wraps CJK / Latin display headlines cleanly across at most 2 lines. */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 2): string[] {
  if (ctx.measureText(text).width <= maxWidth) return [text];
  const lines: string[] = [];
  let current = '';
  for (const ch of [...text]) {
    const next = current + ch;
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = ch;
      if (lines.length === maxLines - 1) break;
    } else {
      current = next;
    }
  }
  const rest = [...text].slice(lines.join('').length).join('');
  if (rest) {
    let tail = rest;
    while (tail.length > 1 && ctx.measureText(`${tail}…`).width > maxWidth) {
      tail = tail.slice(0, -1);
    }
    lines.push(tail === rest ? tail : `${tail}…`);
  }
  return lines;
}

/**
 * Exports any of the 12 illustrated annual report chapters as a crisp
 * 900 × 1600 PNG poster matching the official artwork & typography layout.
 */
export async function exportAnnualSlidePng(report: AnnualReport, slide: AnnualSlideSpec): Promise<void> {
  const W = 900;
  const H = 1600;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  const serif = '"Songti SC", "Noto Serif SC", "STSong", "SimSun", Georgia, serif';
  const sans = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif';
  const padX = Math.round(W * 0.07); // 63px (7% horizontal margin per spec)
  const contentW = W - padX * 2;

  // Ensure Geo font is loaded for the CoCo wordmark if available
  let geoFont = sans;
  try {
    const face = new FontFace('CoCoGeoExport', 'url(/fonts/Geo-Regular.ttf)');
    const loaded = await face.load();
    document.fonts.add(loaded);
    geoFont = '"CoCoGeoExport", sans-serif';
  } catch {
    // Fallback cleanly to sans
  }

  // 1. Background illustration (900 × 1600)
  ctx.fillStyle = slide.bg;
  ctx.fillRect(0, 0, W, H);
  const [artImg, logoImg] = await Promise.all([
    loadImage(slide.artSrc),
    loadImage('/images/logo.svg?v=wisteria-v1'),
  ]);
  if (artImg) ctx.drawImage(artImg, 0, 0, W, H);

  // 2. Brand mark at 6.4% × 3% (matching README spec)
  const brandX = Math.round(W * 0.064);
  const brandY = Math.round(H * 0.03);
  if (logoImg) ctx.drawImage(logoImg, brandX, brandY, 52, 52);
  ctx.fillStyle = slide.dark ? '#ffffff' : '#262652';
  ctx.font = `400 44px ${geoFont}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('CoCo', brandX + 66, brandY + 28);

  // Alignment helper
  const anchorX = slide.align === 'center' ? W / 2 : slide.align === 'right' ? W - padX : padX;
  ctx.textAlign = slide.align;
  ctx.textBaseline = 'top';

  const drawEyebrow = (text: string, y: number) => {
    ctx.fillStyle = slide.subInk;
    ctx.font = `400 34px ${sans}`;
    ctx.fillText(text, anchorX, y);
  };

  const drawBody = (text: string, y: number, size = 28) => {
    ctx.fillStyle = slide.subInk;
    ctx.font = `400 ${size}px ${sans}`;
    const lines = wrapLines(ctx, text, contentW, 2);
    lines.forEach((line, i) => ctx.fillText(line, anchorX, y + i * (size * 1.48)));
    return y + lines.length * (size * 1.48);
  };

  // 3. Per-chapter typography & charts
  switch (slide.id) {
    case 'cover': {
      ctx.fillStyle = slide.ink;
      ctx.font = `500 156px ${serif}`;
      ctx.fillText(String(report.year), anchorX, 174);
      ctx.font = `500 84px ${serif}`;
      ctx.fillText('年度听歌报告', anchorX, 366);
      if (report.totalPlays <= 0) {
        drawBody('这一年还没有留下播放记录', 490, 30);
      }
      break;
    }
    case 'listening': {
      drawEyebrow('估算听歌时长', 166);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 132px ${sans}`;
      ctx.fillText(report.totalMinutes.toLocaleString('zh-CN'), anchorX, 232);
      drawBody('分钟', 388, 34);
      drawBody(`这一年，你按下了 ${report.totalPlays.toLocaleString('zh-CN')} 次播放。`, 452, 28);
      break;
    }
    case 'library': {
      drawEyebrow('耳机里的新天地', 168);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 94px ${serif}`;
      ctx.fillText(`${report.uniqueTracks.toLocaleString('zh-CN')} 首歌`, anchorX, 266);
      drawBody(`来自 ${report.uniqueArtists.toLocaleString('zh-CN')} 位歌手`, 392, 30);
      break;
    }
    case 'days': {
      drawEyebrow('有歌相伴的日子', 168);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 98px ${serif}`;
      ctx.fillText(`${report.activeDays} 天`, anchorX, 268);
      drawBody(report.longestStreak > 1 ? `最长连续听歌 ${report.longestStreak} 天` : '每一个有歌相伴的日子都算数', 396, 30);
      break;
    }
    case 'months': {
      const busiest = report.busiestMonth;
      drawEyebrow('十二个月的旋律', 166);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 98px ${serif}`;
      ctx.fillText(busiest ? CHINESE_MONTHS[busiest.month] : '全年', anchorX, 260);
      if (busiest) {
        drawBody(`听了 ${busiest.count} 次，是今年播放最多的月份。`, 388, 29);
      }
      // 12-month rounded bar chart
      const maxCount = Math.max(1, ...report.monthly.map(m => m.count));
      const chartY = 472;
      const chartH = 112;
      const gap = 22;
      const barW = (contentW - gap * 11) / 12;
      report.monthly.forEach((m, idx) => {
        const h = m.count === 0 ? 18 : Math.max(24, Math.round((m.count / maxCount) * chartH));
        const x = padX + idx * (barW + gap);
        const y = chartY + chartH - h;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, h, 8);
        ctx.fillStyle = busiest?.month === m.month ? slide.ink : 'rgba(22, 70, 54, 0.36)';
        ctx.fill();
      });
      ctx.fillStyle = slide.subInk;
      ctx.font = `400 22px ${sans}`;
      ctx.textAlign = 'left';
      ctx.fillText('1 月', padX, chartY + chartH + 18);
      ctx.textAlign = 'right';
      ctx.fillText('12 月', W - padX, chartY + chartH + 18);
      break;
    }
    case 'peak-day': {
      const peak = report.busiestDay;
      if (!peak) break;
      drawEyebrow('最热闹的那一天', 166);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 128px ${sans}`;
      ctx.fillText(formatMmDdDot(peak.date), anchorX, 232);
      drawBody(`单日播放 ${peak.count} 次`, 390, 32);
      drawBody(`这一天，听得最多的是《${peak.topTitle}》。`, 448, 28);
      break;
    }
    case 'hours': {
      drawEyebrow('你的听歌时钟', 168);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 130px ${sans}`;
      ctx.fillText(`${String(report.peakHour).padStart(2, '0')}:00`, anchorX, 236);
      drawBody(report.chronotype, 392, 32);
      drawBody('一天里，你最常在这个时段按下播放。', 450, 28);
      break;
    }
    case 'night': {
      const late = report.lateNightTrack;
      if (!late) break;
      drawEyebrow('夜深时的那首歌', 166);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 132px ${sans}`;
      ctx.fillText(formatClock24(late.playedAt), anchorX, 234);
      drawBody(`${formatMonthDayZh(late.playedAt)}的凌晨`, 392, 32);
      drawBody(`你还在听${late.artist}的《${late.title}》。`, 452, 28);
      break;
    }
    case 'song': {
      const top = report.topTrack;
      if (!top) break;
      drawEyebrow('年度单曲', 166);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 92px ${serif}`;
      const lines = wrapLines(ctx, top.title, contentW, 2);
      lines.forEach((line, i) => ctx.fillText(line, anchorX, 260 + i * 108));
      const afterTitle = 260 + lines.length * 108 + 16;
      drawBody(top.artist, afterTitle, 32);
      drawBody(`从 ${formatMonthDayZh(top.firstPlayedAt)}开始，这首歌在耳边响起了 ${top.count} 次。`, afterTitle + 56, 28);
      break;
    }
    case 'artist': {
      const artist = report.topArtist;
      if (!artist) break;
      drawEyebrow('年度歌手', 168);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 96px ${serif}`;
      const lines = wrapLines(ctx, artist.name, contentW, 2);
      lines.forEach((line, i) => ctx.fillText(line, anchorX, 268 + i * 112));
      const afterName = 268 + lines.length * 112 + 16;
      drawBody(`你听过 TA 的 ${artist.songCount} 首歌，共 ${artist.count} 次。`, afterName, 30);
      break;
    }
    case 'sources': {
      drawEyebrow('音乐从哪里来', 166);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 94px ${serif}`;
      ctx.fillText(`${report.platforms.length} 个音源`, anchorX, 260);
      drawBody('把喜欢的歌，收在了一起。', 388, 30);

      // Segmented bar
      const barY = 474;
      const barH = 18;
      const gap = 4;
      const totalGap = gap * Math.max(0, report.platforms.length - 1);
      let cursorX = padX;
      report.platforms.forEach(p => {
        const w = Math.max(16, (contentW - totalGap) * p.share);
        ctx.beginPath();
        ctx.roundRect(cursorX, barY, w, barH, 4);
        ctx.fillStyle = SOURCE_BAR_COLORS[p.source];
        ctx.fill();
        cursorX += w + gap;
      });

      // 2-column dot legend
      ctx.textAlign = 'left';
      ctx.font = `400 26px ${sans}`;
      const colW = contentW / 2;
      report.platforms.slice(0, 4).forEach((p, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const x = padX + col * colW;
        const y = barY + 54 + row * 50;
        ctx.beginPath();
        ctx.arc(x + 8, y + 14, 7, 0, Math.PI * 2);
        ctx.fillStyle = SOURCE_BAR_COLORS[p.source];
        ctx.fill();
        ctx.fillStyle = slide.subInk;
        ctx.fillText(`${SOURCE_SHORT_LABELS[p.source]}  ${Math.round(p.share * 100)}%`, x + 28, y);
      });
      break;
    }
    case 'persona': {
      drawEyebrow('你的听歌人格', 168);
      ctx.fillStyle = slide.ink;
      ctx.font = `500 88px ${serif}`;
      const lines = wrapLines(ctx, report.persona.title, contentW, 2);
      lines.forEach((line, i) => ctx.fillText(line, anchorX, 268 + i * 104));
      const afterTitle = 268 + lines.length * 104 + 18;
      drawBody(report.persona.tags.join('  /  '), afterTitle, 28);
      break;
    }
  }

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('海报导出失败');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `CoCo-${report.year}-${slide.chapterName}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
