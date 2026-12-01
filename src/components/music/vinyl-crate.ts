import { rgbToHsl } from '@/lib/color';
import type { Track } from '@/types/music';

/** Same deterministic FNV-1a hue as Cover.tsx, kept CSS-free for pure logic & tests. */
function seedHue(seed: string) {
  let value = 2166136261;
  for (const char of seed) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return (value >>> 0) % 360;
}

export type CrateSortMode = 'order' | 'color' | 'tracks';
export type CrateLayoutMode = 'shelf' | 'crate';

export interface CrateRecord {
  /** Stable key for React/Framer Motion layout animations. */
  id: string;
  /** Album title when grouped, or the single's title. */
  title: string;
  /** Primary artist or "群星" when a compilation has 3+ distinct artists. */
  artist: string;
  cover?: string;
  coverSeed: string;
  tracks: Track[];
  totalDuration: number;
  /** True when the record represents a standalone single without a shared album group. */
  isSingle: boolean;
  /** Platform album link metadata when available. */
  albumId?: string;
  source?: Track['source'];
  /** Optional audio format badge (e.g. "FLAC", "MP3") for local library tracks. */
  formatBadge?: string;
  /** Original order index in the source track list. */
  firstIndex: number;
  /** Deterministic fallback hue (0–359) before image sampling completes. */
  fallbackHue: number;
}

export interface CrateColorSample {
  /** Hue in [0, 360). */
  hue: number;
  /** Saturation in [0, 1]. */
  saturation: number;
  /** Lightness in [0, 1]. */
  lightness: number;
  /** Accent glow colour as "r, g, b". */
  rgb: string;
}

