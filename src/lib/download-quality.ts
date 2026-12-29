import type { AudioQuality, CatalogSource } from '@/server/music/types';

export const QUALITY_LABELS: Record<AudioQuality, string> = { standard: '标准', higher: '较高', exhigh: '极高', lossless: '无损', hires: 'Hi-Res' };
export const QUALITY_HINTS: Record<AudioQuality, string> = { standard: '体积小，适合日常收听', higher: '兼顾清晰度与文件大小', exhigh: '高码率音频', lossless: '保留更多音频细节', hires: '高解析度音频' };
export const platformQualities = (source: CatalogSource): AudioQuality[] => source === 'netease'
  ? ['standard', 'higher', 'exhigh', 'lossless', 'hires']
  : source === 'kugou-lite' ? ['standard', 'exhigh', 'lossless', 'hires']
  : source === 'qq' ? ['standard', 'higher', 'exhigh', 'lossless'] : ['standard', 'exhigh', 'lossless'];

export const DOWNLOAD_FORMATS = [
  { value: 'original', label: '原始格式' },
  { value: 'mp3', label: 'MP3' },
  { value: 'm4a', label: 'M4A (AAC)' },
  { value: 'flac', label: 'FLAC' },
  { value: 'wav', label: 'WAV' },
  { value: 'ogg', label: 'Ogg Vorbis' },
  { value: 'opus', label: 'Opus' },
  { value: 'aac', label: 'AAC' },
  { value: 'webm', label: 'WebM (Opus)' },
] as const;
export type DownloadFormat = typeof DOWNLOAD_FORMATS[number]['value'];
export type AudioFormat = Exclude<DownloadFormat, 'original'>;
export const isDownloadFormat = (value: unknown): value is DownloadFormat => DOWNLOAD_FORMATS.some(format => format.value === value);
export const formatLabel = (format: DownloadFormat) => DOWNLOAD_FORMATS.find(item => item.value === format)?.label ?? '原始格式';

export type ConverterStatus = { state: 'missing' | 'ready' } | { state: 'installing'; percent: number };

export interface DownloadOptions {
  quality: AudioQuality;
  /** Older queued jobs preserve their original audio. */
  format?: DownloadFormat;
  /** A separate single-track choice. Never enable automatically after a denial. */
  listening?: boolean;
  lyrics: boolean;
  allowTrial: boolean;
  /** Explicit consent to use a lower quality if account entitlements change. */
  allowFallback: boolean;
}
export interface ListeningOption {
  level: AudioQuality;
  bitrate?: number;
  duration: number;
  sourceFormat: AudioFormat;
}
export interface DownloadChoices {
  options: DownloadQualityOption[];
  listening?: ListeningOption;
}
export interface DownloadQualityOption {
  quality: AudioQuality;
  available: boolean;
  trial: boolean;
  trialSeconds?: number;
  sourceFormat?: AudioFormat;
  reason?: string;
}
