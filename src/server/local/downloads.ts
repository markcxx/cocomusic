import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { catalog } from '../music';
import { AUDIO_QUALITIES, type AudioQuality, type CatalogTrack, type DownloadSource } from '../music/types';
import { AUDIO_EXTENSIONS, AUDIO_TYPES, extensionOf, safeFileName } from './formats';
import { addFiles, removeTrack, trackId } from './library';
import { clipLyrics, toLrc } from './lrc-writer';
import { database } from '../db/database';
import { transaction } from '../db/sql';
import { putDownloadJob, readDownloadJob, readDownloadJobs, readDownloadSettings, writeDownloadSettings } from './rows';
import { embedMetadata } from './metadata';
import { isDownloadFormat, type DownloadFormat, type DownloadOptions } from '../../lib/download-quality';
import { assertDownloadAccess, resolveDownload, resolveListening, sourceFormat } from './download-quality';
import { prepareAudio, probeAudio } from './transcode';
import { validatePreviewFile } from './preview';

/**
 * Download manager. Jobs run in this server process (so they continue while
 * the UI navigates), two at a time, staged in `<name>.part` then renamed.
 * Finished files join the local library, with a sidecar .lrc when lyrics exist.
 * Jobs and settings live in coco.db (download_jobs, kv `downloads:settings`).
 */

export type DownloadStatus = 'queued' | 'downloading' | 'done' | 'failed' | 'canceled';

export interface DownloadJob {
  id: string;
  songId: string;
  source: CatalogTrack['source'];
  title: string;
  artist: string;
  album?: string;
  cover?: string;
  duration?: number;
  status: DownloadStatus;
  /** Bytes received / expected (0 when unknown). */
  received: number;
  total: number;
  /** Finished file and its library id. */
  path?: string;
  localId?: string;
  error?: string;
  metadataWarning?: string;
  createdAt: number;
  finishedAt?: number;
  /** Only a preview clip was available; seconds within the full song. */
  trial?: { start: number; end: number };
  /** Quality level upstream actually delivered (may be lower than requested). */
  level?: string;
  /** Choices captured when queued; later preference changes must not alter this job. */
  options?: DownloadOptions;
}

export type FileNaming = 'artist-title' | 'title-artist' | 'title';
export interface DownloadSettings {
  folder: string;
  quality: AudioQuality;
  format: DownloadFormat;
  naming: FileNaming;
  /** Write a same-name .lrc next to the song. */
  lyrics: boolean;
  /** Save the preview clip when the full song is not available to this account. */
  allowTrial: boolean;
  /** Simultaneous downloads. */
  concurrency: number;
}

const defaultFolder = () => path.join(os.homedir(), 'Music', 'CoCo Music');
export const DEFAULT_DOWNLOAD_SETTINGS: Omit<DownloadSettings, 'folder'> = { quality: 'exhigh', format: 'original', naming: 'artist-title', lyrics: false, allowTrial: false, concurrency: 2 };
/** Saved settings over the defaults (older versions only stored `folder`). */
const currentSettings = (): DownloadSettings => ({ folder: defaultFolder(), ...DEFAULT_DOWNLOAD_SETTINGS, ...readDownloadSettings(database()) });
const allJobs = () => readDownloadJobs(database());
const findJob = (id: string) => readDownloadJob(database(), id);

const baseName = (job: { title: string; artist: string }, naming: FileNaming) =>
  naming === 'title' ? job.title : naming === 'title-artist' ? `${job.title} - ${job.artist}` : `${job.artist} - ${job.title}`;

const MAX_HISTORY = 500;
const TIMEOUT_MS = 10 * 60_000;
const running = new Map<string, AbortController>();

// Jobs interrupted by an app restart are retried.
let resumed = false;
function resumeOnce() {
  if (resumed) return;
  resumed = true;
  const db = database();
  transaction(db, () => {
    for (const job of allJobs()) if (job.status === 'downloading') putDownloadJob(db, { ...job, status: 'queued', received: 0 });
  });
  pump();
}

function update(id: string, patch: Partial<DownloadJob>) {
  const job = findJob(id);
  if (job) putDownloadJob(database(), { ...job, ...patch });
}