function normalizeKey(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function summarizeArtists(tracks: Track[]): string {
  const seen: string[] = [];
  const keys = new Set<string>();
  for (const track of tracks) {
    const name = track.artist.trim();
    if (!name) continue;
    const key = normalizeKey(name);
    if (keys.has(key)) continue;
    keys.add(key);
    seen.push(name);
    if (seen.length >= 3) break;
  }
  if (!seen.length) return '未知歌手';
  if (seen.length === 1) return seen[0];
  if (seen.length === 2) return `${seen[0]} / ${seen[1]}`;
  return `${seen[0]} 等群星`;
}

export function extractFormatBadge(path?: string): string | undefined {
  if (!path) return undefined;
  const dot = path.lastIndexOf('.');
  if (dot < 0 || dot === path.length - 1) return undefined;
  const ext = path.slice(dot + 1).toUpperCase();
  if (!ext || ext.length > 5) return undefined;
  return ext;
}

/**
 * Groups a flat track list into tactile vinyl records:
 * - Tracks sharing an `albumId` (within the same source) or identical non-empty `album` name merge into one LP record.
 * - Tracks without an album name stay as individual 7-inch singles instead of piling into one "Unknown Album" bucket.
 */
export function buildCrateRecords(
  tracks: readonly Track[],
  formatByTrackId?: ReadonlyMap<string, string>,
): CrateRecord[] {
  const buckets = new Map<string, {
    id: string;
    title: string;
    tracks: Track[];
    cover?: string;
    coverSeed: string;
    albumId?: string;
    source?: Track['source'];
    firstIndex: number;
    hasAlbumMeta: boolean;
  }>();

  const orderedKeys: string[] = [];

  tracks.forEach((track, index) => {
    const albumName = track.album?.trim() ?? '';
    let key: string;
    let hasAlbumMeta = false;

    if (track.albumId) {
      key = `aid:${track.source ?? 'local'}:${track.albumId}`;
      hasAlbumMeta = true;
    } else if (albumName) {
      key = `alb:${track.source ?? 'local'}:${normalizeKey(albumName)}`;
      hasAlbumMeta = true;
    } else {
      key = `single:${track.id}`;
    }

    const existing = buckets.get(key);
    if (existing) {
      existing.tracks.push(track);
      if (!existing.cover && track.cover) existing.cover = track.cover;
      if (!existing.albumId && track.albumId) existing.albumId = track.albumId;
      return;
    }

    orderedKeys.push(key);
    buckets.set(key, {
      id: key,
      title: albumName || track.title,
      tracks: [track],
      cover: track.cover,
      coverSeed: track.coverSeed,
      albumId: track.albumId,
      source: track.source,
      firstIndex: index,
      hasAlbumMeta,
    });
  });

  return orderedKeys.map(key => {
    const bucket = buckets.get(key)!;
    const totalDuration = bucket.tracks.reduce((sum, item) => sum + (item.duration ?? 0), 0);
    let formatBadge: string | undefined;
    if (formatByTrackId) {
      const formats = new Set<string>();
      for (const item of bucket.tracks) {
        const fmt = formatByTrackId.get(item.id);
        if (fmt) formats.add(fmt);
      }
      if (formats.size === 1) formatBadge = [...formats][0];
      else if (formats.has('FLAC') || formats.has('WAV') || formats.has('ALAC')) formatBadge = 'LOSSLESS';
    }
    return {
      id: bucket.id,
      title: bucket.title,
      artist: summarizeArtists(bucket.tracks),
      cover: bucket.cover,
      coverSeed: bucket.coverSeed,
      tracks: bucket.tracks,
      totalDuration,
      isSingle: !bucket.hasAlbumMeta || bucket.tracks.length === 1,
      albumId: bucket.albumId,
      source: bucket.source,
      formatBadge,
      firstIndex: bucket.firstIndex,
      fallbackHue: seedHue(bucket.coverSeed),
    };
  });
}

/**
 * Sorts crate records by default list order, rainbow cover hue, or album size.
 * Low-saturation (monochrome/neutral) covers are gently grouped at the end of the rainbow spectrum
 * ordered by lightness so the chromatic gradient looks cohesive rather than noisy.
 */
export function sortCrateRecords(
  records: readonly CrateRecord[],
  mode: CrateSortMode,
  samples?: ReadonlyMap<string, CrateColorSample>,
): CrateRecord[] {
  const list = [...records];
  if (mode === 'order') {
    return list.sort((a, b) => a.firstIndex - b.firstIndex);
  }
  if (mode === 'tracks') {
    return list.sort((a, b) => (b.tracks.length - a.tracks.length) || (a.firstIndex - b.firstIndex));
  }
  // mode === 'color'
  return list.sort((a, b) => {
    const sa = a.cover ? samples?.get(a.cover) : undefined;
    const sb = b.cover ? samples?.get(b.cover) : undefined;
    const neutralA = sa ? sa.saturation < 0.14 : false;
    const neutralB = sb ? sb.saturation < 0.14 : false;
    if (neutralA !== neutralB) return neutralA ? 1 : -1;
    if (neutralA && neutralB && sa && sb) {
      return (sb.lightness - sa.lightness) || (a.firstIndex - b.firstIndex);
    }
    const hueA = sa ? sa.hue : a.fallbackHue;
    const hueB = sb ? sb.hue : b.fallbackHue;
    return (hueA - hueB) || (a.firstIndex - b.firstIndex);
  });
}

const sampleCache = new Map<string, CrateColorSample>();
const inflight = new Map<string, Promise<CrateColorSample | null>>();

export function getCachedCoverColor(src?: string): CrateColorSample | undefined {
  return src ? sampleCache.get(src) : undefined;
}

/**
 * Extracts dominant hue + ambient RGB glow from a cover URL (cached globally).
 * Uses a tiny 20×20 offscreen canvas and weights saturated pixels higher.
 */
export function sampleCoverColor(src: string): Promise<CrateColorSample | null> {
  const hit = sampleCache.get(src);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(src);
  if (pending) return pending;

  const task = new Promise<CrateColorSample | null>(resolve => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';
    image.onload = () => {
      try {
        const size = 20;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) { resolve(null); return; }
        ctx.drawImage(image, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let r = 0; let g = 0; let b = 0; let total = 0;
        for (let i = 0; i < data.length; i += 4) {
          const pr = data[i];
          const pg = data[i + 1];
          const pb = data[i + 2];
          const max = Math.max(pr, pg, pb);
          const min = Math.min(pr, pg, pb);
          const chroma = (max - min) / 255;
          const weight = 0.06 + chroma * chroma * (max > 28 ? 1.4 : 0.15);
          r += pr * weight;
          g += pg * weight;
          b += pb * weight;
          total += weight;
        }
        if (!total) { resolve(null); return; }
        const avg = { r: r / total, g: g / total, b: b / total };
        const hsl = rgbToHsl(avg);
        const result: CrateColorSample = {
          hue: hsl.h,
          saturation: hsl.s,
          lightness: hsl.l,
          rgb: `${Math.round(avg.r)}, ${Math.round(avg.g)}, ${Math.round(avg.b)}`,
        };
        if (sampleCache.size > 400) sampleCache.delete(sampleCache.keys().next().value!);
        sampleCache.set(src, result);
        resolve(result);
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = src;
  }).finally(() => {
    inflight.delete(src);
  });

  inflight.set(src, task);
  return task;
}
