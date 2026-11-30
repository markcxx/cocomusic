import { downloadQualities, QUALITY_LABELS, type DownloadOptions, type DownloadQualityOption } from '../../lib/download-quality';
import { DownloadUnavailableError } from '../music/errors';
import type { AudioQuality, CatalogProvider, SongSource } from '../music/types';

function isPreview(source: SongSource) {
  const trial = source.trial;
  return Boolean(source.url && trial && Number.isFinite(trial.start) && trial.start >= 0
    && Number.isFinite(trial.end) && trial.end > trial.start);
}

export async function resolveDownload(provider: CatalogProvider, id: string, quality: AudioQuality, allowTrial = false): Promise<SongSource> {
  const download = provider.downloadSource ?? provider.songSource;
  try {
    return await download(id, quality);
  } catch (error) {
    if (!allowTrial || !(error instanceof DownloadUnavailableError)) throw error;
    // Accept only the platform-provided preview of this song after download denial.
    const preview = await provider.songSource(id, 'standard').catch(() => undefined);
    if (preview && isPreview(preview)) return preview;
    throw error;
  }
}

/** Probe the authenticated platform, never infer song access from a VIP badge. URLs stay server-side. */
export async function inspectDownloadQualities(provider: CatalogProvider, id: string, allowTrial = false): Promise<{ options: DownloadQualityOption[] }> {
  const options = await Promise.all(downloadQualities(provider.source).map(async quality => {
    try {
      // Look up the playback preview once, under the standard-quality choice.
      const source = await resolveDownload(provider, id, quality, allowTrial && quality === 'standard');
      const trial = isPreview(source);
      const available = source.trial
        ? trial && (source.level === quality || quality === 'standard')
        : source.level === quality;
      return { quality, available, trial, reason: available ? undefined : source.level ? `当前仅提供${QUALITY_LABELS[source.level as AudioQuality] ?? source.level}${trial ? '试听' : ''}` : '平台未确认实际音质' };
    } catch (error) {
      return { quality, available: false, trial: false, reason: error instanceof Error ? error.message : '暂时无法确认权限' };
    }
  }));
  return { options };
}

export function assertDownloadAccess(source: SongSource, options: Pick<DownloadOptions, 'quality' | 'allowTrial' | 'allowFallback'>) {
  if (source.trial) {
    if (!isPreview(source)) throw new Error('平台未返回有效的试听片段');
    if (!options.allowTrial) throw new Error('当前账号仅能获取试听片段，请在下载弹窗明确允许保存试听片段');
    return;
  }
  if (!source.level) throw new Error('平台未确认实际音质，请稍后重试');
  if (!options.allowFallback && source.level !== options.quality) throw new Error(`所选${QUALITY_LABELS[options.quality]}音质不可用${source.level ? `，平台实际提供 ${QUALITY_LABELS[source.level as AudioQuality] ?? source.level}` : '，平台未确认实际音质'}。请重新选择音质或允许自动降级`);
}
