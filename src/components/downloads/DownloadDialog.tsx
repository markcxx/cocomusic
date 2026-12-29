'use client';

import { RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Checkbox, Dialog, Spinner } from '@/components/ui';
import { Select } from '@/components/settings/controls';
import { DOWNLOAD_FORMATS, formatLabel, platformQualities, QUALITY_HINTS, QUALITY_LABELS, type DownloadChoices, type DownloadFormat } from '@/lib/download-quality';
import { downloadsApi } from '@/lib/local-client';
import type { CatalogTrack } from '@/lib/catalog-client';
import type { AudioQuality } from '@/server/music/types';
import { downloads, useDownloadRequest, useDownloads } from './download-store';
import { ConverterControl, converterDescription } from './ConverterControl';
import dialog from '@/components/ui/Dialog.module.css';
import styles from './DownloadDialog.module.css';

function Choices({ tracks }: { tracks: CatalogTrack[] }) {
  const { settings, converter } = useDownloads();
  const levels = [...new Set(tracks.flatMap(track => platformQualities(track.source)))];
  const [quality, setQuality] = useState<AudioQuality>(() => settings?.quality && levels.includes(settings.quality) ? settings.quality : 'exhigh');
  const [format, setFormat] = useState<DownloadFormat>(settings?.format ?? 'original');
  const [lyrics, setLyrics] = useState(settings?.lyrics ?? false);
  const [allowTrial, setAllowTrial] = useState(settings?.allowTrial ?? false);
  const [allowFallback, setAllowFallback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DownloadChoices | null>(null);
  const [useListening, setUseListening] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const single = tracks.length === 1;
  useEffect(() => {
    if (!single) return;
    let alive = true;
    void downloadsApi.qualities(tracks[0], allowTrial).then(choices => {
      if (!alive) return;
      setResult(choices);
      const { options } = choices;
      setQuality(previous => {
        const preserved = options.find(item => item.quality === previous && item.available && (!item.trial || allowTrial));
        const full = options.findLast(item => item.available && !item.trial);
        const preview = options.find(item => item.available && item.trial);
        return (preserved ?? full ?? preview)?.quality ?? previous;
      });
    }).catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : '权限查询失败'); });
    return () => { alive = false; };
  }, [tracks, single, attempt, allowTrial]);
  const listening = result?.listening;
  const fixed = Boolean(useListening && listening);
  const unavailable = single && result !== null && !listening && !result.options.some(item => item.available);
  const clearCheck = () => {
    setUseListening(false);
    setResult(null);
    setError('');
  };
  const retry = () => {
    clearCheck();
    setAttempt(value => value + 1);
  };
  const selected = result?.options.find(item => item.quality === quality);
  const previewOnly = selected?.available && selected.trial && !result?.options.some(item => item.available && !item.trial);
  const sourceFormat = fixed ? listening?.sourceFormat : selected?.sourceFormat;
  const convert = format !== 'original' && format !== sourceFormat;
  const canSave = !single || fixed || Boolean(selected?.available && (!selected.trial || allowTrial));
  const needsInstall = convert && converter?.state !== 'ready';
  const confirm = async () => {
    setBusy(true);
    try {
      await downloads.confirm(tracks, fixed
        ? { format, lyrics, quality: 'standard', listening: true, allowTrial: false, allowFallback: false }
        : { quality, format, lyrics, allowTrial, allowFallback });
    } finally { setBusy(false); }
  };
  return (
    <div className={`${dialog.body} ${styles.body}`}>
      <div className={styles.choices}>
        <p className={styles.summary}>{single ? tracks[0].title : `下载 ${tracks.length} 首歌曲`}<span>{single ? tracks[0].artist : '每首歌曲均会按当前账号权限核验'}</span></p>
        {single && !result && !error && <p className={styles.hint} role="status"><Spinner size={14} />正在查询当前账号可用的音质…</p>}
        <div className={styles.qualities} role="radiogroup" aria-label={listening ? '保存音源' : '下载音质'}>
          {listening && (
            <button type="button" role="radio" aria-checked={fixed} disabled={busy} className={`${styles.quality} ${fixed ? styles.selected : ''}`} onClick={() => setUseListening(true)}>
              <strong>畅听音源</strong>
              <span>完整 · {Math.floor(listening.duration / 60)}:{String(Math.floor(listening.duration % 60)).padStart(2, '0')} · {QUALITY_LABELS[listening.level]}{listening.bitrate ? ` · ${Math.round(listening.bitrate / 1000)} kbps` : ''}</span>
            </button>
          )}
          {levels.map(level => {
            const option = result?.options.find(item => item.quality === level);
            if (listening && !option?.available) return null;
            const disabled = busy || (single && !option?.available);
            const chosen = !fixed && quality === level && !disabled;
            return <button key={level} type="button" role="radio" aria-checked={chosen} disabled={disabled} className={`${styles.quality} ${chosen ? styles.selected : ''}`} onClick={() => { setUseListening(false); setQuality(level); }}>
              <strong>{option?.available && option.trial ? level === 'standard' ? '试听片段' : `${QUALITY_LABELS[level]} · 试听` : QUALITY_LABELS[level]}</strong>
              <span>{option?.available && option.trial ? `仅保存平台提供的${option.trialSeconds ? ` ${option.trialSeconds} 秒` : ''}试听音频` : option && !option.available ? option.reason : QUALITY_HINTS[level]}</span>
            </button>;
          })}
        </div>
        {(error || unavailable) && (
          <div className={styles.retryRow}>
            <p className={dialog.error} role="alert">{error || (allowTrial ? '暂未检测到可保存的完整音频或试听片段。' : '当前账号暂无可下载的音质。')}</p>
            <Button variant="ghost" icon={<RotateCw size={14} strokeWidth={1.6} />} onClick={retry}>重新检测</Button>
          </div>
        )}
        <div className={styles.format}>
          <span>保存格式{sourceFormat && <small>源文件 · {formatLabel(sourceFormat)}</small>}</span>
          <Select value={format} options={DOWNLOAD_FORMATS} onChange={setFormat} label="保存格式" />
        </div>
        {needsInstall && (!single || (result && !unavailable)) ? (
          <div className={styles.install}>
            <p className={styles.hint}>{converterDescription}</p>
            <ConverterControl />
          </div>
        ) : convert && canSave && <p className={styles.hint}>不同格式会在本机转码，转码不会提高源音质{format !== 'flac' && format !== 'wav' ? '，有损编码可能损失细节' : ''}。</p>}
        <div className={styles.options}>
          <label><Checkbox checked={lyrics} onChange={() => setLyrics(value => !value)} label="同时下载歌词" />同时下载歌词</label>
          {!fixed && (!listening || selected?.trial) && <label><Checkbox checked={allowTrial} onChange={() => { if (single) clearCheck(); setAllowTrial(!allowTrial); }} label="允许保存试听片段" />允许保存试听片段<span>文件名中将标记「试听」</span></label>}
          {!fixed && !previewOnly && !listening && <label><Checkbox checked={allowFallback} onChange={() => setAllowFallback(value => !value)} label="所选音质不可用时允许降级" />所选音质不可用时允许降级</label>}
        </div>
        <p className={styles.hint} role="status">{fixed
          ? '保存本次畅听会员可完整播放的音源，音质由酷狗提供。请仅在有权保存时使用。'
          : listening ? '常规下载未获得整曲授权。可单独选择「畅听音源」，音质固定。'
          : previewOnly ? '平台仅允许下载试听片段。即使可以完整播放，也需要单独的整曲下载权限。'
          : single ? '可用音质以平台对当前账号和这首歌曲的授权结果为准。登录、会员与单曲购买可能影响下载权限。' : '不同平台或歌曲的可用音质可能不同。未允许降级或试听时，无对应权限的任务会提示失败，不会保存替代音频。'}</p>
      </div>
      <div className={dialog.actions}>
        <button type="button" className={`${dialog.action} ${dialog.cancel}`} onClick={downloads.closeRequest}>取消</button>
        <button type="button" className={`${dialog.action} ${dialog.confirm}`} disabled={busy || !canSave || needsInstall} onClick={confirm}>{busy && <Spinner size={14} />}{busy ? '正在加入…' : fixed ? '保存畅听音源' : selected?.trial ? '下载试听片段' : '开始下载'}</button>
      </div>
    </div>
  );
}

/** Every download entry point shares one confirmation, including batch downloads. */
export function DownloadDialog() {
  const tracks = useDownloadRequest();
  return <Dialog open={tracks.length > 0} onClose={downloads.closeRequest} title="下载歌曲" width={520} className={styles.dialog}>{tracks.length > 0 && <Choices key={tracks.map(track => `${track.source}:${track.id}`).join(',')} tracks={tracks} />}</Dialog>;
}
