import path from 'node:path';
import type { NextRequest } from 'next/server';
import { catalog, CatalogError, readJson, respond } from '@/server/music';
import { isSource, validId } from '@/server/music/ids';
import { AUDIO_QUALITIES, type AudioQuality, type CatalogTrack } from '@/server/music/types';
import { isDownloadFormat, type DownloadOptions } from '@/lib/download-quality';
import { inspectDownloadQualities } from '@/server/local/download-quality';
import { cancelConverterInstall, converterStatus, installConverter, removeConverter } from '@/server/local/converter';
import { cancel, clearFinished, downloadLyrics, enqueue, listDownloads, removeJob, retry, setFolder, updateSettings } from '@/server/local/downloads';

export const dynamic = 'force-dynamic';

/** GET /api/downloads — settings and all jobs (polled by the UI while any are active). */
export function GET() {
  return respond(async () => ({ ...await listDownloads(), converter: await converterStatus() }));
}

const JOB_ID = /^[a-f0-9]{16}$/;
const jobId = (value: unknown) => {
  if (typeof value !== 'string' || !JOB_ID.test(value)) throw new CatalogError('任务 ID 无效', 400);
  return value;
};

/** Accept only the catalog fields we store; ids are platform numeric ids. */
function toTracks(value: unknown): CatalogTrack[] {
  if (!Array.isArray(value) || !value.length || value.length > 1000) throw new CatalogError('歌曲列表无效', 400);
  return value.map(item => {
    const raw = (item ?? {}) as Record<string, unknown>;
    const id = String(raw.id ?? '');
    if (raw.source !== undefined && !isSource(raw.source)) throw new CatalogError('歌曲来源无效', 400);
    const source = isSource(raw.source) ? raw.source : 'netease';
    if (!validId(source, 'song', id) || typeof raw.title !== 'string') throw new CatalogError('歌曲信息无效', 400);
    const text = (field: unknown, max = 200) => (typeof field === 'string' ? field.slice(0, max) : undefined);
    return {
      id,
      source,
      title: raw.title.slice(0, 200),
      artist: text(raw.artist) ?? '未知歌手',
      album: text(raw.album),
      cover: text(raw.cover, 1000),
      duration: typeof raw.duration === 'number' ? raw.duration : undefined,
    } satisfies CatalogTrack;
  });
}

/**
 * POST /api/downloads
 *  { action: 'add', tracks } · { action: 'cancel' | 'retry', id } · { action: 'remove', id, deleteFile? }
 *  { action: 'clear-finished' } · { action: 'set-folder', folder } · { action: 'settings', settings: {...} }
 */
export function POST(request: NextRequest) {
  return respond(async () => {
    const body = await readJson<Record<string, unknown>>(request, 512 * 1024);
    switch (body.action) {
      case 'install-converter': await installConverter(); return { ok: true };
      case 'cancel-converter': cancelConverterInstall(); return { ok: true };
      case 'remove-converter': await removeConverter(); return { ok: true };
      case 'qualities': {
        const track = toTracks([body.track])[0];
        return inspectDownloadQualities(catalog(track.source), track.id, body.allowTrial === true);
      }
      case 'add': {
        const raw = body.options as Record<string, unknown> | undefined;
        if (!raw || !AUDIO_QUALITIES.includes(raw.quality as AudioQuality) || ['lyrics', 'allowTrial', 'allowFallback'].some(key => typeof raw[key] !== 'boolean')) throw new CatalogError('请选择下载音质与选项', 400);
        if (raw.format !== undefined && !isDownloadFormat(raw.format)) throw new CatalogError('不支持的下载格式', 400);
        const tracks = toTracks(body.tracks);
        if (raw.listening !== undefined && typeof raw.listening !== 'boolean') throw new CatalogError('畅听选项无效', 400);
        if (raw.listening && (tracks.length !== 1 || tracks[0].source !== 'kugou-lite' || raw.allowTrial || raw.allowFallback || raw.quality !== 'standard')) {
          throw new CatalogError('畅听音源仅支持酷狗概念版单曲，音质由平台提供', 400);
        }
        const options: DownloadOptions = { quality: raw.quality as AudioQuality, format: raw.format ?? 'original', lyrics: raw.lyrics as boolean, allowTrial: raw.allowTrial as boolean, allowFallback: raw.allowFallback as boolean, ...(raw.listening ? { listening: true } : {}) };
        return enqueue(tracks, options);
      }
      case 'lyrics': return downloadLyrics(toTracks([body.track])[0]);
      case 'cancel': cancel(jobId(body.id)); return { ok: true };
      case 'retry': retry(jobId(body.id)); return { ok: true };
      case 'remove': await removeJob(jobId(body.id), body.deleteFile === true); return { ok: true };
      case 'clear-finished': clearFinished(); return { ok: true };
      case 'settings': {
        if (!body.settings || typeof body.settings !== 'object') throw new CatalogError('设置无效', 400);
        return { settings: updateSettings(body.settings as Record<string, unknown>) };
      }
      case 'set-folder': {
        if (typeof body.folder !== 'string' || !path.isAbsolute(body.folder)) throw new CatalogError('下载目录无效', 400);
        setFolder(body.folder);
        return { ok: true };
      }
      default: throw new CatalogError('未知操作', 400);
    }
  });
}