// Persist recovery progress at most once every 2s; UI reads live progress from memory.
const lastWrite = new Map<string, number>();
const live = new Map<string, Pick<DownloadJob, 'received' | 'total'>>();
function progress(id: string, received: number, total: number) {
  live.set(id, { received, total });
  const now = Date.now();
  if (now - (lastWrite.get(id) ?? 0) > 2000) { lastWrite.set(id, now); update(id, { received, total }); }
}

/** Audio files of different formats need distinct stems for their .lrc sidecars. */
function uniquePath(folder: string, base: string, ext: string) {
  for (let index = 1; index < 1000; index += 1) {
    const stem = path.join(folder, `${base}${index === 1 ? '' : ` (${index})`}`);
    if (existsSync(`${stem}.part`) || existsSync(`${stem}.lrc`)) continue;
    if (ext !== 'lrc' && AUDIO_EXTENSIONS.some(type => existsSync(`${stem}.${type}`))) continue;
    return `${stem}.${ext}`;
  }
  return path.join(folder, `${base}-${randomBytes(6).toString('hex')}.${ext}`);
}

async function run(job: DownloadJob) {
  const controller = new AbortController();
  running.set(job.id, controller);
  update(job.id, { status: 'downloading', error: undefined, received: 0, total: 0 });
  let staging: string | undefined;
  let completion: Partial<DownloadJob>;
  try {
    const provider = catalog(job.source);
    const settings = currentSettings();
    const options = job.options ?? { quality: settings.quality, lyrics: settings.lyrics, allowTrial: settings.allowTrial, allowFallback: true };
    const source: DownloadSource = options.listening
      ? await resolveListening(provider, job.songId)
      : await resolveDownload(provider, job.songId, options.quality, options.allowTrial);
    if (!options.listening) assertDownloadAccess(source, options);
    controller.signal.throwIfAborted();
    const response = await fetch(source.url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!response.ok || !response.body) throw new Error(`下载失败（${response.status}）`);
    const mime = response.headers.get('content-type')?.split(';')[0];
    const original = sourceFormat(source) ?? Object.entries(AUDIO_TYPES).find(([, type]) => type === mime)?.[0] ?? 'mp3';
    const targetFormat = options.format && options.format !== 'original' ? options.format : undefined;
    const ext = targetFormat ?? original;
    mkdirSync(settings.folder, { recursive: true });
    const target = uniquePath(settings.folder, safeFileName(`${baseName(job, settings.naming)}${source.trial ? '（试听）' : ''}`), ext);
    update(job.id, { trial: source.trial, level: source.level });
    // Reserve the name before the next async operation, even for simultaneous
    // downloads with the same title. Only this job's files are visible to FFmpeg.
    const directory = target.slice(0, -ext.length) + 'part';
    mkdirSync(directory, { mode: 0o700 });
    staging = directory;
    const partFile = path.join(directory, 'source.part');

    const total = Number(response.headers.get('content-length')) || 0;
    let received = 0;
    const counter = Readable.fromWeb(response.body as unknown as WebReadableStream);
    counter.on('data', (chunk: Buffer) => { received += chunk.length; progress(job.id, received, total); });
    await pipeline(counter, createWriteStream(partFile, { mode: 0o644 }), { signal: controller.signal });
    if (source.trial) await validatePreviewFile(partFile, source, received);
    if (options.listening) {
      source.assertAccount?.();
      if (source.expectedBytes !== undefined && received !== source.expectedBytes) {
        throw new Error('畅听音源文件大小与平台返回的信息不符，请重新检测');
      }
      const info = await probeAudio(partFile).catch(() => null);
      const duration = source.duration;
      if (!info?.duration || !duration || info.type !== original || Math.abs(info.duration - duration) > 2) {
        throw new Error('无法确认畅听音源的格式与完整时长，请重新检测');
      }
    }
    const audio = targetFormat ? await prepareAudio(partFile, targetFormat, source.level, controller.signal, job) : partFile;
    const metadataWarning = ext === 'webm' && audio !== partFile
      ? (job.cover ? 'WebM 已写入歌曲信息，不支持嵌入封面' : undefined)
      : await embedMetadata(audio, ext, job, controller.signal);
    const savedSize = (await stat(audio)).size;
    controller.signal.throwIfAborted();
    source.assertAccount?.();
    await rename(audio, target);

    // Lyrics are a bonus; a failure here never fails the download. A clip's
    // lyrics are shifted onto its own timeline so they stay in sync.
    if (options.lyrics) {
      try {
        const full = await provider.lyrics(job.songId);
        const lyrics = source.trial ? clipLyrics(full, source.trial.start, source.trial.end) : full;
        const lrc = toLrc(lyrics, job);
        if (lrc) await writeFile(target.slice(0, -ext.length) + 'lrc', lrc, { encoding: 'utf8', flag: 'wx' });
      } catch { /* no lyrics */ }
    }

    // A trial file must not borrow the full song's online lyrics later (times differ).
    const [local] = await addFiles([target], { remoteId: job.songId, source: job.source, trial: Boolean(source.trial) });
    completion = { status: 'done', metadataWarning, path: target, localId: local?.id ?? trackId(target), received: savedSize, total: savedSize };
  } catch (error) {
    const canceled = controller.signal.aborted;
    const message = error instanceof Error ? error.message : String(error);
    completion = { status: canceled ? 'canceled' : 'failed', error: canceled ? undefined : (/timeout/i.test(message) ? '下载超时' : message) };
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    running.delete(job.id);
    live.delete(job.id);
    lastWrite.delete(job.id);
  }
  // Publish the saved size only once network progress and temporary files are gone.
  update(job.id, { ...completion, finishedAt: Date.now() });
  pump();
}

