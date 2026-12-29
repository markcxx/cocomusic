import type { LyricsAlign } from '@/lib/settings';

export type CurvedLyricsStyle = Extract<LyricsAlign, 'wheel' | 'drum'>;

export interface LyricCurveFrame {
  /** CSS transform applied to the lyric line. */
  transform: string;
  /** Edge opacity falloff (0–1). */
  opacity: number;
  /** Far outside the visible viewport band. */
  offscreen: boolean;
}

/** Max horizontal arc protrusion (px) for the radial wheel at a given column width. */
export function wheelArcDepth(columnWidth: number) {
  return Math.round(Math.min(68, Math.max(32, columnWidth * 0.11)));
}

/**
 * Pure geometry for non-vertical lyric list arrangements, driven continuously from
 * each line's vertical pixel offset `dy` relative to the viewport midpoint:
 * - 'wheel': radial spoke fan along a left-anchored circular arc;
 * - 'drum': horizontal 3D cylinder receding into depth above and below centre.
 */
export function computeLyricCurve(
  style: CurvedLyricsStyle,
  dy: number,
  halfHeight: number,
  columnWidth: number,
  browsing: boolean,
): LyricCurveFrame {
  const half = Math.max(120, halfHeight);
  const rawU = dy / half;
  const offscreen = Math.abs(rawU) > 1.55;

  if (style === 'wheel') {
    const u = Math.max(-1.25, Math.min(1.25, rawU));
    const maxAngleDeg = 25;
    const maxAngleRad = (maxAngleDeg * Math.PI) / 180;
    const angleDeg = u * maxAngleDeg;
    const angleRad = (angleDeg * Math.PI) / 180;
    const cosT = Math.cos(angleRad);
    const cosMax = Math.cos(maxAngleRad);
    // 1 at centre (0°), tapering to 0 at ±maxAngle so tx stays >= 0 and never clips on the left.
    const arcFactor = Math.max(0, (cosT - cosMax) / (1 - cosMax));
    const tx = arcFactor * wheelArcDepth(columnWidth);
    const absU = Math.abs(u);
    const scale = 1 - Math.min(0.14, absU * 0.12);
    // `.lines` already masks top/bottom edges and dims inactive lines, so keep opacity gentle.
    const baseOpacity = Math.max(0.52, 1 - Math.pow(Math.min(1, absU), 1.35) * 0.44);
    const opacity = browsing ? Math.max(baseOpacity, 0.78) : baseOpacity;
    return {
      transform: `translate3d(${tx.toFixed(1)}px, 0, 0) rotate(${angleDeg.toFixed(2)}deg) scale(${scale.toFixed(3)})`,
      opacity: Number(opacity.toFixed(3)),
      offscreen,
    };
  }

  // 'drum': wrap lines onto a horizontal 3D cylinder facing the listener at dy = 0.
  const u = Math.max(-1.2, Math.min(1.2, rawU));
  const maxAngleDeg = 64;
  const angleDeg = -u * maxAngleDeg;
  const angleRad = (Math.abs(u) * maxAngleDeg * Math.PI) / 180;
  const cosT = Math.cos(angleRad);
  const sinRatio = angleRad > 0.001 ? Math.sin(angleRad) / angleRad : 1;
  const ty = (sinRatio - 1) * dy * 0.65;
  const tz = -(1 - cosT) * 165;
  const scale = 0.88 + 0.12 * cosT;
  const baseOpacity = Math.max(0.42, 0.42 + 0.58 * Math.pow(Math.max(0, cosT), 1.15));
  const opacity = browsing ? Math.max(baseOpacity, 0.78) : baseOpacity;
  return {
    transform: `perspective(760px) translate3d(0, ${ty.toFixed(1)}px, ${tz.toFixed(1)}px) rotateX(${angleDeg.toFixed(2)}deg) scale(${scale.toFixed(3)})`,
    opacity: Number(opacity.toFixed(3)),
    offscreen,
  };
}
