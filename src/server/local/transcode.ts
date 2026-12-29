import path from 'node:path';
import { parseFile } from 'music-metadata';
import { formatLabel, type AudioFormat } from '../../lib/download-quality';
import type { CatalogTrack } from '../music/types';
import { converterPaths } from './converter';

/** Probe the payload instead of trusting a CDN path or a download extension. */
export async function probeAudio(file: string) {
  const { format } = await parseFile(file, { skipCovers: true, duration: true });
  const { codec = '', container = '' } = format;
  let type: AudioFormat | undefined;
  if (container === 'MPEG' && /^MPEG [\d.]+ Layer 3$/.test(codec)) type = 'mp3';
  else if (container === 'FLAC') type = 'flac';
  else if (container === 'WAVE') type = 'wav';
  else if (container === 'Ogg') type = codec === 'Opus' ? 'opus' : 'ogg';
  else if (container.includes('webm')) type = 'webm';
  else if (container.startsWith('ADTS')) type = 'aac';
  else if (/M4A|isom|mp4/i.test(container)) type = 'm4a';
  return { type, duration: format.duration };
}

function encoder(target: AudioFormat, level?: string): string[] {
  const rate = level === 'standard' ? '128k' : level === 'higher' ? '192k' : '320k';
  const opus = ['-c:a', 'libopus', '-ac', '2', '-b:a', rate];
  switch (target) {
    case 'mp3': return ['-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', rate, '-id3v2_version', '3', '-f', 'mp3'];
    case 'm4a':
    case 'aac': return ['-c:a', 'aac', '-ac', '2', '-b:a', rate, '-f', target === 'm4a' ? 'ipod' : 'adts'];
    case 'ogg': return ['-c:a', 'libvorbis', '-ac', '2', '-q:a', level === 'standard' ? '4' : '7', '-f', 'ogg'];
    case 'opus':
    case 'webm': return [...opus, '-f', target];
    case 'flac': return ['-c:a', 'flac', '-f', 'flac'];
    case 'wav': return ['-c:a', 'pcm_s24le', '-f', 'wav'];
  }
}

/** The input and output live in a private job directory. Never mount the music library. */
export async function prepareAudio(input: string, target: AudioFormat, level: string | undefined, signal: AbortSignal, track?: Pick<CatalogTrack, 'title' | 'artist' | 'album'>) {
  signal.throwIfAborted();
  const original = await probeAudio(input).catch(() => null);
  if (original?.type === target) return input;
  const paths = await converterPaths();
  const { FFmpeg, FFFSType } = await import('@ffmpeg/ffmpeg');
  const ffmpeg = new FFmpeg();
  const output = path.join(path.dirname(input), 'encoded.part');
  try {
    signal.throwIfAborted();
    await ffmpeg.load(paths, { signal });
    await ffmpeg.createDir('/job');
    await ffmpeg.mount(FFFSType.NODEFS, { root: path.dirname(input) }, '/job');
    // TagLib can't write WebM. Supply text tags directly to the muxer.
    const tags = target === 'webm' && track
      ? Object.entries({ title: track.title, artist: track.artist, album: track.album })
        .flatMap(([key, value]) => value ? ['-metadata', `${key}=${value.replaceAll('\0', '')}`] : [])
      : [];
    // Decode the downloaded audio only. Exclude playlists, remote protocols,
    // attached pictures and inherited tags.
    const code = await ffmpeg.exec([
      '-nostdin', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'file',
      '-format_whitelist', 'aac,flac,mp3,mov,mp4,m4a,3gp,3g2,mj2,ogg,wav,matroska,webm',
      '-i', `/job/${path.basename(input)}`, '-map', '0:a:0', '-map_metadata', '-1',
      ...encoder(target, level), ...tags, '/job/encoded.part',
    ], 10 * 60_000, { signal });
    if (code !== 0 || (await probeAudio(output)).type !== target) throw new Error('Invalid converted audio');
    return output;
  } catch {
    signal.throwIfAborted();
    throw new Error(`${formatLabel(target)} 转换失败，请重试或选择原始格式`);
  } finally {
    ffmpeg.terminate();
  }
}