function pump() {
  const slots = currentSettings().concurrency - running.size;
  if (slots <= 0) return;
  for (const job of allJobs().filter(item => item.status === 'queued' && !running.has(item.id)).slice(0, slots)) void run(job);
}

/* ───────── Public API ───────── */

// Keep history intact: a temporarily disconnected drive can come back at the same path.
const indexedJobs = () => readDownloadJobs(database(), { requireIndexedFile: true });

export async function listDownloads() {
  resumeOnce();
  const jobs = indexedJobs();
  // Polling checks the recorded path asynchronously, including files in a previous download folder.
  const visible = await Promise.all(jobs.map(job => job.status !== 'done' ||
    (job.path && stat(job.path).then(info => info.isFile(), () => false))));
  return { settings: currentSettings(), jobs: jobs.filter((_, index) => visible[index]).map(job => ({ ...job, ...live.get(job.id) })) };
}

/** Skip active jobs and existing files of the selected quality; allow a new quality. */
export function enqueue(tracks: CatalogTrack[], options?: DownloadOptions) {
  resumeOnce();
  const format = options?.format ?? 'original';
  const requested = new Set(tracks.map(track => `${track.source}:${track.id}`));
  const jobs = indexedJobs();
  const active = new Set(jobs
    .filter(job => {
      if (job.status === 'queued' || job.status === 'downloading') return true;
      const sameQuality = !options || options.listening || (job.level === options.quality && (!job.trial || options.allowTrial));
      if (job.status !== 'done' || !sameQuality || !job.path || !requested.has(`${job.source}:${job.songId}`)) return false;
      if (Boolean(options?.listening) !== Boolean(job.options?.listening)) return false;
      if (format !== (job.options?.format ?? 'original') && format !== extensionOf(job.path)) return false;
      try { return statSync(job.path).isFile(); } catch { return false; }
    })
    .map(job => `${job.source}:${job.songId}`));
  const fresh: DownloadJob[] = [];
  for (const track of tracks) {
    const key = `${track.source}:${track.id}`;
    if (active.has(key)) continue;
    active.add(key);
    fresh.push({
      id: randomBytes(8).toString('hex'),
      songId: track.id,
      source: track.source,
      title: track.title,
      artist: track.artist,
      album: track.album,
      cover: track.cover,
      duration: track.duration,
      status: 'queued',
      received: 0,
      total: 0,
      createdAt: Date.now(),
      options: options ? { ...options } : undefined,
    });
  }
  const db = database();
  transaction(db, () => {
    // Preserve separate records for different formats and playback modes.
    const replaced = db.prepare(`DELETE FROM download_jobs WHERE source = ? AND song_id = ?
      AND COALESCE(CASE WHEN json_valid(data) THEN json_extract(data, '$.options.format') END, 'original') = ?
      AND COALESCE(CASE WHEN json_valid(data) THEN json_extract(data, '$.options.listening') END, 0) = ?`);
    for (const job of fresh) { replaced.run(job.source, job.songId, format, options?.listening ? 1 : 0); putDownloadJob(db, job); }
    // Drop the oldest finished entries beyond the history cap.
    const finished = allJobs().filter(job => job.status !== 'queued' && job.status !== 'downloading');
    const drop = db.prepare('DELETE FROM download_jobs WHERE id = ?');
    for (const job of finished.slice(MAX_HISTORY)) drop.run(job.id);
  });
  pump();
  return { added: fresh.length, skipped: tracks.length - fresh.length };
}

