'use client';

import { RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Checkbox, Dialog, Spinner } from '@/components/ui';
import { downloadQualities, QUALITY_HINTS, QUALITY_LABELS, type DownloadQualityOption } from '@/lib/download-quality';
import { downloadsApi } from '@/lib/local-client';
import type { CatalogTrack } from '@/lib/catalog-client';
import type { AudioQuality } from '@/server/music/types';
import { downloads, useDownloadRequest, useDownloads } from './download-store';
import dialog from '@/components/ui/Dialog.module.css';
import styles from './DownloadDialog.module.css';

function Choices({ tracks }: { tracks: CatalogTrack[] }) {
  const { settings } = useDownloads();
  const levels = [...new Set(tracks.flatMap(track => downloadQualities(track.source)))];
  const [quality, setQuality] = useState<AudioQuality>(() => settings?.quality && levels.includes(settings.quality) ? settings.quality : 'exhigh');
  const [lyrics, setLyrics] = useState(settings?.lyrics ?? false);
  const [allowTrial, setAllowTrial] = useState(settings?.allowTrial ?? false);
  const [allowFallback, setAllowFallback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DownloadQualityOption[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const single = tracks.length === 1;
  useEffect(() => {
    if (!single) return;
    let alive = true;
    void downloadsApi.qualities(tracks[0], allowTrial).then(({ options }) => {
      if (!alive) return;
      setResult(options);
      setQuality(previous => {
        const preserved = options.find(item => item.quality === previous && item.available && (!item.trial || allowTrial));
        const full = options.findLast(item => item.available && !item.trial);
        const preview = options.find(item => item.available && item.trial);
        return (preserved ?? full ?? preview)?.quality ?? previous;
      });
    }).catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : '权限查询失败'); });
    return () => { alive = false; };
  }, [tracks, single, attempt, allowTrial]);
  const unavailable = single && result !== null && !result.some(item => item.available);
  const clearCheck = () => {
    setResult(null);
    setError('');
  };
  const retry = () => {
    clearCheck();
    setAttempt(value => value + 1);
  };
  const selected = result?.find(item => item.quality === quality);
  const ready = !single || Boolean(selected?.available && (!selected.trial || allowTrial));
  return (
    <div className={dialog.body}>
      <p className={styles.summary}>{single ? tracks[0].title : `下载 ${tracks.length} 首歌曲`}<span>{single ? tracks[0].artist : '每首歌曲均会按当前账号权限核验'}</span></p>
      {single && !result && !error && <p className={styles.hint} role="status"><Spinner size={14} />正在查询当前账号可用的音质…</p>}
      <div className={styles.qualities} role="radiogroup" aria-label="下载音质">
        {levels.map(level => {
          const option = result?.find(item => item.quality === level);
          const disabled = busy || (single && !option?.available);
          return <button key={level} type="button" role="radio" aria-checked={quality === level} disabled={disabled} className={`${styles.quality} ${quality === level ? styles.selected : ''}`} onClick={() => setQuality(level)}>
            <strong>{option?.available && option.trial ? level === 'standard' ? '试听片段' : `${QUALITY_LABELS[level]} · 试听` : QUALITY_LABELS[level]}</strong>
            <span>{option?.available && option.trial ? '仅保存平台提供的试听音频' : option && !option.available ? option.reason : QUALITY_HINTS[level]}</span>
          </button>;
        })}
      </div>
      {(error || unavailable) && (
        <div className={styles.retryRow}>
          <p className={dialog.error} role="alert">{error || (allowTrial ? '暂未检测到可保存的完整音频或试听片段。' : '暂无可下载的音质。可开启试听片段后再检测。')}</p>
          <Button variant="ghost" icon={<RotateCw size={14} strokeWidth={1.6} />} onClick={retry}>重新检测</Button>
        </div>
      )}
      <div className={styles.options}>
        <label><Checkbox checked={lyrics} onChange={() => setLyrics(value => !value)} label="同时下载歌词" />同时下载歌词</label>
        <label><Checkbox checked={allowTrial} onChange={() => { if (single) clearCheck(); setAllowTrial(!allowTrial); }} label="允许保存试听片段" />允许保存试听片段<span>平台提供试听时，可保存片段并在文件名中标记</span></label>
        <label><Checkbox checked={allowFallback} onChange={() => setAllowFallback(value => !value)} label="所选音质不可用时允许降级" />所选音质不可用时允许降级</label>
      </div>
      <p className={styles.hint}>{single ? '可用音质以平台对当前账号和这首歌曲的授权结果为准。登录、会员与单曲购买可能影响下载权限。' : '不同平台或歌曲的可用音质可能不同。未允许降级或试听时，无对应权限的任务会提示失败，不会保存替代音频。'}</p>
      <div className={dialog.actions}>
        <button type="button" className={`${dialog.action} ${dialog.cancel}`} onClick={downloads.closeRequest}>取消</button>
        <button type="button" className={`${dialog.action} ${dialog.confirm}`} disabled={busy || !ready} onClick={async () => { setBusy(true); try { await downloads.confirm(tracks, { quality, lyrics, allowTrial, allowFallback }); } finally { setBusy(false); } }}>{busy ? <Spinner size={14} /> : null}{busy ? '正在加入…' : '开始下载'}</button>
      </div>
    </div>
  );
}

/** Every download entry point shares one confirmation, including batch downloads. */
export function DownloadDialog() {
  const tracks = useDownloadRequest();
  return <Dialog open={tracks.length > 0} onClose={downloads.closeRequest} title="下载歌曲" width={520}>{tracks.length > 0 && <Choices key={tracks.map(track => `${track.source}:${track.id}`).join(',')} tracks={tracks} />}</Dialog>;
}