export function cancel(id: string) {
  running.get(id)?.abort();
  const job = findJob(id);
  if (job?.status === 'queued') update(id, { status: 'canceled', finishedAt: Date.now() });
}

export function retry(id: string) {
  const job = findJob(id);
  if (job && (job.status === 'failed' || job.status === 'canceled')) { update(id, { status: 'queued', error: undefined, received: 0, total: 0 }); pump(); }
}

/** Remove a record; with `deleteFile`, the downloaded file (and its .lrc) too. */
export async function removeJob(id: string, deleteFile = false) {
  cancel(id);
  const job = findJob(id);
  database().prepare('DELETE FROM download_jobs WHERE id = ?').run(id);
  if (deleteFile && job?.path) {
    // Only delete inside the configured download folder: a record could predate a folder change.
    const inside = path.resolve(job.path).startsWith(path.resolve(currentSettings().folder) + path.sep);
    if (inside) {
      await rm(job.path, { force: true });
      if (job.localId) await removeTrack(job.localId);
      await rm(job.path.slice(0, -extensionOf(job.path).length) + 'lrc', { force: true });
    }
  }
}

export function clearFinished() {
  database().prepare("DELETE FROM download_jobs WHERE status NOT IN ('queued', 'downloading')").run();
}

export function setFolder(folder: string) {
  if (!path.isAbsolute(folder)) throw new Error('下载目录必须是绝对路径');
  mkdirSync(folder, { recursive: true });
  writeDownloadSettings(database(), { ...currentSettings(), folder: path.resolve(folder) });
}

/** Validated partial update of the non-folder settings. */
export function updateSettings(patch: Record<string, unknown>) {
  const next = currentSettings();
  if (isDownloadFormat(patch.format)) next.format = patch.format;
  if (typeof patch.quality === 'string' && AUDIO_QUALITIES.includes(patch.quality as AudioQuality)) next.quality = patch.quality as AudioQuality;
  if (patch.naming === 'artist-title' || patch.naming === 'title-artist' || patch.naming === 'title') next.naming = patch.naming;
  if (typeof patch.lyrics === 'boolean') next.lyrics = patch.lyrics;
  if (typeof patch.allowTrial === 'boolean') next.allowTrial = patch.allowTrial;
  if (typeof patch.concurrency === 'number' && Number.isInteger(patch.concurrency)) next.concurrency = Math.min(5, Math.max(1, patch.concurrency));
  writeDownloadSettings(database(), next);
  pump();
  return next;
}

/** Explicit lyric-only download. Does not enqueue or fetch the song's audio. */
export async function downloadLyrics(track: CatalogTrack) {
  const lyrics = await catalog(track.source).lyrics(track.id);
  const text = toLrc(lyrics, track);
  if (!text) throw new Error('这首歌曲暂无可下载的歌词');
  const settings = currentSettings();
  mkdirSync(settings.folder, { recursive: true });
  const completed = allJobs().find(job => job.source === track.source && job.songId === track.id && job.status === 'done' && !job.trial && job.path && existsSync(job.path));
  const file = completed?.path
    ? completed.path.slice(0, -extensionOf(completed.path).length) + 'lrc'
    : uniquePath(settings.folder, safeFileName(baseName(track, settings.naming)), 'lrc');
  // Never overwrite an existing lyric file. A second download gets a distinct name.
  const target = existsSync(file) ? uniquePath(path.dirname(file), path.basename(file, '.lrc'), 'lrc') : file;
  await writeFile(target, text, { encoding: 'utf8', flag: 'wx' });
  return { path: target };
}
